"""Small-ball candidates from camera-compensated colour and local motion.

These candidates have a different source label and a lower weight than a
network observation. They do not fill gaps on their own.
"""

from __future__ import annotations

import math

import cv2 as cv
import numpy as np

from . import small_ball
from .detector import Box, nms


def _stripe(g, u, v, size, high):
    """Detect white court lines continuing beyond a small moving shadow."""
    x, y, r = round(u), round(v), max(5, round(size * 1.1))
    h, w = g.shape
    patch = g[
        max(0, y - 3 * r) : min(h, y + 3 * r + 1),
        max(0, x - 3 * r) : min(w, x + 3 * r + 1),
    ]
    # Nearby markings may be just as bright as the ball. Only suppress
    # highlights that are physically joined to a sustained line or logo.
    _, labels, stats, _ = cv.connectedComponentsWithStats(
        cv.compare(patch, max(158, high - 36), cv.CMP_GE)
    )
    i = labels[min(y, 3 * r), min(x, 3 * r)]
    if not i:
        return False
    _, _, width, height, area = stats[i]
    reach = max(width, height)
    return reach >= r * 2.6 and area >= max(0.78 * size * size, reach * 1.8)


def _bright(image, old, players, plane):
    """Short bleached streaks and small highlights, with positive temporal contrast.

    A long-exposure ball can be nearly white on red clay. The green channel
    separates it from the surface even if the red channel is saturated.
    """
    if not players or plane is None:
        return []
    h, w = image.shape[:2]
    g = cv.extractChannel(image, 1)
    increase = cv.subtract(g, cv.extractChannel(old, 1))
    changed = cv.bitwise_and(
        cv.compare(increase, 24, cv.CMP_GT), cv.compare(g, 142, cv.CMP_GT)
    )
    _, labels, stats, centres = cv.connectedComponentsWithStats(changed)
    body = float(np.median([o.box.height for o in players]))
    limit = max(8, min(40, body * 0.23))
    pool = []
    for i in np.argsort(-stats[1:, 4])[:130] + 1:
        x, y, a, b, area = map(int, stats[i])
        if area < 5:
            break
        if min(a, b) < 2 or max(a, b) > limit or max(a, b) > 5.75 * min(a, b):
            continue
        if area < 0.19 * a * b:
            continue
        u, v = centres[i]
        if any(
            q.box.bounds[0] < u < q.box.bounds[2]
            and q.box.bounds[1] < v < q.box.bounds[3]
            for q in players
        ):
            continue
        size = math.sqrt(area * 1.22)
        if not plane.airborne((u, v), size, blur=True):
            continue
        mask = labels[y : y + b, x : x + a] == i
        bright = g[y : y + b, x : x + a][mask]
        high = int(bright.max())
        change = float(np.mean(increase[y : y + b, x : x + a][mask]))
        if high < 169 or change < 33:
            continue
        patch = image[y : y + b, x : x + a][mask].mean(0)
        if patch[0] < 112 or patch[2] < 130 or patch[1] < patch[0] - 34:
            continue
        # Ball-sized openings in long white lines are not isolated highlights.
        pad = max(5, int(size * 0.94))
        region = np.s_[
            max(0, y - pad) : min(h, y + b + pad), max(0, x - pad) : min(w, x + a + pad)
        ]
        surround = g[region]
        contrast = high - float(np.median(surround))
        if contrast < 38:
            continue
        competitor = max(0, cv.countNonZero(changed[region]) - area)
        background = np.count_nonzero(surround > high - 32) - area
        if competitor > area * 1.45 or background > max(area * 2.2, 18):
            continue
        if _stripe(g, u, v, size, high):
            continue
        quality = min(
            0.415,
            0.071
            + min(change, 105) / 610
            + min(contrast, 140) / 1100
            + 0.068 * area / (a * b),
        )
        quality -= 0.042 * max(0, competitor / area - 0.3) + 0.032 * max(
            0, background / area - 0.8
        )
        half = size * 0.5
        pool.append(
            Box("ball", (u - half, v - half, u + half, v + half), quality, "motion")
        )
    return pool


def _tennis(image, delta, players, plane):
    h, w = image.shape[:2]
    # Yellow-green under varied lighting. An achromatic court line cannot qualify.
    b, g, r = cv.split(image.astype(np.int16))
    valid = (
        (g > 137)
        & (r > 108)
        & (g - b > 38)
        & (r - b > 26)
        & (g - r < 0.23 * g)
        & (r - g < 17)
        & (delta > 20)
    )
    mask = valid.astype(np.uint8) * 255
    _, _, stats, centres = cv.connectedComponentsWithStats(mask)
    expected = np.median([o.box.height for o in players]) if players else h * 0.14
    items = []
    for k in np.argsort(stats[1:, 4])[::-1][:80] + 1:
        x, y, a, z, area = map(int, stats[k])
        if (
            area < 4
            or min(a, z) < 2
            or max(a, z) > min(max(9, expected * 0.145), 0.043 * max(w, h))
        ):
            continue
        if area < 0.34 * a * z or max(a, z) > 3.5 * min(a, z):
            continue
        u, v = centres[k]
        if u < 4 or u > w - 4 or v < 7 or v > h - 3:
            continue
        if plane and not plane.airborne((u, v), math.sqrt(a * z), blur=True):
            continue
        patch = valid[max(0, y - 4) : y + z + 4, max(0, x - 4) : x + a + 4]
        if np.count_nonzero(patch) > area * 2.5:
            continue
        spot = image[y : y + z, x : x + a].astype(np.int16)
        if np.max(spot[:, :, 1]) < 163:
            continue
        surround = image[max(0, y - 5) : y + z + 5, max(0, x - 5) : x + a + 5]
        if np.max(spot[:, :, 1]) < np.median(surround[:, :, 1]) + 15:
            continue
        if any(
            q.box.bounds[0] < u < q.box.bounds[2]
            and q.box.bounds[1] < v < q.box.bounds[3]
            for q in players
        ):
            continue
        noise = float(
            np.mean(delta[max(0, y - 8) : y + z + 8, max(0, x - 8) : x + a + 8])
        )
        center = max(
            float(delta[round(v), round(u)]),
            float(np.mean(delta[y : y + z, x : x + a])),
        )
        if center < noise * 1.44:
            continue
        quality = min(
            0.38, 0.06 + max(0.0, center - noise) / 555.0 + 0.086 * area / (a * z)
        )
        items.append(Box("ball", (x, y, x + a, y + z), quality, "motion"))
    return sorted(items, key=lambda o: -o.score)[:10]


def _orange(image, delta, players):
    if not players:
        return []
    h, w = image.shape[:2]
    b, g, r = cv.split(image.astype(np.float32))
    signal = np.minimum((r - g) - np.maximum((g - b) * 0.76, 0), 0.75 * (r - b))
    signal = np.clip(signal - 7, 0, 26)
    offers = []
    body = float(np.median([o.box.height for o in players]))
    for factor in (0.11, 0.173, 0.228):
        d = max(3, min(39, int(body * factor))) | 1
        m = cv.blur(signal, (d, d))
        local = m - 1.1 * cv.blur(signal, (d * 2 + 1, d * 2 + 1))
        peaks = cv.dilate(local, np.ones((d * 2 + 1, d * 2 + 1), np.uint8))
        y, x = np.where((peaks == local) & (local > 1.9) & (m > 3.2))
        for j in np.argsort(-local[y, x])[:50]:
            u, v = int(x[j]), int(y[j])
            if v < h * 0.04 or u < d or u >= w - d or v < d or v >= h - d:
                continue
            change = delta[v - d // 2 : v + d // 2 + 1, u - d // 2 : u + d // 2 + 1]
            if np.mean(change) < 9:
                continue
            distance, k = min(
                (math.dist(a.box.center, (u, v)) / a.box.height, k)
                for k, a in enumerate(players)
            )
            if distance > 1.9:
                continue
            person = players[k].box
            z = person.height
            if v > person.foot[1] + 1 or not 0.054 < d / z < 0.295:
                continue
            if abs(u - person.foot[0]) < z * 0.28 and v > person.foot[1] - z * 0.1:
                continue
            # Moving red jerseys, baselines and elbows tend to fill the outer ring.
            ring = signal[v - d : v + d + 1, u - d : u + d + 1]
            if np.mean(ring >= 8) > 0.66:
                continue
            score = min(13, float(local[v, u])) + min(12.0, float(m[v, u])) * 0.38
            score -= max(0, distance - 0.35) * 5 + abs(d / z - 0.17) * 18
            if score <= 6.6:
                continue
            offers.append(
                Box(
                    "ball",
                    (u - d * 0.5, v - d * 0.5, u + d * 0.5, v + d * 0.5),
                    min(0.44, (score - 4) * 0.052),
                    "motion",
                )
            )
    return nms(offers, 0.23)[:10]


def _screen_change(image, raw, candidate):
    """A pan moves the court but leaves the TV overlay at its old pixels."""
    x, y = map(round, candidate.center)
    r = max(2, round(max(candidate.width, candidate.height) * 0.55))
    rect = np.s_[max(0, y - r) : y + r + 1, max(0, x - r) : x + r + 1]
    change = cv.absdiff(image[rect], raw[rect])
    return np.count_nonzero(np.max(change, axis=2) > 19) >= max(
        3, 0.09 * candidate.width * candidate.height
    )


class Motion:
    def __init__(self, cfg):
        self.cfg = cfg
        self.prev = None
        self.scene = None
        self.duplicates = []

    def observe(self, image, t, shot, players):
        old = self.prev
        raw = old
        first = self.scene != shot.scene
        self.scene = shot.scene
        self.prev = image.copy() if shot.status in ("play", "unmapped") else None
        previous = self.duplicates
        self.duplicates = []
        if self.prev is None or first or old is None or old.shape != image.shape:
            return []
        if shot.step is not None and not np.allclose(shot.step, np.eye(3), atol=0.0001):
            old = cv.warpPerspective(
                old, shot.step, image.shape[1::-1], borderMode=cv.BORDER_REPLICATE
            )
        delta = cv.cvtColor(cv.absdiff(old, image), cv.COLOR_BGR2GRAY)
        if self.cfg.sport == "tennis" and previous:
            # Some 60 Hz broadcasts contain duplicated source frames. Retain
            # the observation only if its measured patch remains unchanged.
            for at, q in previous:
                if t - at > 0.035:
                    continue
                u, v = map(round, q.center)
                r = max(3, round(q.width * 0.75))
                area = delta[max(0, v - r) : v + r + 1, max(0, u - r) : u + r + 1]
                if area.size and np.max(area) < 12:
                    self.duplicates.append(
                        (at, Box("ball", q.bounds, q.score * 0.94, "motion"))
                    )
        if cv.countNonZero(delta) < 3:
            return [q for _, q in self.duplicates]
        if cv.mean(delta)[0] > 30:
            self.duplicates = []
            return []
        if self.cfg.sport == "tennis":
            offers = _tennis(image, delta, players, shot.plane)
            offers.extend(_bright(image, old, players, shot.plane))
            if old is not raw:
                offers = [q for q in offers if _screen_change(image, raw, q)]
            if offers:
                ages = {id(q): at for at, q in self.duplicates}
                keep = nms(offers + [q for _, q in self.duplicates], 0.28)[:10]
                self.duplicates = [(ages.get(id(q), t), q) for q in keep]
            return [q for _, q in self.duplicates]
        if image.shape[1] / image.shape[0] > 3.05:
            return small_ball.classify(image, delta, image.shape[0] * 0.178)
        return _orange(image, delta, players)
