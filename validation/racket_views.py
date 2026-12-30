"""Compare observations, never the ball labels. Cached images stay in LAB."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
from pathlib import Path
import time
import zipfile

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, RAW, file_hash, guard, load, save
from fetch import OLD_RACKET
from racket_info import metadata, BASE
from tracknet_source import ARCHIVE, NAMES, directory, identifier

TAG = "racket-overlap"
BUCKET = CACHE / TAG
FACTS = OUT / TAG


def clips():
    kept = metadata()
    public = {}
    for group in ("test", "val", "train"):
        for match, zero in load(BASE / (group + ".json")):
            if zero != "000" or match in public:
                raise ValueError("split")
            public[match] = group
    table = {}
    for row in load(BASE / "dataset_info.json")["clips"]:
        if row["sport"] != "tennis":
            continue
        key = row["match_id"]
        i = int(key.removeprefix("match"))
        part = public[key]
        if i in OLD_RACKET:
            mode = "prior"
        elif i in kept and kept[i]["split"] == part:
            mode = part
        else:
            raise ValueError(key)
        uid = f"R{i:03}"
        if uid in table:
            raise ValueError("two clips " + uid)
        table[uid] = dict(key=uid, source="rack", mode=mode, split=part, game=i, clip=0, n=row["frame_number"],
                          fps=row["fps"], w=row["width"], h=row["height"])
    with zipfile.ZipFile(ARCHIVE) as z:
        counts = Counter(p.rsplit("/", 1)[0] + "/" for p in z.namelist() if p.endswith(".jpg"))
    for game, clip in NAMES:
        prefix = directory(game, clip)
        uid = "T" + identifier(game, clip)
        table[uid] = dict(key=uid, source="tracknet", mode="tracknet", split="", game=game, clip=clip,
                          n=counts.pop(prefix), fps=30., w=1280, h=720)
    if (counts or len(table) != 526 or sum(r["n"] for r in table.values()) != 170234
            or Counter(r["mode"] for r in table.values()) != dict(prior=30, train=350, val=29, test=22, tracknet=95)):
        raise ValueError("sample counts")
    return dict(sorted(table.items()))


def video(row):
    base = "rvexcluded" if row["mode"] == "prior" else "rack"
    p = RAW / base / f"{row['game']:04}.mp4"
    cap = cv.VideoCapture(str(p))
    try:
        if (not cap.isOpened() or abs(cap.get(cv.CAP_PROP_FPS) - row["fps"]) > 1e-4
                or cap.get(cv.CAP_PROP_FRAME_COUNT) != row["n"]):
            raise ValueError("metadata " + row["key"])
        for t in range(row["n"]):
            ok, f = cap.read()
            if not ok:
                raise ValueError((row["key"], t))
            yield f, cap.get(cv.CAP_PROP_POS_MSEC)
        if cap.read()[0]:
            raise ValueError("extra frames " + row["key"])
    finally:
        cap.release()


def stills(row, z):
    root = directory(row["game"], row["clip"])
    for t in range(row["n"]):
        raw = np.frombuffer(z.read(root + f"{t:04}.jpg"), np.uint8)
        yield cv.imdecode(raw, cv.IMREAD_COLOR), (1000*t/row["fps"])


def decode(row, frames):
    n = row["n"]
    thumb = np.empty((n, 90, 160), np.uint8)
    digest = np.empty((n, 32), np.uint8)
    offset = 0.
    count = 0
    for t, (f, ms) in enumerate(frames):
        if f is None or f.shape != (row["h"], row["w"], 3) or f.dtype != np.uint8 or t >= n:
            raise ValueError("frame shape " + row["key"])
        digest[t] = np.frombuffer(hashlib.sha256(np.ascontiguousarray(f)).digest(), np.uint8)
        thumb[t] = cv.cvtColor(cv.resize(f, (160, 90), interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY)
        offset = max(offset, abs(ms - 1000*t/row["fps"]))
        count += 1
    if count != n or n == 0:
        raise ValueError("frame count " + row["key"])
    return thumb, digest, dict(sequence=hashlib.sha256(digest).hexdigest(),
                               distinct=len({k.tobytes() for k in digest}), errMs=round(offset, 5))


def paths(uid):
    return BUCKET / (uid+".npz"), FACTS / (uid+".json")


def extract(row, z, locked):
    store, audit = paths(row["key"])
    if audit.is_file():
        facts = load(audit)
        if (facts["locked"] != locked or any(facts.get(k) != v for k, v in row.items())
                or facts["store"] != file_hash(store)):
            raise ValueError("stale cache " + row["key"])
        return facts
    frames = video(row) if row["source"] == "rack" else stills(row, z)
    thumb, digest, info = decode(row, frames)
    tmp = store.with_suffix(".partial")
    with tmp.open("wb") as f:
        np.savez(f, thumb=thumb, digest=digest)
    tmp.replace(store)
    facts = dict(**row, **info, store=file_hash(store), locked=locked)
    save(audit, facts)
    return facts


def lock():
    return guard(TAG+"-views", [Path(__file__), HERE/"RACKET_OVERLAP.md", HERE/"racket_info.py",
                                HERE/"fetch.py", HERE/"tracknet_source.py", HERE/"common.py"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="+")
    args = parser.parse_args()
    cv.setNumThreads(1)
    table = clips()
    start = time.monotonic()
    locked = lock()
    BUCKET.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ARCHIVE) as z:
        total = 0
        for i, uid in enumerate(args.only or table, 1):
            q = extract(table[uid], z, locked)
            total += q["n"]
            print(i, uid, q["mode"], q["n"], q["distinct"], q["errMs"], total,
                  round(time.monotonic() - start, 2), flush=True)


if __name__ == "__main__":
    main()

