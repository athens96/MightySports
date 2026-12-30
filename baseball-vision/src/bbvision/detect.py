"""Ball candidate detection for fixed cameras: background difference + bright, low-saturation blobs.

No learning yet (PLAN.md M4 starts with background subtraction). Each frame returns a few
candidates; wrong ones are rejected later by multi-view RANSAC and the trajectory fit.
"""

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class Candidate:
    u: float
    v: float
    area: float
    score: float


def background(frames):
    """Per-pixel median of a frame stack (the moving ball is absent from the median)."""
    return np.median(np.stack(frames), axis=0).astype(np.uint8)


def detect(frame, bg, diff_threshold=30, centroid_threshold=8, min_area=2, max_area=1500, min_value=150,
           max_saturation=90, top_k=5):
    diff = cv2.absdiff(frame, bg).max(axis=2)
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    mask = (diff > diff_threshold) & (hsv[..., 2] > min_value) & (hsv[..., 1] < max_saturation)
    mask = mask.astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    out = []
    for i in range(1, n):
        area = stats[i, cv2.CC_STAT_AREA]
        if not (min_area <= area <= max_area):
            continue
        x, y, w, h = stats[i, :4]
        # Silhouette centroid over a padded box: every pixel that differs from the background counts
        # equally. Weighting by difference pulls the centroid toward the sunlit side (~0.5 px bias).
        x0, y0 = max(0, x - 2), max(0, y - 2)
        x1, y1 = min(frame.shape[1], x + w + 2), min(frame.shape[0], y + h + 2)
        wgt = (diff[y0:y1, x0:x1] > centroid_threshold).astype(float)
        ys, xs = np.indices(wgt.shape)
        s = wgt.sum()
        u = (xs * wgt).sum() / s + x0 + 0.5
        v = (ys * wgt).sum() / s + y0 + 0.5
        elongation = max(w, h) / max(1, min(w, h))
        score = float(diff[y:y + h, x:x + w].max()) / (1 + 0.2 * max(0, elongation - 3))
        out.append(Candidate(float(u), float(v), float(area), score))
    out.sort(key=lambda c: -c.score)
    return out[:top_k]
