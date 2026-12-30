"""Independent registration checks. No fitted camera enters reference construction.

On SoccerNet only ground-plane straight markings are eligible. A distance
to a line constrains one direction, not an arbitrary location. To also
test two-dimensional locations, build intersections from annotated lines
that meet on the pitch AND in the image. Do not extrapolate distant edges.
"""
from __future__ import annotations

from collections import Counter
from io import BytesIO
from itertools import combinations
import json
import math
import tarfile
import zipfile

import numpy as np

from field import COLD, SN, TS, WC, test_sequences, ts_ref, world

PITCH = np.array([105., 68.])
IMAGE = np.array([1280., 720.])
SN_RANGE = np.array([959., 539.])
GRID = np.indices((105, 68)).reshape(2, -1).T.astype(float) + .5
ANGLE = math.sin(math.radians(15))
END_TOLERANCE = 5.


def warp(h, pts):
    pts = np.asarray(pts, dtype=float).reshape(-1, 2)
    values = np.column_stack((pts, np.ones(len(pts)))) @ np.asarray(h).T
    if np.any(abs(values[:, 2]) < 1e-11):
        raise ValueError("undefined projection")
    return values[:, :2] / values[:, 2, None]


def visible_grid(matrix):
    inverse = np.linalg.inv(matrix)
    # Reject points behind the camera if a reference spans a horizon line.
    sign = (inverse[2] @ [52.5, 34., 1.]) * (GRID @ inverse[2, :2] + inverse[2, 2])
    pixels = warp(inverse, GRID)
    visible = (sign > 0) & np.all((pixels >= 0) & (pixels < IMAGE), axis=1)
    if not visible.any():
        raise ValueError("no pitch in source image")
    return visible, pixels


def world_refs(kind):
    if kind == "wc":
        with tarfile.open(WC, mode="r:gz") as z:
            for entry in z:
                if entry.isfile() and entry.name.startswith("raw/test/") and entry.name.endswith(".homographyMatrix"):
                    f = z.extractfile(entry).read()
                    yield entry.name.rsplit(".", 1)[0]+".jpg", world(np.loadtxt(BytesIO(f)))
    elif kind == "ts":
        with zipfile.ZipFile(TS) as z:
            for paths in test_sequences(z).values():
                for name in paths:
                    yield name, ts_ref(z, name)
    else:
        raise ValueError(kind)


def segments():
    # Endpoints in the 105 x 68 board. Keep absolute orientation for scoring.
    items = {"Side line left": ((0., 0.), (0., 68.)), "Side line right": ((105., 0.), (105., 68.)),
             "Side line top": ((0., 0.), (105., 0.)), "Side line bottom": ((0., 68.), (105., 68.)),
             "Middle line": ((52.5, 0.), (52.5, 68.))}
    for name, left, sign in (("left", 0., 1), ("right", 105., -1)):
        for size, height, depth in (("Big", 40.32, 16.5), ("Small", 18.32, 5.5)):
            end = left + sign * depth
            top, bottom = 34-height/2, 34+height/2
            prefix = f"{size} rect. {name} "
            items[prefix+"top"] = ((left, top), (end, top))
            items[prefix+"bottom"] = ((left, bottom), (end, bottom))
            items[prefix+"main"] = ((end, top), (end, bottom))
    return {k: np.array(r) for k, r in items.items()}


SEGMENTS = segments()


def cross(u, v):
    return u[0] * v[1] - u[1] * v[0]


def junction(first, second, tolerance):
    a, b = first
    c, d = second
    u, v = b-a, d-c
    len_u, len_v = float(np.linalg.norm(u)), float(np.linalg.norm(v))
    denom = cross(u, v)
    if min(len_u, len_v) < 1.e-6 or abs(denom) < ANGLE*len_u*len_v:
        return None
    first_distance = cross(c-a, v) / denom * len_u
    second_distance = cross(c-a, u) / denom * len_v
    if not (-tolerance <= first_distance <= len_u+tolerance and
            -tolerance <= second_distance <= len_v+tolerance):
        return None
    return a + u * (first_distance/len_u)


INTERSECTIONS = {}
for one, two in combinations(SEGMENTS, 2):
    valid = junction(SEGMENTS[one], SEGMENTS[two], 1e-7)
    if valid is not None:
        INTERSECTIONS[one, two] = valid


def annotated(points):
    images = {}
    extents = {}
    for kind, marks in points.items():
        if kind not in SEGMENTS:
            if not kind.startswith(("Goal ", "Circle ")) and kind != "Line unknown":
                raise ValueError("unknown class "+kind)
            continue
        pts = np.array([[p["x"], p["y"]] for p in marks], dtype="float64").reshape(-1, 2)
        # The archive includes unrounded and uncropped endpoints slightly
        # outside the picture. Preserve them when fitting the line, but
        # never use an intersection outside the image in the 2-D score.
        if not np.isfinite(pts).all() or np.any((pts < -.03) | (pts > 1.03)):
            raise ValueError("pixel bounds")
        if len(pts) < 2:
            continue
        obs = pts * SN_RANGE
        images[kind] = obs
        # Fit a line to every ground truth point. Bound it by their projected
        # extent. There is no assumption that intermediate labels are in order.
        center = obs.mean(axis=0)
        axis = np.linalg.svd(obs-center, full_matrices=False)[2][0]
        coord = (obs-center) @ axis
        if np.ptp(coord) >= 12:
            extents[kind] = center + np.array([min(coord), max(coord)])[:, None] * axis
    pixels, metres = [], []
    for (one, two), expected in INTERSECTIONS.items():
        if one not in extents or two not in extents:
            continue
        ref = junction(extents[one], extents[two], END_TOLERANCE)
        if ref is not None and np.all((ref >= 0) & (ref <= SN_RANGE)):
            pixels.append(ref)
            metres.append(expected)
    return images, np.array(pixels).reshape(-1, 2), np.array(metres).reshape(-1, 2)


def sn_refs():
    with zipfile.ZipFile(SN) as z:
        metadata = json.loads(z.read("test/match_info.json"))
        by_match = json.loads(z.read("test/per_match_info.json"))
        names = {img: i for i, key in enumerate(sorted(by_match), 1) for img in by_match[key]}
        if (len(metadata) != COLD["sn"] or set(metadata) != set(names) or len(by_match) != 54
                or sum(map(len, by_match.values())) != len(names)):
            raise ValueError("inconsistent match IDs")
        for img, m in sorted(metadata.items()):
            info = dict(match=names[img], league=m["league"], season=m["season"])
            labels = json.loads(z.read("test/"+img[:-4]+".json"))
            yield "test/"+img, info, annotated(labels)


def check_truth():
    print("available intersections", len(INTERSECTIONS))
    for kind in ("wc", "ts"):
        ref = dict(world_refs(kind))
        if len(ref) != COLD[kind]:
            raise ValueError("incorrect number of pitch transforms")
        counts = []
        worst = 0
        for h in ref.values():
            inside, pixels = visible_grid(h)
            counts.append(int(inside.sum()))
            err = np.linalg.norm(warp(h, pixels[inside])-GRID[inside], axis=1)
            worst = max(worst, float(err.max()))
        if worst >= .0001:
            raise ValueError("bad source transform round trip")
        print(kind, len(ref), min(counts), np.median(counts), max(counts), worst, flush=True)
    groups, points = Counter(), Counter()
    total = 0
    for _, m, (lines, px, ground) in sn_refs():
        groups[m["league"]] += 1
        total += len(px)
        points[len(ground)] += 1
    print(groups, points, total, flush=True)


if __name__ == "__main__":
    check_truth()

