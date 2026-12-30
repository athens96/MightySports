"""Fallback for isolated white scores on two separate, differently coloured panels."""

from __future__ import annotations

import re
from itertools import combinations

import cv2 as cv
import numpy as np


def locate(image):
    """Return candidate digit pairs plus a narrow strip to check the broadcast clock."""
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    h, w = gray.shape
    b = cv.threshold(gray, 222, 255, cv.THRESH_BINARY)[1]
    _, _, stats, _ = cv.connectedComponentsWithStats(b)
    groups = []
    for x, y, a, d, n in stats[1:]:
        if not (0.012 * h <= d <= 0.054 * h and 0.16 <= a / d <= 0.99 and n >= 0.18 * a * d):
            continue
        if not (0.015 < y / h < 0.21 or 0.68 < y / h < 0.94):
            continue
        u = x + a // 2
        if u < d or u >= w - d or y < 0.4 * d or y + 1.4 * d > h:
            continue
        # The padding on both sides of an independent score separates it
        # from a letter in a team name or a digit in the running clock.
        margin = max(3, int(0.74 * d))
        edge = max(1, int(d * 0.17))
        left = gray[y : y + d, x - margin : x - edge]
        right = gray[y : y + d, x + a + edge : x + a + margin]
        if not left.size or not right.size or left.std() > 15 or right.std() > 15:
            continue
        if min(left.mean(), right.mean()) > 214 or abs(left.mean() - right.mean()) > 25:
            continue
        groups.append((int(u), int(y + d // 2), int(d)))
    pairs = []
    if len(groups) > 110:
        return []
    for l, r in combinations(sorted(groups), 2):
        x, y, sz = l
        a, b, d = r
        if abs(y - b) > 0.26 * d or abs(d - sz) > 0.24 * d or not 1.7 * d < a - x < 6.1 * d:
            continue
        pairs.append((l, r))
    return pairs


def cut(gray, cell):
    x, y, d = cell
    radius = round(d * 0.63)
    tile = gray[max(0, y - radius) : y + radius + 1, max(0, x - radius) : x + radius + 1]
    if tile.size == 0 or np.ptp(tile) < 24:
        return None
    return cv.resize(cv.normalize(tile, None, 0, 255, cv.NORM_MINMAX), (54, 54), interpolation=cv.INTER_CUBIC)


def read_digits(engine, image, pair):
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    digits = []
    for cell in pair:
        patch = cut(gray, cell)
        if patch is None:
            return None
        values, _ = engine(patch, use_det=False, use_cls=False)
        if not values or values[0][1] < 0.84 or not re.fullmatch(r"[0-9]", values[0][0]):
            return None
        digits.append(int(values[0][0]))
    return digits


def clock_band(image, pair):
    h, w = image.shape[:2]
    x, y, d = pair[0]
    mid = (x + pair[1][0]) // 2
    return image[
        max(0, y - round(d * 1.85)) : min(h, y + round(d * 1.85)),
        max(0, mid - round(w * 0.36)) : min(w, mid + round(w * 0.36)),
    ]
