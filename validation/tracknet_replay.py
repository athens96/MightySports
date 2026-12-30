"""Replay only source images, optional court corners, and a zero-based 30 Hz clock."""
from __future__ import annotations

import argparse
from collections import Counter
import copy
from dataclasses import asdict
import hashlib
from pathlib import Path
import time
import zipfile

import cv2 as cv
import numpy as np

from common import CACHE, HERE, SOCCER, STUDIO, guard, load, save
from courts.detector import Networks
from courts.geometry import Settings
from courts.session import Session, decode_frame
from football.pose import available
from nba import court_session
from tracknet_source import ARCHIVE, SOURCES, RATES, canonical, directory, inventory

TAG = "tracknet-replay"


def revision():
    files = [Path(__file__), HERE/"tracknet_source.py", HERE/"TRACKNET_INPUT.md",
             HERE/"nba.py", HERE/"court_runner.mjs", *(STUDIO/"courts").glob("*.py"),
             STUDIO/"models/tennis-ball.onnx", SOCCER/"src/football/pose.py",
             *available().values(), *(STUDIO/"web").glob("court-*.mjs"),
             STUDIO/"web/court-geometry.json"]
    return guard(TAG, files)


def settings(mode, points):
    anchors = [] if mode == "bare" else (np.array(points)/[1280, 720]).tolist()
    return Settings.from_dict(dict(sport="tennis", mode="detail" if mode == "detail" else "auto",
                                   camera="follow", view="full", match="singles",
                                   fps=RATES[mode], anchors=anchors))


class PerRally:
    """Reuse only stateless inference on byte-identical images; crops may change per step."""
    def __init__(self, nets):
        self.nets = nets
        self.cache = {}
        self.count = Counter()
        self.whole = None

    def predict(self, key, image):
        token = (key, image.shape, image.dtype.str,
                 hashlib.sha256(np.ascontiguousarray(image)).digest())
        if token not in self.cache:
            self.cache[token] = self.nets.predict(key, image)
            self.count[key] += 1
        else:
            self.count[key + "_same"] += 1
        boxes = self.cache[token]
        if key == "tennis" and image.shape == (720, 1280, 3):
            if self.whole is not None:
                raise ValueError("second whole-image call")
            self.whole = [[*b.center, b.score] for b in boxes]
        # Cropping and association can mutate both boxes and joint arrays.
        return copy.deepcopy(boxes)


def stream(z, row, mode):
    src = directory(row["game"], row["clip"])
    for j in range(0, row["n"], 30 // RATES[mode]):
        im = decode_frame(z.read(src + f"{j:04d}.jpg"))
        if im.shape != (720, 1280, 3) or im.dtype != np.uint8:
            raise ValueError("image shape")
        yield im, j/30


def process(images, config, predictor, history):
    cv.setRNGSeed(7)
    session = Session(config, predictor)
    frames, candidates = [], []
    for im, t in images:
        predictor.whole = None
        f = session.step(im, t)
        if (f["status"] in ("play", "unmapped")) != (predictor.whole is not None):
            raise ValueError("detector call")
        frames.append(f)
        candidates.append(predictor.whole)
    result = history(dict(sport="tennis", name="tennis", config=asdict(config),
                          frames=frames, fps=30., edits=[]))
    return dict(frames=frames, candidates=candidates, events=result["actions"])


def header(key, row, mode, stamp):
    return dict(key=key, impl=stamp, mode=mode, n=row["n"],
                data=canonical([row, SOURCES["tracknet"], SOURCES["ace-rallies"]]))


def validate(doc, key, row, mode, stamp):
    want = header(key, row, mode, stamp)
    if any(doc[k] != v for k, v in want.items()):
        raise ValueError("tracknet replay metadata " + key)
    sampled = range(0, row["n"], 30 // RATES[mode])
    if len(doc["frames"]) != len(sampled) or len(doc["candidates"]) != len(sampled):
        raise ValueError("replay length")
    times = set()
    for f, j in zip(doc["frames"], sampled, strict=True):
        if f["t"] != round(j/30, 4):
            raise ValueError("image clock")
        times.add(f["t"])
    for e in doc["events"]:
        if e["t"] not in times or e["known"] not in times or e["known"] < e["t"]:
            raise ValueError("event clock")
    return doc


def cached(key, row, mode, stamp):
    return validate(load(CACHE/TAG/key/(mode+".json")), key, row, mode, stamp)


def run(keys, modes):
    cv.setNumThreads(1)
    table = inventory()
    stamp = revision()
    networks = Networks()
    start = time.monotonic()
    with zipfile.ZipFile(ARCHIVE) as z, court_session() as history:
        for key in (keys or table):
            row = table[key]
            detector = PerRally(networks)
            for mode in (modes or RATES):
                target = CACHE / TAG / key / (mode + ".json")
                if target.is_file():
                    cached(key, row, mode, stamp)
                    continue
                res = process(stream(z, row, mode), settings(mode, row["corners"]), detector, history)
                doc = dict(**header(key, row, mode, stamp), **res)
                validate(doc, key, row, mode, stamp)
                save(target, doc)
                print(key, mode, len(res["frames"]), round(time.monotonic()-start, 2),
                      dict(detector.count), flush=True)
    print("checked", len(keys or table), len(modes or RATES), stamp, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--clip", action="append")
    parser.add_argument("--mode", choices=RATES, action="append")
    args = parser.parse_args()
    run(args.clip, args.mode)
