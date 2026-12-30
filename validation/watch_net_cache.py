"""Cache independent CPU detector outputs for reproducible optical replays.

Store untracked boxes, ball hypotheses and digests, never source images,
team assignments, field coordinates, tracking IDs or ground truth. Keypoints
depend on the online schedule and are collected during the actual replay.
"""

from __future__ import annotations

import argparse
import hashlib
import time
from pathlib import Path

import cv2 as cv
import numpy as np
import onnxruntime as ort

from common import HERE, SOCCER, load, save, sources
from football.net import Detection, Vision
import gs_source as src


def signature():
    files = [
        SOCCER / "src/football/net.py",
        HERE / "gs_source.py",
        Path(__file__),
        *(SOCCER / "models" / (m + ".onnx") for m in ("football", "ball11", "field")),
    ]
    return dict(
        files=sources(files),
        ort=ort.__version__,
        cv=cv.__version__,
        numpy=np.__version__,
    )


def samples():
    return sorted({i for hz in (6, 10) for i, _ in src.ticks(hz)})


def encode(net, image):
    players, balls = net.people(image)
    return dict(
        pixels=hashlib.sha256(image).hexdigest(),
        actors=[[p.box.tolist(), p.kind, float(p.conf)] for p in players],
        joint=balls,
        specialist=net.ball_candidates(image),
    )


def restore(q):
    return (
        [
            Detection(np.array(rect, dtype=float), kind, score)
            for rect, kind, score in q["actors"]
        ],
        list(map(tuple, q["joint"])),
        list(map(tuple, q["specialist"])),
    )


def predict(index, image):
    key = hashlib.sha256(image).hexdigest()
    if key not in index or index[key]["pixels"] != key:
        raise ValueError("detector input mismatch")
    return restore(index[key])


def version(run, key, digest):
    return dict(implementation=run, clip=key, source=digest)


def read(folder, expected):
    doc = load(folder / (expected["clip"] + ".json"))
    if doc["version"] != expected or [q["i"] for q in doc["data"]] != samples():
        raise ValueError("clip, model or input mismatch")
    return doc["data"]


def collect(folder, splits, subset=()):
    cv.setNumThreads(1)
    run = signature()
    clock = time.monotonic()
    model = None
    selected = set()
    for split in splits:
        with src.open_split(split) as (archive, names, digest):
            for key in names:
                if subset and key not in subset:
                    continue
                target = folder / (key + ".json")
                expected = version(run, key, digest)
                selected.add(key)
                if not target.exists():
                    model = model or Vision("detail", cpu=True)
                    if not model.specialist:
                        raise ValueError("ball11 is required")
                    rows = []
                    for i in samples():
                        image, original = src.read_inputs(archive, key, i)
                        rows.append(dict(i=i, frame=original, **encode(model, image)))
                    save(target, dict(version=expected, data=rows))
                checked = read(folder, expected)
                print(
                    split,
                    key,
                    len(checked),
                    round(time.monotonic() - clock, 1),
                    flush=True,
                )
    if not selected or set(subset) - selected or signature() != run:
        raise ValueError("source changed or missing clips")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--split", action="append", choices=src.SPLITS)
    p.add_argument("--only", nargs="+")
    args = p.parse_args()
    collect(args.work, args.split or list(src.SPLITS), args.only or [])
