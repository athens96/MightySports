"""Test recognition of scorer lower thirds independently of the field and clock.

All encodings of the Everton clip contain the same four scoring graphics.
The running track and grass clips are negative examples. No text or labels
from the reference are supplied to the production reader.
"""

import argparse
import hashlib
import json
import time
from pathlib import Path

import cv2 as cv
import numpy as np
from football import captions, media, scorer_strip

from common import SOCCER, file_hash, load

SOURCES = {
    "everton.webm": "09c7bcde4ced3700fe04e94bb619b96fa9775211c81d77daf604bc6d2576dc75",
    "league.webm": "76f480b63baf636de15869586e5b2891e33834c2cebec75be9ce70e8e27e36bb",
    "belmont.mp4": "9eb697b94413cefc4624bf82c1ce7f93b192729a8432aa2f1f4e8850e5064dbe",
}
FORMATS = (
    (1280, 6, None),
    (1280, 10, None),
    (854, 6, 96),
    (854, 6, 87),
    (960, 6, 94),
    (640, 6, 96),
    (854, 6, 78),
)


def check(events, sheet):
    if sheet is None:
        return not events
    if len(events) != len(sheet["goals"]):
        return False
    score = [0, 0]
    past = -1
    for actual, goal in zip(events, sheet["goals"], strict=True):
        score["HA".index(goal["side"])] += 1
        if (
            actual.get("type") != "goal"
            or actual.get("side") != goal["side"]
            or actual.get("score") != score
            or actual.get("minute") != goal["minute"] + "'"
            or actual.get("player", "").casefold() != goal["player"].casefold()
            or not past < actual["t"] < actual["known"]
        ):
            return False
        past = actual["known"]
    return score == sheet["score"]


def inspect(path, w, fps, quality, engine, full):
    info = media.probe(path)
    info.update(sampleWidth=w, sampleHeight=round(w * 9 / 16))
    start, end = (2841, 2877) if path.name == "belmont.mp4" else (0, info["duration"])
    reader = captions.ScoreReader()
    reader.board_ocr = engine
    reader.engine = full
    reader.next["board"] = float("inf")
    spans = []
    timings = []
    pixels = hashlib.sha256()
    for t, image in media.decode(path, info, fps, start, end):
        if t < reader.next["banner"]:
            continue
        if quality:
            ok, jpg = cv.imencode(".jpg", image, [cv.IMWRITE_JPEG_QUALITY, quality])
            if not ok:
                raise ValueError("jpeg encode failed")
            image = cv.imdecode(jpg, 1)
        box = captions.banner_box(image)
        if not box:
            continue
        pixels.update(image)
        clock = time.perf_counter()
        bounded = reader.step(image, t, box, pressure=2 if quality else 0)
        timings.append(1000 * (time.perf_counter() - clock))
        last = reader.votes["banner"]
        spans.append(
            {"t": t, "fallback": bounded, "reading": last[-1][1] if last and last[-1][0] == t else None}
        )
    if not spans:
        raise ValueError("no candidate bands")
    return {
        "source": path.name,
        "start": start,
        "end": end,
        "width": w,
        "fps": fps,
        "quality": quality,
        "pixels": pixels.hexdigest(),
        "ms": np.round(np.quantile(timings, [0.5, 0.95, 1]), 2).tolist(),
        "events": reader.events,
        "reads": spans,
    }


def evaluate(base, reference, dest):
    from rapidocr_onnxruntime import RapidOCR

    cv.setNumThreads(1)
    versions = [Path(p.__file__) for p in (captions, media, scorer_strip)] + [Path(__file__)]
    stamps = {p.name: file_hash(p) for p in versions}
    engine = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1, det_limit_type="max")
    full = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1)
    rows = []
    for name, digest in SOURCES.items():
        path = base / name
        if file_hash(path) != digest:
            raise ValueError(f"unexpected recording {name}")
        for fmt in FORMATS if name == "everton.webm" else [(854, 6, 96)]:
            sample = inspect(path, *fmt, engine, full)
            rows.append(sample)
    sheet = load(reference)
    for row in rows:
        row["matches"] = check(row["events"], sheet if row["source"] == "everton.webm" else None)
        print(
            row["source"],
            row["width"],
            row["quality"],
            len(row["reads"]),
            len(row["events"]),
            row["ms"],
            row["matches"],
        )
    if any(file_hash(p) != stamps[p.name] for p in versions):
        raise RuntimeError("reader changed during replay")
    with dest.open("x") as stream:
        json.dump(
            {"files": stamps, "footage": SOURCES, "reference": file_hash(reference), "rows": rows},
            stream,
            ensure_ascii=False,
            allow_nan=False,
        )
    if not all(row["matches"] for row in rows):
        raise RuntimeError("goal mismatch")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dest", type=Path)
    parser.add_argument("--data", type=Path, default=SOCCER / "data")
    parser.add_argument("--reference", type=Path, default=SOCCER / "examples/everton-reference.json")
    args = parser.parse_args()
    evaluate(args.data, args.reference, args.dest)
