"""Run the two normal product modes independently on all 15 follow-up clips.

No shared detector cache, no camera subclass, no ground truth. Compare every
serialized frame field as well as every emitted event to the paired experiment.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import tarfile
import time

import cv2 as cv

from common import HERE, OUT, file_hash, guard, load, save
from football.analysis import Pipeline, settings
from football.net import Vision
import broadcast_controls as ctl
from trial_source import FILE, names, length, verify_file
import trial_infer as experiment

TAG = "trial-recheck"


def revision():
    return guard(TAG, [Path(__file__), HERE / "trial_infer.py"])


def path(cell, seq):
    return OUT / TAG / cell / (seq + ".json")


def record(doc, stamp):
    return dict(revision=stamp, experiment=doc["signature"], cell=doc["cell"], seq=doc["seq"],
                cache=file_hash(experiment.path(doc["cell"], doc["seq"])),
                samples=len(doc["frames"]), events=len(doc["events"]))


def verify(cell, seq, doc, stamp):
    receipt = load(path(cell, seq))
    if receipt != record(doc, stamp):
        raise ValueError("independent replay does not cover this run")
    return receipt


def direct(z, model, seq, n, doc):
    mode = doc["mode"]
    if model.fps != doc["hz"]:
        raise ValueError("unexpected model rate")
    app = Pipeline(settings(dict(mode=mode, ocr=False), n / 25), model)
    for (idx, at), (i, prior) in zip(ctl.grid(n, model.fps), doc["frames"], strict=True):
        if idx != i:
            raise ValueError("wrong image")
        f = app.observe(at, experiment.photograph(z, seq, i))
        if f != prior and json.loads(json.dumps(f, allow_nan=False)) != prior:
            keys = sorted(k for k in set(f) | set(prior) if f.get(k) != prior.get(k))
            raise ValueError(("independent frame differed", mode, seq, i, keys))
    if json.loads(json.dumps(app.game.events, allow_nan=False)) != doc["events"]:
        raise ValueError(("independent events differed", mode, seq))


def run(limit):
    cv.setNumThreads(1)
    stamp, inputs = revision(), experiment.revision()
    verify_file()
    start = time.monotonic()
    with tarfile.open(FILE, "r:") as z:
        for cell in ctl.BASELINES:
            model = None
            for index, seq in enumerate(names()[:limit]):
                n = length(z, seq)
                doc = experiment.read(cell, seq, n, inputs)
                if path(cell, seq).is_file():
                    verify(cell, seq, doc, stamp)
                    continue
                if model is None:
                    model = Vision(cell, cpu=True)
                direct(z, model, seq, n, doc)
                save(path(cell, seq), record(doc, stamp))
                print("identical", cell, index, len(doc["frames"]), len(doc["events"]),
                      round(time.monotonic() - start, 1), flush=True)
            model = None
    if (revision(), experiment.revision()) != (stamp, inputs):
        raise ValueError("implementation changed")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--limit", type=int, choices=range(1, 16), default=15)
    run(cli.parse_args().limit)
