"""Basketball centre and diameter from pixels (BGR, stride four).

The small fully convolutional model runs on CPU. The search area never
depends on an annotation or on knowing a team's attack direction.
"""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import cv2 as cv
import numpy as np

WEIGHTS = Path(__file__).with_name("hoop-v1.onnx")
SHA256 = "0bbca8e6f2fa14d8b5f45b7ae94cad42ea31ae2b489585f5a85986dc4f535694"


def installed():
    if WEIGHTS.is_file() and not WEIGHTS.is_symlink():
        data = WEIGHTS.read_bytes()
        if hashlib.sha256(data).hexdigest() == SHA256:
            return WEIGHTS
    return None


def search(image, people, rims, mode):
    h, w = image.shape[:2]
    players = [o.box for o in people if o.box.height >= 12]
    height = float(np.median([p.height for p in players])) if players else 0.14 * h
    # Keep a wide margin for passes, lobs and a shooter beyond the pack.
    left, top, right, bottom = 0, 0, w, h
    if len(players) >= 3:
        bounds = np.array([p.bounds for p in players + rims])
        left = max(0, int(bounds[:, 0].min() - 2.7 * height))
        right = min(w, math.ceil(bounds[:, 2].max() + 2.7 * height))
        top = max(0, int(bounds[:, 1].min() - 1.8 * height))
        bottom = min(h, math.ceil(bounds[:, 3].max() + 0.6 * height))
    limit = {"fast": 1440, "auto": 1792, "detail": 1984}[mode]
    scale = min(1.5, limit / max(w, h), max(0.32, 96 / max(1, height)))
    return image[top:bottom, left:right], left, top, scale


def peaks(net, view, left, top, scale, *, cutoff=-1.42):
    """Map a local maximum and its sub-pixel offset back to source pixels."""
    h, w = view.shape[:2]
    if min(h, w) < 12:
        return []
    width = max(32, round(w * scale / 8) * 8)
    height = max(32, round(h * scale / 8) * 8)
    small = cv.resize(
        view,
        (width, height),
        interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_LINEAR,
    )
    data = cv.dnn.blobFromImage(
        small, 1 / 127.5, (width, height), (127.5, 127.5, 127.5)
    )
    heat, diameter = net.run(["maps"], {"image": data})[0][0]
    maxima = cv.dilate(heat, np.ones((5, 5), np.uint8))
    ys, xs = np.nonzero((heat == maxima) & (heat > cutoff))
    results = []
    for i in np.argsort(-heat[ys, xs])[:10]:
        x, y = int(xs[i]), int(ys[i])
        if not (0 < x < heat.shape[1] - 1 and 0 < y < heat.shape[0] - 1):
            continue
        region = heat[y - 1 : y + 2, x - 1 : x + 2]
        weights = np.exp((region - region.max()) * 1.35)
        weights /= weights.sum()
        px = 4 * x + 2 + 4 * float(weights[:, 2].sum() - weights[:, 0].sum())
        py = 4 * y + 2 + 4 * float(weights[2, :].sum() - weights[0, :].sum())
        confidence = 1 / (1 + math.exp(-float(heat[y, x])))
        size = math.exp(max(-1.45, min(1.3, float(diameter[y, x])))) * 11 / scale
        u = px * w / width + left
        v = py * h / height + top
        half = size / 2
        results.append(((u - half, v - half, u + half, v + half), confidence))
    return results


def focus(net, image, center, diameter):
    """Recheck a small region at ball scale, not the moving player crop.

    The prior predicts only the search window. Every output needs a local
    peak in this image. Weaker peaks require much tighter agreement.
    """
    h, w = image.shape[:2]
    if not (diameter > 0 and 0 <= center[0] < w and 0 <= center[1] < h):
        return []
    scale = min(1.85, max(0.40, 12 / diameter))
    size = round(192 / scale)
    left, top = np.rint(
        np.clip(
            np.asarray(center) - size * 0.5,
            [0, 0],
            [max(0, w - size), max(0, h - size)],
        )
    ).astype(int)
    region = image[top : top + size, left : left + size]
    offers = peaks(net, region, left, top, scale, cutoff=-2.0)
    found = []
    for bounds, score in offers:
        a, b, c, d = bounds
        if score < 0.12 or not 0.56 * diameter < c - a < 1.8 * diameter:
            continue
        reach = 1.4 if score < 0.27 else 1.7 if score < 0.52 else 3.9
        if math.dist(((a + c) * 0.5, (b + d) * 0.5), center) <= diameter * reach:
            found.append((bounds, score))
    return found
