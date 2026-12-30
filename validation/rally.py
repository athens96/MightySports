"""Paired replays of the same rally through the unmodified Session and CourtHistory."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import asdict
import hashlib
import json
import math
from pathlib import Path
import time

import cv2 as cv

from common import CACHE, HERE, OUT, RAW, SOCCER, STUDIO, file_hash, guard, load, save
from courts.geometry import Settings
from courts.session import Networks, Session
from football.pose import available
from nba import court_session
from racket_info import TEST, metadata

TAG = "rallies"
SEAL = "01ecb22df406b78fa3c5d8d8df040a971b8752e7b788b1f5e0252ac295253e97"
SIZES = ("native", "small")


def canonical(data):
    raw = json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def review():
    path = HERE / "racket_seal.json"
    if file_hash(path) != SEAL:
        raise ValueError("tennis review seal")
    stamp = load(path)
    for name, value in stamp["sha256"].items():
        if file_hash(HERE / name) != value:
            raise ValueError("changed tennis review " + name)
    rows = {int(k): q for k, q in load(HERE / "racket_review.json").items()}
    keep = [q for q in rows.values() if not q["exclude"]]
    if sorted(rows) != TEST or len(keep) != stamp["included"] or sum(len(q["touches"]) for q in keep) != stamp["count"]:
        raise ValueError("review count")
    return rows


def config(corners):
    if len(corners) != 8:
        raise ValueError("four corners required")
    normalized = [[corners[k] / 640, corners[k+1] / 360] for k in range(0, 8, 2)]
    return Settings.from_dict(dict(sport="tennis", mode="auto", match="singles", camera="follow",
                                   fps=60, view="full", anchors=normalized))


def manifest():
    stamp = load(HERE / "racket_seal.json")
    for tag, digest in stamp["inputs"].items():
        if canonical(load(OUT / (tag+"-inputs.json"))) != digest:
            raise ValueError("tennis manifest changed")
    records = review()
    sources = load(OUT / "rack-inputs.json")
    meta = metadata()
    result = {}
    for i in TEST:
        q = records[i]
        if q["exclude"]:
            if q["corners"] is not None or q["touches"]:
                raise ValueError("excluded video with annotations")
            continue
        file = f"rack/{i:04}.mp4"
        if file_hash(RAW / file) != sources[file]["digest"]:
            raise ValueError("different tennis video")
        info = meta[i]
        last = -1
        for e in q["touches"]:
            if (not last < e["frame"] < info["n"] or e["side"] not in ("near", "far")
                    or e["quality"] not in ("H","M") or type(e["serve"]) is not bool):
                raise ValueError("invalid strike")
            last = e["frame"]
        config(q["corners"])
        result[i] = dict(q, **info, file=file, digest=sources[file]["digest"])
    if sum(q["n"] for q in result.values()) != stamp["frames"]:
        raise ValueError("frame length")
    return result


def centered(frame, n, fps):
    """Frame presentation times in [centre - 0.5s, centre + 0.5s)."""
    pad = fps / 2
    if frame < pad - 1e-9 or n - frame < pad - 1e-9:
        return None
    return math.ceil(frame - pad - 1e-9), math.ceil(frame + pad - 1e-9)


def tasks(q):
    windows = [(None, (0, q["n"]))]
    for item in q["touches"]:
        mid = item["frame"]
        span = centered(mid, q["n"], q["fps"])
        if span is not None:
            windows.append((mid, span))
    for mid, (lo, hi) in windows:
        for size in SIZES:
            yield dict(target=mid, first=lo, stop=hi, size=size)


def key(task):
    mid = task["target"]
    return task["size"] + ("-full" if mid is None else f"-{mid:04}")


def revision():
    files = [Path(__file__), HERE / "nba.py", HERE / "court_runner.mjs",
             *(STUDIO/"courts").glob("*.py"), STUDIO / "models/tennis-ball.onnx",
             SOCCER / "src/football/pose.py", *available().values(),
             *(STUDIO/"web").glob("court-*.mjs"), STUDIO / "web/court-geometry.json"]
    return guard(TAG, files)


def capture(filename, n, fps, lo, hi, small):
    # Sequential decode from zero also for short clips, to avoid imprecise seeks.
    src = cv.VideoCapture(str(RAW / filename))
    try:
        actual = src.get(cv.CAP_PROP_FPS)
        if (not src.isOpened() or abs(actual - fps) > .0001
                or int(src.get(cv.CAP_PROP_FRAME_COUNT)) != n or not 0 <= lo < hi <= n):
            raise ValueError("tennis clock")
        for frame in range(hi):
            if not src.grab():
                raise ValueError("early end of stream")
            if frame < lo:
                continue
            pts = src.get(cv.CAP_PROP_POS_MSEC) / 1000
            if not math.isfinite(pts) or abs(pts * actual - frame) > .15:
                raise ValueError((filename, frame, pts, "clock error"))
            ok, img = src.retrieve()
            if not ok or img.shape != (1080, 1920, 3):
                raise ValueError("bad tennis frame")
            if small:
                img = cv.resize(img, (256,144), interpolation=cv.INTER_AREA)
            yield img, (frame - lo) / actual
        if hi == n and src.grab():
            raise ValueError("undeclared frames")
    finally:
        src.release()


def infer(images, corners, nets, history, fps):
    # No clip metadata, reference labels or absolute timestamps reach either model.
    cv.setRNGSeed(7)
    cfg = config(corners)
    session = Session(cfg, nets=nets)
    frames = [session.step(img, t) for img, t in images]
    result = history(dict(name="tennis", sport="tennis", config=asdict(cfg),
                          frames=frames, fps=fps, edits=[]))
    by_t = {f["t"]: f for f in frames}
    if len(by_t) != len(frames):
        raise ValueError("duplicate frame time")
    actions, exchange = [], []
    for e in result["actions"]:
        if e["kind"] in ("stroke", "serve"):
            f = by_t[e["t"]]
            p = next(p for p in f["players"] if p["id"] == e["id"])
            if p["x"] is None or e["known"] < e["t"] or e["known"] not in by_t:
                raise ValueError("invalid hit")
            side = "near" if p["x"] < 11.885 else "far"
            actions.append(dict(kind=e["kind"], t=e["t"], known=e["known"], side=side))
        if e.get("exchange"):
            exchange.append(e)
    return dict(frames=frames, actions=actions, exchange=exchange,
                kinds=dict(Counter(e["kind"] for e in result["actions"])))


def validate(doc, task, q, rev):
    expected = dict(task=task, impl=rev, review=SEAL, digest=q["digest"])
    if any(doc[k] != v for k,v in expected.items()):
        raise ValueError("tennis cache mismatch")
    if (len(doc["frames"]) != task["stop"] - task["first"]
            or any(abs(f["t"] * q["fps"] - j) > .01 for j,f in enumerate(doc["frames"]))):
        raise ValueError("time mixing")


def run(clips, ids):
    cv.setNumThreads(1)
    rev = revision()
    nets = Networks()
    start = time.monotonic()
    with court_session() as history:
        for i in ids:
            q = clips[i]
            frames = actions = 0
            for task in tasks(q):
                dest = CACHE / TAG / str(i) / (key(task)+".json")
                if dest.exists():
                    doc = load(dest)
                else:
                    images = capture(q["file"], q["n"], q["fps"], task["first"], task["stop"], task["size"] == "small")
                    result = infer(images, q["corners"], nets, history, q["fps"])
                    doc = dict(task=task, impl=rev, review=SEAL, digest=q["digest"], **result)
                    validate(doc, task, q, rev)
                    save(dest, doc)
                validate(doc, task, q, rev)
                frames += len(doc["frames"])
                actions += len(doc["actions"])
                if task["target"] is None:
                    print("full",i,task["size"],len(doc["actions"]),round(time.monotonic()-start,1),flush=True)
            print("complete", i, frames, actions, round(time.monotonic()-start,1), flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--ids", nargs="+", type=int, choices=TEST)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    clips = manifest()
    ids = args.ids or list(clips)
    if not set(ids) <= set(clips):
        raise ValueError("ineligible video")
    if args.check:
        for i in ids:
            q = clips[i]
            gen = list(tasks(q))
            print(i, q["fps"], q["n"], len(gen), sum(e["stop"]-e["first"] for e in gen))
    else:
        run(clips, ids)
