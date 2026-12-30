"""Run the installed football pipeline on real broadcast pitch views.

Source archives are data only. Standard inference has no label input. The
separate "marked" sensitivity arm receives ideal pitch marks projected in the
first frame of a TS clip. Frame 1 is never scored in that comparison.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
from io import BytesIO
from pathlib import Path
import re
import tarfile
import time
import zipfile

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, RAW, SOCCER, guard, load, save
from fetch import is_valid
from football.analysis import Pipeline, settings
from football.anchors import MarkedViews
from football.net import Vision
from football.pitch import POINTS, project
from proball import ticks

TAG = "fieldmarks"
FOLDER = RAW / TAG
WC = FOLDER / "worldcup14.tar.gz"
SN = FOLDER / "sn-test.zip"
TS = FOLDER / "ts-worldcup.zip"
COLD = {"wc": 186, "ts": 887, "sn": 3141}
SEED = 137
YARD = 0.9144


def verify_files():
    files = load(OUT / f"{TAG}-inputs.json")
    if set(files) != {str(f.relative_to(RAW)) for f in (WC, SN, TS)}:
        raise ValueError("missing pitch source")
    for key, item in files.items():
        if not is_valid(RAW / key, item["size"], item["digest"]):
            raise ValueError("unverified pitch data " + key)
    return {k: q["digest"] for k, q in files.items()}


def revision():
    return guard(TAG, [Path(__file__), HERE/"proball.py", *(SOCCER/"src/football").glob("*.py"),
                       *(SOCCER/"models").glob("*.onnx")])


def test_sequences(z):
    keys = z.read("TS-WorldCup/test.txt").decode("ascii").strip().splitlines()
    train = set(z.read("TS-WorldCup/train.txt").decode("ascii").strip().splitlines())
    if len(keys) != 10 or len(set(keys)) != 10 or len(train) != 33 or train.intersection(keys):
        raise ValueError("unexpected split")
    data = {}
    for key in keys:
        if not re.fullmatch(r"(?:left|right)/[a-zA-Z0-9_-]+", key):
            raise ValueError(key)
        prefix = f"TS-WorldCup/Dataset/80_95/{key}/"
        paths = sorted(n for n in z.namelist() if n.startswith(prefix) and n.endswith(".jpg"))
        if not paths or paths != [prefix+f"IMG_{i+1:03}.jpg" for i in range(len(paths))]:
            raise ValueError(("gaps in TS sequence", key))
        data[key] = paths
    if sum(map(len, data.values())) != COLD["ts"]:
        raise ValueError("wrong TS frame count")
    return data


def sources(kind):
    if kind == "wc":
        with tarfile.open(WC, mode="r:gz") as z:
            names = [r.name for r in z.getmembers() if r.isfile() and re.fullmatch(r"raw/test/\d+\.jpg",r.name)]
            for name in names:
                yield "wc", name, z.extractfile(name).read()
    elif kind == "sn":
        with zipfile.ZipFile(SN) as z:
            names = sorted(n for n in z.namelist() if re.fullmatch(r"test/\d{5}\.jpg", n))
            for name in names:
                yield "sn", name, z.read(name)
    elif kind == "ts":
        with zipfile.ZipFile(TS) as z:
            for key, names in test_sequences(z).items():
                for name in names:
                    yield key, name, z.read(name)
    else:
        raise ValueError(kind)


def picture(data, kind):
    img = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR)
    expect = (540, 960, 3) if kind == "sn" else (720, 1280, 3)
    if img is None or img.shape != expect:
        raise ValueError("unexpected frame geometry")
    return img


def world(p):
    # Both datasets map image pixels to the pitch template in yards.
    if p.shape != (3, 3) or p.dtype.kind != "f" or not np.isfinite(p).all() or np.linalg.matrix_rank(p) != 3:
        raise ValueError("bad ground mapping")
    return np.diag([YARD, YARD, 1.]) @ p


def ts_ref(z, name):
    path = name.replace("/Dataset/", "/Annotations/")[:-4]+"_homography.npy"
    return world(np.load(BytesIO(z.read(path)), allow_pickle=False))


def mark_points(z, first):
    if not first.endswith("/IMG_001.jpg"):
        raise ValueError("mark only the first view")
    ground = POINTS.astype(np.float64)
    uv = project(np.linalg.inv(ts_ref(z, first)), ground) / [1280, 720]
    ok = np.all((uv >= .02) & (uv <= .98), axis=1)
    points = np.column_stack((uv[ok], ground[ok]))
    if len(points) > 16:
        points = points[np.round(np.linspace(0, len(points)-1, num=16)).astype(int)]
    return points.tolist()


class MarkHistory(MarkedViews):
    """Observe which approved mark transform the app actually used."""
    def locate(self, gray, t):
        self.latest = super().locate(gray, t)
        return self.latest


def frame(app, img, t):
    result = app.observe(t, img)
    mapped = bool(result["map"])
    manual = bool(result.get("calibrated"))
    matrix = (app.marked.latest if manual else app.camera.matrix) if mapped else None
    if mapped and (matrix is None or not np.isfinite(matrix).all() or matrix.shape != (3, 3)):
        raise ValueError("no usable pitch transform")
    located = sum(len(player) == 9 for player in result["p"])
    if located and not mapped or manual and not mapped:
        raise ValueError("missing approved field fit")
    return dict(t=t, state=result["state"], players=len(result["p"]), onBoard=located, marked=manual,
                matrix=matrix.tolist() if mapped else None, scene=result["scene"])


def run_cold(kind, rev, hashes, net):
    start = time.monotonic()
    cfg = settings(dict(mode="standard", ocr=False), 1.)
    target = CACHE / TAG / kind
    batch, seen, rows = 0, set(), []
    n = COLD[kind]
    states = Counter()
    for i, (sequence, name, data) in enumerate(sources(kind), 1):
        if name in seen:
            raise ValueError("duplicate picture")
        seen.add(name)
        rows.append((sequence, name, data))
        if len(rows) < 48 and i < n:
            continue
        path = target / f"{batch:04}.json"
        base = dict(revision=rev, inputs=hashes, kind=kind, names=[q[1] for q in rows],
                    hashes=[hashlib.sha256(q[-1]).hexdigest() for q in rows])
        if path.exists():
            doc = load(path)
            if any(doc[k] != v for k, v in base.items()) or len(doc["predicted"]) != len(rows):
                raise ValueError("incompatible field cache")
        else:
            predicted = []
            for seq, _, data in rows:
                cv.setRNGSeed(SEED)
                predicted.append(dict(sequence=seq, **frame(Pipeline(cfg, net()), picture(data,kind), 0.)))
            doc = dict(base, predicted=predicted)
            save(path, doc)
            print(kind, i, "/", n, sum(f["matrix"] is not None for f in predicted), "mapped in batch",
                  round(time.monotonic()-start, 1), flush=True)
        states.update(f["state"] for f in doc["predicted"])
        rows.clear()
        batch += 1
    if rows or len(seen) != n:
        raise ValueError("incomplete test set")
    print(kind, n, states, flush=True)


def sequences(rev, hashes, net):
    with zipfile.ZipFile(TS) as z:
        groups = test_sequences(z)
        for assisted in (False, True):
            for fps in (25, 30):
                for i, (key, paths) in enumerate(groups.items()):
                    target = CACHE / TAG / "sequences" / f"{i:02}-{fps}-{'marked' if assisted else 'auto'}.json"
                    base = dict(revision=rev, inputs=hashes, key=key, names=paths, assumed=fps, assisted=assisted)
                    if target.exists():
                        doc = load(target)
                        if any(doc[k] != v for k, v in base.items()):
                            raise ValueError("sequence cache mismatch")
                        continue
                    cv.setRNGSeed(SEED)
                    length = len(paths)/fps
                    vision = net()
                    cfg = settings(dict(mode="standard", ocr=False), length)
                    marks = None
                    points = []
                    failure = None
                    if assisted:
                        points = mark_points(z, paths[0])
                        img = picture(z.read(paths[0]), "ts")
                        gray = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
                        try:
                            cfg = settings(dict(mode="standard", ocr=False, views=[dict(t=0,points=points)]), length)
                            marks = MarkHistory((1280, 720), [(gray, points)])
                        except ValueError as exc:
                            # Account for a rejected initial view; fall back to auto.
                            failure = str(exc)
                    app = Pipeline(cfg, vision, marked=marks)
                    predicted = []
                    for k, t in ticks(len(paths), vision.fps, fps):
                        data = z.read(paths[k])
                        predicted.append(dict(i=k, digest=hashlib.sha256(data).hexdigest(),
                                              **frame(app, picture(data, "ts"), t)))
                    doc = dict(base, predicted=predicted, rate=vision.fps, marks=len(points), unavailable=failure)
                    save(target, doc)
                    print("sequence", i, fps, assisted, len(predicted), sum(r["marked"] for r in predicted),
                          failure or "", flush=True)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("parts", nargs="+", choices=(*COLD, "sequences"))
    args = cli.parse_args()
    hashes = verify_files()
    rev = revision()
    cv.setNumThreads(1)
    networks = []

    def net():
        if not networks:
            networks.append(Vision("standard", cpu=True))
        return networks[0]

    for part in args.parts:
        if part == "sequences":
            sequences(rev, hashes, net)
        else:
            run_cold(part, rev, hashes, net)

