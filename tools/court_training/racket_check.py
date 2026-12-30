"""Replay labelled tennis clips through the studio, using its file or JPEG path.

The JPEG mode simulates the bytes sent by capture. It does not exercise
a browser's seek behaviour, colour conversion or capture permissions.
Run with PYTHONPATH pointing at the MightySports directory.
"""

from __future__ import annotations

import argparse
import json
import time
from collections import Counter
from hashlib import sha256
from pathlib import Path

import cv2 as cv
from racket_data import partitions, read_labels

from courts.geometry import Settings
from courts.racket import installed
from courts.session import Networks, Registry, analyse_clip
from tools.racket_audit import compare


def digest(path):
    h = sha256()
    with path.open("rb") as file:
        for buf in iter(lambda: file.read(1 << 20), b""):
            h.update(buf)
    return h.hexdigest()


def jpeg_record(movie, cfg, nets, fps):
    reg = Registry(nets=nets)
    key = reg.start(cfg)
    frames = []
    source = cv.VideoCapture(str(movie))
    try:
        while source.grab():
            ok, img = source.retrieve()
            if not ok:
                raise ValueError("Image decode failed")
            if img.shape[:2] != (1080, 1920):
                raise ValueError("Expected Full HD input")
            ok, raw = cv.imencode(".jpg", img, [cv.IMWRITE_JPEG_QUALITY, 91])
            if not ok:
                raise ValueError("JPEG encode failed")
            frames.append(reg.sample(key, len(frames) / fps, raw.tobytes()))
    finally:
        source.release()
        reg.end(key)
    return {"sport": "tennis", "frames": frames, "fps": fps}


def run(raw, output, split, via):
    model = installed()
    if model is None:
        raise ValueError("Missing or unverified tennis weights")
    ids = partitions(raw)[split]
    if not ids:
        raise ValueError("Empty partition")
    output.mkdir(exist_ok=False, parents=True)
    cv.setNumThreads(1)
    cfg = Settings.from_dict(
        {"sport": "tennis", "mode": "auto", "fps": 60, "camera": "follow"}
    )
    implementation = {
        p.name: digest(p) for p in [model, *model.parent.glob("*.py"), Path(__file__)]
    }
    nets = Networks()
    total = Counter()
    start = time.monotonic()
    for key in ids:
        movie = raw / "rack" / f"{key:04}.mp4"
        truth = movie.with_suffix(".csv")
        cap = cv.VideoCapture(str(movie))
        try:
            n = int(cap.get(cv.CAP_PROP_FRAME_COUNT))
            fps = cap.get(cv.CAP_PROP_FPS)
            if not 0 < fps <= 60 or n < 1:
                raise ValueError(movie)
            if (
                cap.get(cv.CAP_PROP_FRAME_WIDTH),
                cap.get(cv.CAP_PROP_FRAME_HEIGHT),
            ) != (1920, 1080):
                raise ValueError("Unexpected resolution")
        finally:
            cap.release()
        rec = (
            analyse_clip(movie, cfg, nets=nets)
            if via == "file"
            else jpeg_record(movie, cfg, nets, fps)
        )
        frames = rec["frames"]
        if (
            len(frames) != n
            or max(abs(f["t"] * fps - i) for i, f in enumerate(frames)) > 0.15
        ):
            raise ValueError("Unexpected frame timing")
        # Read reference marks only after all predictions have been generated.
        result = compare(rec, read_labels(truth), 12)
        if result["covered"] != result["annotated"]:
            raise ValueError("Label coverage")
        result.update(
            frames=n, clips=1, videoHash=digest(movie), labelHash=digest(truth)
        )
        (output / f"{key:04}.json").write_text(
            json.dumps({"score": result, "record": rec}, allow_nan=False)
        )
        total.update(
            {
                k: result[k]
                for k in (
                    "covered",
                    "visible",
                    "hidden",
                    "hits",
                    "detected",
                    "hiddenCalls",
                    "clips",
                    "frames",
                )
            }
        )
        print(key, dict(total), round(time.monotonic() - start, 2), flush=True)
    a = total["hits"]
    b = total["detected"]
    c = total["visible"]
    summary = {
        "split": split,
        "via": via,
        "ids": ids,
        "counts": total,
        "precision": a / b if b else None,
        "recall": a / c if c else None,
        "f1": 2 * a / (b + c) if b + c else None,
        "implementation": implementation,
    }
    (output / "summary.json").write_text(json.dumps(summary, indent=2, allow_nan=False))
    print(via, split, summary["precision"], summary["recall"], summary["f1"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--split", choices=("val", "test"), default="val")
    parser.add_argument("--via", choices=("file", "jpeg"), default="file")
    args = parser.parse_args()
    run(args.source, args.output, args.split, args.via)
