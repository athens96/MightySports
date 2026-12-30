"""Pitch model keypoints and ground-plane registration."""

from __future__ import annotations

import cv2 as cv
import numpy as np

# 32 model indices. All coordinates approximate a standard 105 by 68 m ground.
Y = (0, 13.84, 24.84, 43.16, 54.16, 68)
POINTS = np.float32(
    [(0, y) for y in Y]
    + [(5.5, y) for y in Y[2:4]]
    + [(11, 34)]
    + [(16.5, y) for y in Y[1:-1]]
    + [(52.5, y) for y in (0, 24.85, 43.15, 68)]
    + [(88.5, y) for y in Y[1:-1]]
    + [(94, 34)]
    + [(99.5, y) for y in Y[2:4]]
    + [(105, y) for y in Y]
    + [(43.35, 34), (61.65, 34)]
)


def project(h, pts):
    if h is None:
        return None
    arr = np.asarray(pts, dtype=float).reshape(-1, 2)
    x = arr @ h[:2, :2].T + h[:2, 2]
    den = arr @ h[2, :2] + h[2, 2]
    den[np.abs(den) < 1e-8] = np.nan
    return x / den[:, None]


def field_xy(h, xy):
    if h is None:
        return []
    x, y = project(h, xy)[0]
    if -4 <= x <= 109 and -4 <= y <= 72:
        return [round(float(x), 2), round(float(y), 2)]
    return []


def plausible_scale(matrix, players):
    """Reject a field fit that makes the whole squad implausibly large or small.

    A gridiron can supply many consistent *wrong* intersections. Check the
    local horizontal pixels per metre at each individual foot, allowing for
    perspective, camera tilt, crouching and imprecise boxes.
    """
    if matrix is None or len(players) < 2:
        return False
    try:
        image = np.linalg.inv(matrix)
    except np.linalg.LinAlgError:
        return False
    feet = np.array([p.foot for p in players])
    ground = project(matrix, feet)
    z = ground @ image[2, :2] + image[2, 2]
    numerator = image[0, :2] - feet[:, :1] * image[2, :2]
    scales = np.linalg.norm(numerator, axis=1)
    valid = np.isfinite(z) & (scales > 1e-7) & np.all((ground >= [-5, -5]) & (ground <= [110, 73]), axis=1)
    if valid.sum() < max(2, len(players) * 0.36):
        return False
    heights = np.array([p.h for p in players]) * np.abs(z)
    return bool(0.50 < np.median(heights[valid] / scales[valid]) < 3.8)


def calibrate(score, key, shape):
    height, width = shape[:2]
    x, y, c = key.T
    good = (c > 0.47) & (x >= -0.02 * width) & (x <= 1.02 * width) & (y >= 0) & (y < height)
    if score < 0.45 or good.sum() < 5:
        return None
    src, ground = key[good, :2], POINTS[good]
    if cv.contourArea(cv.convexHull(src)) < 0.014 * height * width or np.ptp(ground[:, 0]) < 9:
        return None
    # Fit in both directions: metres are useful for outlier rejection while
    # image error keeps very near lines from being distorted.
    h, mask = cv.findHomography(src, ground, cv.RANSAC, 2.6, maxIters=900, confidence=0.995)
    if h is None or np.linalg.cond(h) > 3e6 or mask.sum() < max(5, 0.55 * len(src)):
        return None
    keep = mask.ravel().astype(bool)
    if np.median(np.linalg.norm(project(np.linalg.inv(h), ground[keep]) - src[keep], axis=1)) > width * 0.038:
        return None
    center = np.median(src[keep], axis=0)
    a, b, d = project(h, [center, center + [width * 0.03, 0], center + [0, height * 0.03]])
    if not (0.22 < b[0] - a[0] < 9 and 0.45 < d[1] - a[1] < 20):
        return None
    return h / h[2, 2]
