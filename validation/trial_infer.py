"""Follow-up video analysis with no annotations going into the six pipelines.

Only raw detector outputs for the exact same unmodified 720p photograph are
shared. The memory is cleared every frame. Each stream has a separate clock,
camera, team grouping, tracker, possession and event log. Both event logs are
frozen from images alone. A replay with no detector sharing is in trial_check.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import tarfile
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, SOCCER, file_hash, guard, load, save
from football.analysis import Pipeline, settings
from football.net import Vision
import broadcast_controls as ctl
import align_check
from mot import data
from remap import Recorder, Shared, as_list
from score_controls import ORDER
from trial_source import DIGEST, FILE, length, names, verify_file

TAG = "trial-video"
SEAL = "9a34ed8e4591eafedc5e3edc248e48b69c9a65b65704e967934b7992c974f379"


def revision():
    if file_hash(HERE / "trial_seal.json") != SEAL:
        raise ValueError("review seal changed")
    return guard(TAG, [
        Path(__file__), HERE / "trial_seal.json", HERE / "trial_source.py",
        HERE / "mot.py", HERE / "score_controls.py", HERE / "broadcast_controls.py",
        HERE / "remap.py", HERE / "align_check.py",
        *(SOCCER / "src/football").glob("*.py"),
        *(SOCCER / "models").glob("*.onnx"),
    ])


def path(cell, seq):
    return CACHE / TAG / cell / (seq + ".json")


def read(cell, seq, n, stamp):
    doc = load(path(cell, seq))
    ctl.check(doc, cell, DIGEST, stamp, seq, n)
    if doc["seal"] != SEAL or doc["cell"] != cell or len(doc["cameras"]) != len(doc["frames"]):
        raise ValueError("wrong trial")
    replay = align_check.replay(doc["frames"], doc["cameras"])
    if (replay["primary"], replay["events"], replay["count"]) != (doc["events"], doc["shadow"], doc["count"]):
        raise ValueError("camera replay no longer matches")
    return doc


def photograph(z, seq, i):
    bits = data(z, f"train/{seq}/img1/{i:06d}.jpg", 4 * 1024 * 1024)
    img = cv.imdecode(np.frombuffer(bits, dtype="u1"), cv.IMREAD_COLOR)
    if img is None or img.shape != (720, 1280, 3):
        raise ValueError("bad source photograph")
    return img


class Session:
    def __init__(self, cell, n, net, store):
        self.mode, self.hz = ctl.config(cell)
        self.cell = cell
        self.grid = dict(ctl.grid(n, self.hz))
        self.proxy = Shared(net, self.mode, store)
        self.app = Pipeline(settings(dict(mode=self.mode, ocr=False), n / 25), self.proxy)
        self.app.camera = Recorder()
        self.frames = []
        self.cameras = []

    def observe(self, i, img):
        if i not in self.grid:
            return
        t = self.grid[i]
        self.proxy.idx = i
        frame = self.app.observe(t, img)
        cam = self.app.camera
        if frame["map"] and cam.matrix is None:
            raise ValueError("missing camera matrix")
        self.frames.append([i, frame])
        self.cameras.append(dict(i=i, t=t, scene=frame["scene"], mapped=frame["map"],
                                 moving=as_list(cam.moving), matrix=as_list(cam.matrix),
                                 checked=cam.checked == t, updated=cam.measured == t))

    def finish(self, seq, n, stamp):
        replay = align_check.replay(self.frames, self.cameras)
        if replay["primary"] != self.app.game.events:
            raise ValueError("primary replay disagrees with product")
        doc = dict(digest=DIGEST, signature=stamp, sport="soccer", seq=seq, n=n,
                   seal=SEAL, cell=self.cell, mode=self.mode, hz=self.hz,
                   frames=self.frames, cameras=self.cameras, events=self.app.game.events,
                   shadow=replay["events"], count=replay["count"])
        ctl.check(doc, self.cell, DIGEST, stamp, seq, n)
        save(path(self.cell, seq), doc)


def run(limit=15):
    cv.setNumThreads(1)
    stamp = revision()
    verify_file()
    model = None
    started = time.monotonic()
    with tarfile.open(FILE, "r:") as z:
        items = z.getnames()
        if len(set(items)) != len(items):
            raise ValueError("ambiguous archive member")
        for j, seq in enumerate(names()[:limit]):
            n = length(z, seq)
            memory, sessions = {}, []
            for cell in ORDER:
                if path(cell, seq).exists():
                    read(cell, seq, n, stamp)
                    continue
                if model is None:
                    model = Vision("standard", cpu=True)
                sessions.append(Session(cell, n, model, memory))
            if not sessions:
                continue
            print("start", j, seq, n, len(sessions), flush=True)
            for i in range(1, n + 1):
                if not any(i in s.grid for s in sessions):
                    continue
                memory.clear()
                img = photograph(z, seq, i)
                img.setflags(write=False)
                for s in sessions:
                    s.observe(i, img)
            for s in sessions:
                s.finish(seq, n, stamp)
            print("done", j, seq, n, round(time.monotonic() - started, 1), flush=True)
    if revision() != stamp:
        raise ValueError("implementation changed")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--limit", type=int, choices=range(1, 16), default=15)
    run(cli.parse_args().limit)
