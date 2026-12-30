"""Replay the same SportsMOT football validation films with the detail mode.

Input consists of the raw JPEG images read in time order, with no GT or edits.
"""
from __future__ import annotations

import tarfile
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
from football.analysis import Pipeline, settings
from football.net import Vision
from mot import FILE, TAG, data, length, members

DETAIL = "sportsmot-detail"


def grid(n):
    for tick in range((n * 10 + 24) // 25):
        yield 1 + 25 * tick // 10, tick / 10


def revision(detail):
    group = DETAIL if detail else f"{TAG}-soccer"
    scripts = [HERE / "mot.py"]
    if detail:
        scripts.append(HERE / "mot_detail.py")
    return guard(group, [
        *(SOCCER / "src/football").glob("*.py"),
        *(SOCCER / "models").glob("*.onnx"),
        *scripts,
    ])


def predict():
    cv.setNumThreads(1)
    digest = load(OUT / "sportsRoot-inputs.json")["sportsRoot/dataset/val.tar"]["digest"]
    if digest != file_hash(FILE):
        raise ValueError("archive hash changed")
    signature = revision(True)
    start = time.monotonic()
    model = None
    with tarfile.open(FILE, "r:") as z:
        names = z.getnames()
        if len(names) != len(set(names)):
            raise ValueError("duplicate members")
        for seq in members()["soccer"]:
            n = length(z, seq)
            target = CACHE / DETAIL / (seq + ".json")
            if target.is_file():
                doc = load(target)
                if (doc["digest"], doc["signature"], doc["seq"], doc["n"]) != (digest, signature, seq, n):
                    raise ValueError("stale cache")
                continue
            if model is None:
                model = Vision("detail", cpu=True)
                if model.fps != 10:
                    raise ValueError("model sample rate changed")
            app = Pipeline(settings(dict(mode="detail", ocr=False), n / 25), model)
            print("start", seq, n, flush=True)
            frames = []
            for i, t in grid(n):
                jpg = data(z, f"val/{seq}/img1/{i:06d}.jpg", 4 * 1024 * 1024)
                image = cv.imdecode(np.frombuffer(jpg, dtype="u1"), cv.IMREAD_COLOR)
                if image is None or image.shape != (720, 1280, 3):
                    raise ValueError("bad frame")
                frames.append([i, app.observe(t, image)])
            save(target, dict(digest=digest, seq=seq, sport="soccer", n=n, signature=signature,
                              frames=frames, events=app.game.events))
            print("done", seq, len(frames), round(time.monotonic() - start, 1), flush=True)


if __name__ == "__main__":
    predict()

