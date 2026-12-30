"""Re-run the production pipeline on SoccerNet images with an immutable input cache.

Only identical detector inputs may reuse detections. The original decoded
frames still drive the camera, optical flow, team assignment and tracking on
each pass. This stage never reads field coordinates or annotated players.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
from pathlib import Path

import cv2 as cv
import numpy as np
from football.net import MODES, Vision

import gs_run
import gs_source as src
import watch_net_cache as cache
from common import HERE, SOCCER, load, save, sources


class Clip:
    def __init__(self, folder, version, rows, model):
        self.file = folder / (version["clip"] + ".json")
        self.version = version
        self.model = model
        self.by_hash = {q["pixels"]: q for q in rows}
        self.fields = {}
        self.dirty = False
        if self.file.exists():
            doc = load(self.file)
            if doc["version"] != version or set(doc["fields"]) - self.by_hash.keys():
                raise ValueError("landmark model or source mismatch")
            self.fields = doc["fields"]

    def landmarks(self, image):
        pixel = hashlib.sha256(image).hexdigest()
        if pixel not in self.by_hash:
            raise ValueError("different camera frame")
        if pixel not in self.fields:
            score, key = self.model.landmarks(image)
            self.fields[pixel] = [score, key.tolist()]
            self.dirty = True
        score, key = self.fields[pixel]
        return score, np.asarray(key, dtype=np.float32)

    def flush(self):
        if self.dirty:
            save(self.file, {"version": self.version, "fields": self.fields})
            self.dirty = False


class Frozen:
    cpu = specialist = True

    def __init__(self, clip, mode):
        self.clip = clip
        self.fps, kind, ball, self.interval = MODES[mode]
        self.detail = mode == "detail"
        if not ball or kind != "football" or self.fps != gs_run.MODES[mode]:
            raise ValueError("different detector")

    def people(self, image):
        actors, joint, _ = cache.predict(self.clip.by_hash, image)
        return actors, joint

    def ball_candidates(self, image):
        return cache.predict(self.clip.by_hash, image)[2]

    def landmarks(self, image):
        return self.clip.landmarks(image)


def verify_inputs(data, rows):
    index = {q["i"]: (q["frame"], q["pixels"]) for q in data}
    if any(index.get(i) != (frame, pixels) for i, frame, pixels, _ in rows):
        raise ValueError("different image archive or decoder")


def code_version():
    files = sources([HERE / "gs_run.py", Path(__file__), *(SOCCER / "src/football").glob("*.py")])
    return hashlib.sha256(json.dumps([cache.signature(), files], sort_keys=True).encode()).hexdigest()


def replay(work, out, splits, modes, subset, available=False):
    cv.setNumThreads(1)
    revision = code_version()
    model = Vision("detail", cpu=True)
    signature = cache.signature()
    selected = set()
    start = time.monotonic()
    for split in splits:
        with src.open_split(split) as (archive, names, digest):
            for key in names:
                if subset and key not in subset:
                    continue
                if available and not (work / (key + ".json")).exists():
                    continue
                expected = cache.version(signature, key, digest)
                inputs = cache.read(work, expected)
                clip = Clip(work / "marks", expected, inputs, model)
                for mode in modes:
                    target = out / mode / (key + ".json")
                    desc = gs_run.signature(revision, split, mode, key, digest)
                    if not target.exists():
                        pipeline = Frozen(clip, mode)
                        run = gs_run.verify(gs_run.process(archive, desc, pipeline), desc)
                        verify_inputs(inputs, run["rows"])
                        clip.flush()
                        save(target, run)
                    result = gs_run.verify(load(target), desc)
                    verify_inputs(inputs, result["rows"])
                    count = sum(q.get("fieldLines", False) for _, _, _, q in result["rows"])
                    print(
                        split,
                        key,
                        mode,
                        len(clip.fields),
                        count,
                        round(time.monotonic() - start, 1),
                        flush=True,
                    )
                selected.add(key)
    if not selected or set(subset) - selected or revision != code_version():
        raise ValueError("source changed or clips missing")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--work", type=Path, required=True, help="입력 검출 캐시")
    p.add_argument("--out", type=Path, required=True, help="분석 결과 폴더")
    p.add_argument("--split", action="append", choices=src.SPLITS)
    p.add_argument("--mode", action="append", choices=gs_run.MODES)
    p.add_argument("--only", nargs="+")
    p.add_argument("--available", action="store_true", help="입력 준비를 마친 경기만")
    args = p.parse_args()
    replay(
        args.work,
        args.out,
        args.split or list(src.SPLITS),
        args.mode or list(gs_run.MODES),
        args.only or [],
        args.available,
    )
