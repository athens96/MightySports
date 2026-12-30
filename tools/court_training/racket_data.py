"""Build temporal tennis training patches from a local RacketVision checkout.

Only the current and two earlier frames are used. The video split is
checked before a single image is read. No download and no hidden test input.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import time
from collections import deque
from pathlib import Path

import cv2 as cv
import numpy as np

# Keep prior development matches out of the experiment and do not count
# a repeat of R241 a second time. See the overlap protocol in validation.
EXCLUDED = {
    100,
    101,
    102,
    105,
    106,
    107,
    111,
    112,
    114,
    115,
    117,
    118,
    119,
    120,
    121,
    125,
    127,
    130,
    131,
    133,
    135,
    139,
    140,
    142,
    143,
    145,
    146,
    147,
    148,
    149,
    378,
}
SIDE = 160


def partitions(root):
    ids = {}
    for which in ("train", "val", "test"):
        keys = json.loads((root / "racket-splits" / (which + ".json")).read_text())
        ids[which] = sorted(
            {int(match.removeprefix("match")) for match, part in keys if part == "000"}
            - EXCLUDED
        )
    if sum(map(len, ids.values())) != len(set().union(*ids.values())):
        raise ValueError("Overlapping match IDs")
    return ids


def read_labels(path):
    with path.open(encoding="utf-8-sig", newline="") as inp:
        result = {}
        for row in csv.DictReader(inp):
            i = int(row["Frame"])
            if i in result:
                raise ValueError("Duplicate label")
            result[i] = (int(row["Visibility"]), float(row["X"]), float(row["Y"]))
        return result


def sample(frame, grey, older, x, y, scale):
    h, w = frame.shape[:2]
    span = round(SIDE / scale)
    a = min(max(round(x - span * 0.5), 0), w - span)
    b = min(max(round(y - span * 0.5), 0), h - span)
    if min(a, b) < 0:
        raise ValueError("Unexpected frame size")

    def zoom(img):
        return cv.resize(
            img[b : b + span, a : a + span], (SIDE, SIDE), interpolation=cv.INTER_AREA
        )

    return (
        np.dstack((zoom(frame), zoom(grey), zoom(older))),
        (x - a) * SIDE / span,
        (y - b) * SIDE / span,
    )


def negative(frame, grey, x, y, rng):
    h, w = frame.shape[:2]
    for _ in range(14):
        u, v = rng.integers(140, w - 140), rng.integers(140, h - 140)
        if math.hypot(u - x, v - y) < 385:
            continue
        if rng.random() < 0.72:
            a, b = u - 100, v - 100
            patch = frame[b : b + 200, a : a + 200]
            dark = grey[b : b + 200, a : a + 200]
            g = patch[:, :, 1]
            burst = cv.subtract(g, dark)
            diff = cv.subtract(g, cv.blur(g, (19, 19)))
            signal = cv.addWeighted(burst, 0.48, diff, 0.52, 0)
            _, _, _, (dx, dy) = cv.minMaxLoc(cv.GaussianBlur(signal, (5, 5), 1.5))
            u, v = a + dx, b + dy
        return u, v
    return None


def prepare(root, dest):
    cv.setNumThreads(1)
    ids = partitions(root)["train"]
    rng = np.random.default_rng(53414)
    dest.mkdir(exist_ok=True, parents=True)
    start = time.monotonic()
    count = 0
    for n, key in enumerate(ids):
        path = root / "rack" / f"{key:04}"
        out = dest / path.stem
        meta = out.with_suffix(".json")
        raw = out.with_suffix(".u8")
        if (
            meta.exists()
            and raw.stat().st_size
            == len(json.loads(meta.read_text())) * SIDE * SIDE * 5
        ):
            continue
        labels = read_labels(path.with_suffix(".csv"))
        rows = []
        source = cv.VideoCapture(str(path.with_suffix(".mp4")))
        if not source.isOpened():
            raise ValueError(str(path))
        fps = source.get(cv.CAP_PROP_FPS)
        past = deque(maxlen=6)
        with raw.open("wb") as handle:
            try:
                for i in range(max(labels) + 1):
                    ok, img = source.read()
                    if not ok:
                        raise ValueError(("Truncated input", key, i))
                    gray = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
                    if i in labels and len(past) >= 2:
                        seen, x, y = labels[i]
                        stride = (
                            1
                            if len(past) < 4
                            or rng.random() < (0.38 if fps > 40 else 0.67)
                            else 2
                        )
                        a, b = past[-stride], past[-stride * 2]
                        if seen and 0 < x < 1920 and 0 < y < 1080:
                            tile, u, v = sample(
                                img, a, b, x, y, rng.uniform(0.63, 1.12)
                            )
                            handle.write(tile.tobytes())
                            rows.append([i, stride, u, v])
                        point = negative(img, a, x, y, rng)
                        if point:
                            tile, _, _ = sample(
                                img, a, b, *point, rng.uniform(0.57, 1.11)
                            )
                            handle.write(tile.tobytes())
                            rows.append([i, stride, -1, -1])
                    past.append(gray)
            finally:
                source.release()
        meta.write_text(json.dumps(rows))
        count += len(rows)
        if n % 20 == 0 or n == len(ids) - 1:
            print(key, n + 1, count, round(time.monotonic() - start, 1), flush=True)


if __name__ == "__main__":
    cmd = argparse.ArgumentParser(description=__doc__)
    cmd.add_argument("data", type=Path)
    cmd.add_argument("patches", type=Path)
    opt = cmd.parse_args()
    prepare(opt.data, opt.patches)
