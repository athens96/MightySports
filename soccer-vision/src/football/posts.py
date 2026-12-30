"""Refine a pitch registration using two visible uprights and a crossbar."""

from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations

import cv2 as cv
import numpy as np

from .pitch import project


def line_support(mask, left, right, height):
    # Compare a strip along the expected crossbar to its neighbours.
    # A solid advertising board or a patch of seats should not count as a goal.
    x, y = left
    u, v = right
    xs = np.linspace(x, u, 42)[2:-2].round().astype(int)
    base = y + (v - y) * (xs - x) / (u - x)
    levels = np.arange(round(height * 0.66), round(height * 1.13) + 1)
    if not len(levels):
        return 0.0, 0
    rows = (base[None, :] - levels[:, None] * np.linspace(1.05, 0.95, len(xs))).round().astype(int)
    margin = max(4, round(height * 0.12))
    rows = rows.clip(margin, mask.shape[0] - margin - 1)
    mid = mask[rows, xs].mean(axis=1) / 255
    outside = (mask[rows + margin, xs].mean(axis=1) + mask[rows - margin, xs].mean(axis=1)) / 510
    strength = mid - 0.55 * outside
    best = int(strength.argmax())
    if mid[best] < 0.71:
        return 0.0, 0
    return float(strength[best]), float(levels[best])


def find_goal(image, matrix):
    """Reject geometrically implausible pairs even if their pixels are white."""
    if matrix is None:
        return None
    h, w = image.shape[:2]
    mask = cv.inRange(image, (187, 187, 187), (255, 255, 255))
    kernel = max(7, int(0.023 * h) // 2 * 2 + 1)
    sticks = cv.morphologyEx(mask, cv.MORPH_OPEN, np.ones((kernel, 1), np.uint8))
    n, _, stats, centers = cv.connectedComponentsWithStats(sticks)
    if not 3 <= n <= 360:
        return None
    keep = (stats[:, 3] >= 0.038 * h) & (stats[:, 3] < h * 0.34) & (stats[:, 2] < 0.30 * stats[:, 3])
    if keep.sum() < 2:
        return None
    candidates = np.column_stack((centers[keep, 0], stats[keep, 1] + stats[keep, 3], stats[keep, 3]))
    ground = project(matrix, candidates[:, :2])
    poles = []
    for (x, y, length), (u, v) in zip(candidates, ground):
        if min(abs(u), abs(u - 105)) <= 10 and 16 < v < 52:
            poles.append((x, y, length, u, v))
    if not 2 <= len(poles) <= 24:
        return None
    best = None
    expanded = None
    for l, r in combinations(sorted(poles), 2):
        x, y, a, p, q = l
        u, v, b, j, k = r
        width, height = u - x, min(a, b)
        center = (p + j) / 2
        side = 0 if center < 52.5 else 105
        if (
            max(a, b) > 1.5 * height
            or not 1.25 < width / height < 3.45
            or width < 0.042 * w
            or abs(v - y) > 0.5 * width
            or abs(p - j) > 3.6
            or not 3.9 <= abs(k - q) <= 11.3
            or (q < k) != bool(side)
            or abs((q + k) / 2 - 34) > 10
        ):
            continue
        if expanded is None:
            expanded = cv.dilate(mask, np.ones((3, 3), np.uint8))
        strength, high = line_support(expanded, (x, y), (u, v), height)
        if strength < 0.48:
            continue
        quality = strength + min(height / h, 0.15) - abs(7.32 - abs(k - q)) * 0.025
        if best is None or quality > best[0]:
            best = (quality, np.array([[x, y], [u, v]]), high, side)
    if best is None:
        return None
    _, points, high, side = best
    return points, high, side


def align(matrix, posts):
    """Pin the goal centre, tapering the measured offset to zero towards midfield."""
    bases, _, side = posts
    x, y = project(matrix, bases).mean(axis=0)
    correction = np.array([side - x, 34 - y])
    if abs(correction[0]) > 10 or abs(correction[1]) > 10:
        return matrix
    # A planar affine correction keeps lines straight. Avoid rescaling the
    # entire pitch when only one end is visible in a tight camera angle.
    far = 52.5
    m = np.eye(3)
    m[:2, 0] -= correction / (far - x)
    m[:2, 2] += correction * far / (far - x)
    return m @ matrix


def relative_to_goal(posts, xy):
    """Image position in units of goal width and crossbar height, not 3-D coordinates."""
    left, top, right, bottom, high, _ = posts
    if right - left < 1 or high < 1:
        return None
    x, y = xy
    along = (x - left) / (right - left)
    up = (top + along * (bottom - top) - y) / high
    return along, up


def near_goal(posts, xy):
    if posts is None:
        return False
    bases, high, side = posts
    values = relative_to_goal([*bases[0], *bases[1], high, side], xy)
    return values is not None and -1.05 < values[0] < 2.05 and -0.45 < values[1] < 1.7


@dataclass
class Corner:
    """Only the visible upright and its crossbar junction. The other post is unknown."""

    x: float
    top: float
    base: float
    side: int

    def advance(self, h):
        a, b = project(h, [[self.x, self.top], [self.x, self.base]])
        return Corner((a[0] + b[0]) * 0.5, a[1], b[1], self.side)

    def agrees(self, matrix):
        """The visible upright must land close to a real goal post."""
        if matrix is None:
            return False
        x, y = project(matrix, [self.x, self.base])[0]
        return abs(x - self.side) < 7 and abs(abs(y - 34) - 3.66) < 5.5

    def near(self, x, y):
        height = self.base - self.top
        distance = (x - self.x) * (1 if self.side == 0 else -1)
        return (
            -3.3 * height < distance < 2.2 * height and self.top - 0.2 * height < y < self.base + 0.7 * height
        )

    def coordinates(self):
        return [round(float(n), 1) for n in (self.x, self.top, self.base)] + [self.side]


def clipped_goal(img, mask, poles, bars, side, spot):
    """A single upright is usable only with a crossbar extending to the image boundary."""
    h, w = img.shape[:2]
    edge = w - 1 if side else 0
    best = None
    for x, top, bottom in poles:
        visible = abs(edge - x)
        if not 0.095 * w < visible < 0.48 * w or bottom - top < 0.098 * h or bottom >= spot[1] + 0.05 * h:
            continue
        for x0, y0, x1, y1 in bars:
            if abs(x0 - x1) < 0.52 * visible or min(abs(x0 - edge), abs(x1 - edge)) > 0.22 * visible:
                continue
            slope = (y1 - y0) / (x1 - x0)
            y = y0 + (x - x0) * slope
            if abs(top - y) > 0.026 * h or not 0 <= y < mask.shape[0]:
                continue
            xs = np.linspace(edge, x, 50).round().astype(int)
            ys = (y0 + (xs - x0) * slope).round().astype(int)
            if min(ys) < 0 or max(ys) >= len(mask) - 7:
                continue
            strength = np.mean(mask[ys, xs] > 0)
            if strength < 0.83 or np.mean(mask[ys + 6, xs] > 0) > 0.48:
                continue
            # A shirt or keeper can hide a short part of an upright.
            col = round(x)
            length = bottom - y
            a, b = round(y), min(len(mask), round(y + min(0.34 * h, 1.55 * length)))
            bright = (mask[a:b, col - 5 : col + 6] > 0).any(axis=1)
            if len(bright) < 2 or bright.mean() < 0.49:
                continue
            runs = np.where(np.convolve(bright.astype(int), np.ones(7, dtype=int), mode="valid") == 0)[0]
            length = float(runs[0]) if len(runs) else float(len(bright))
            if length < 0.106 * h or not 0.7 < visible / length < 3.1:
                continue
            low = round(y + length)
            grass = img[low : low + round(0.55 * length), col - 30 : col + 30]
            if not grass.size:
                continue
            turf = cv.inRange(cv.cvtColor(grass, cv.COLOR_BGR2HSV), (22, 15, 34), (92, 255, 253))
            if (turf > 0).mean() < 0.38:
                continue
            quality = strength + abs(x1 - x0) / visible + length / h
            if best is None or quality > best[0]:
                best = (quality, Corner(x, y, y + length, side))
    return best[1] if best else None


def image_goal(img, key):
    """Locate a goal frame using painted segments and penalty-area landmarks."""
    h, w = img.shape[:2]
    left, right = key[8, 2], key[21, 2]
    if max(left, right) < 0.54 or abs(left - right) < 0.24:
        return
    side = 0 if left > right else 105
    spot = key[8 if side == 0 else 21, :2]
    area = key[:13] if side == 0 else key[17:30]
    if np.count_nonzero(area[:, 2] > 0.5) < 4:
        return
    end = min(round(0.78 * h), round(spot[1] + 0.12 * h))
    if end < 0.12 * h:
        return
    mask = cv.inRange(img[:end], (175, 171, 165), (255, 255, 255))
    lines = cv.createLineSegmentDetector(cv.LSD_REFINE_NONE).detect(mask)[0]
    if lines is None or len(lines) > 1500:
        return
    parts = lines[:, 0].astype(float)
    dx, dy = np.abs(parts[:, :2] - parts[:, 2:]).T
    uprights = parts[(dy >= 0.049 * h) & (dx < dy * 0.133)]
    bars = parts[(dx >= 0.09 * w) & (dy < dx * 0.19)]
    if not 1 <= len(uprights) <= 65 or not len(bars):
        return
    poles = sorted(((x + u) * 0.5, min(y, v), max(y, v)) for x, y, u, v in uprights)
    thick = cv.dilate(mask, np.ones((3, 3), np.uint8))
    best = None
    for (x, y, a), (u, v, b) in combinations(poles, 2):
        width = u - x
        if not 0.118 * w < width < 0.58 * w or abs(v - y) > 0.19 * width:
            continue
        if not x - width < spot[0] < u + width or not max(y, v) < spot[1]:
            continue
        if not 0.28 * width < max(a - y, b - v) < 0.65 * width or min(a - y, b - v) < 0.16 * width:
            continue
        for x0, y0, x1, y1 in bars:
            if (
                min(x0, x1) < x - 0.07 * width
                or max(x0, x1) > u + 0.07 * width
                or abs(x1 - x0) < 0.57 * width
            ):
                continue
            slope = (y1 - y0) / (x1 - x0)
            yl, yr = y0 + (x - x0) * slope, y0 + (u - x0) * slope
            if max(abs(y - yl), abs(v - yr)) > 0.08 * width or min(yl, yr) < 4:
                continue
            height = max(a - yl, b - yr)
            if not 1.58 < width / height < 3.4:
                continue
            cols = np.linspace(x, u, 62).round().astype(int)
            rows = np.linspace(yl, yr, 62).round().astype(int)
            pad = max(4, round(height * 0.11))
            if min(rows) <= pad or max(rows) >= end - pad:
                continue
            strength = (thick[rows, cols] > 0).mean()
            outside = ((thick[rows - pad, cols] > 0).mean() + (thick[rows + pad, cols] > 0).mean()) / 2
            if strength < 0.83 or strength - 0.5 * outside < 0.66:
                continue
            low = round(max(yl, yr) + height)
            region = img[low : low + round(height * 0.38), round(x) : round(u)]
            if not region.size:
                continue
            hsv = cv.cvtColor(region, cv.COLOR_BGR2HSV)
            turf = (cv.inRange(hsv, (22, 15, 34), (92, 255, 253)) > 0).mean()
            if turf < 0.43:
                continue
            quality = strength - 0.5 * outside + 0.3 * turf + (0.4 * min(a - y, b - v) + abs(x1 - x0)) / width
            if best is None or quality > best[0]:
                best = (
                    quality,
                    np.array([[x, yl + height], [u, yr + height]], dtype=float),
                    float(height),
                    side,
                )
    return best[1:] if best is not None else clipped_goal(img, thick, poles, bars, side, spot)
