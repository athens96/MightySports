"""Controlled time grids on the SportsMOT validation videos.

Hold inference settings fixed, including the normal mode-dependent field
registration interval. Only change the frames and observation clock. The normal
6/10 Hz cells are reused by the scorer. No GT is loaded in this pass.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import tarfile
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
from football.analysis import Pipeline, settings
from football.net import Vision
from mot import FILE, data, length, members

TAG = "sportsmot-controls"
CELLS = ("standard-10", "detail-6", "standard-5", "standard-25")
BASELINES = ("standard", "detail")


def config(cell):
    if cell in BASELINES:
        return cell, 6 if cell == "standard" else 10
    if cell not in CELLS:
        raise ValueError(cell)
    mode, hz = cell.split("-")
    return mode, int(hz)


def grid(n, hz):
    if not (n >= 1 and 1 <= hz <= 25):
        raise ValueError("invalid rate or length")
    for k in range((n * hz + 24) // 25):
        yield 1 + 25 * k // hz, k / hz


def revision():
    return guard(TAG, [
        Path(__file__), HERE / "mot.py", HERE / "mot_detail.py",
        *(SOCCER / "src/football").glob("*.py"),
        *(SOCCER / "models").glob("*.onnx"),
    ])


def check(doc, cell, digest, signature, seq, n):
    mode, hz = config(cell)
    if (doc["mode"], doc["hz"], doc["sport"], doc["digest"], doc["signature"], doc["seq"], doc["n"]) != (
            mode, hz, "soccer", digest, signature, seq, n):
        raise ValueError("stale cache")
    for (i, t), (at, f) in zip(grid(n, hz), doc["frames"], strict=True):
        if at != i or abs(f["t"] - t) > 1e-7:
            raise ValueError("invalid frame clock")


def predict(cells):
    cv.setNumThreads(1)
    digest = load(OUT / "sportsRoot-inputs.json")["sportsRoot/dataset/val.tar"]["digest"]
    if digest != file_hash(FILE):
        raise ValueError("source changed")
    signature = revision()
    start = time.monotonic()
    with tarfile.open(FILE, "r:") as z:
        names = z.getnames()
        if len(names) != len(set(names)):
            raise ValueError("duplicate members")
        for cell in cells:
            mode, hz = config(cell)
            model = None
            for seq in members()["soccer"]:
                n = length(z, seq)
                target = CACHE / TAG / cell / (seq + ".json")
                if target.is_file():
                    check(load(target), cell, digest, signature, seq, n)
                    continue
                if model is None:
                    model = Vision(mode, cpu=True)
                    if model.fps != config(mode)[1]:
                        raise ValueError("baseline rate changed")
                app = Pipeline(settings(dict(mode=mode, ocr=False), n / 25), model)
                print("start", cell, seq, n, flush=True)
                frames = []
                for i, t in grid(n, hz):
                    jpg = data(z, f"val/{seq}/img1/{i:06d}.jpg", 4 * 1024 * 1024)
                    image = cv.imdecode(np.frombuffer(jpg, dtype="u1"), cv.IMREAD_COLOR)
                    if image is None or image.shape != (720, 1280, 3):
                        raise ValueError("unexpected source image")
                    frames.append([i, app.observe(t, image)])
                doc = dict(digest=digest, seq=seq, sport="soccer", n=n, signature=signature,
                           frames=frames, events=app.game.events, mode=mode, hz=hz)
                check(doc, cell, digest, signature, seq, n)
                save(target, doc)
                print("done", cell, seq, len(frames), round(time.monotonic() - start, 1), flush=True)
            model = None


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--cells", choices=CELLS, nargs="+", default=CELLS)
    predict(cli.parse_args().cells)

