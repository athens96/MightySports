"""Fixed-lens panning camera. Keep rotations in ray space, not image translations.

An operator supplies four court marks. The model assumes one camera centre,
a centred principal point and square pixels, with optional radial distortion.
Zoom and a new shot require new evidence from the reference frame.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2 as cv
import numpy as np


@dataclass(frozen=True)
class Lens:
    # Focal length and radius are in image widths so calibration survives resizing.
    focal: float
    radial: float

    def project(self, uv):
        # Inverse of the division model used in rays().
        p = uv * self.focal
        r = np.sum(p * p, axis=1, keepdims=True)
        return p * 2 / (1 + np.sqrt(1 + 4 * self.radial * r))

    def rays(self, points):
        radius = np.sum(points * points, axis=1, keepdims=True)
        return points / (self.focal * (1 - self.radial * radius))

    def at(self, width, height):
        return ImageLens(self, width, height)

    def align(self, pairs, shape):
        """Find the rotation common to background points. Downweight players."""
        if not pairs:
            return np.eye(3)
        h, w = shape
        src, dst = pairs[0]
        if len(src) < 10:
            return None

        def unit(points):
            xy = self.rays((points - [0.5 * w, 0.5 * h]) / w)
            p = np.column_stack((xy, np.ones(len(xy))))
            return p / np.linalg.norm(p, axis=1, keepdims=True)

        a, b = unit(src), unit(dst)
        weights = 1.0
        for threshold in (2.2, 1.1, 1.1, 1.1):
            u, _, vt = np.linalg.svd((b * weights).T @ a)
            if np.linalg.det(u @ vt) < 0:
                u[:, -1] *= -1
            rotation = u @ vt
            residual = np.linalg.norm(a @ rotation.T - b, axis=1) * w * self.focal
            weights = 1 / (1 + (residual[:, None] / threshold) ** 2)
        keep = residual < 2.6
        if keep.mean() < 0.55 or np.count_nonzero(keep) < 10:
            return None
        width, height = np.ptp(src[keep], axis=0)
        if width < w * 0.22 or height < h * 0.15:
            return None
        return rotation

    def sweep(self, before, after):
        """Relocate a large pan that left the optical-flow pyramid.

        ORB only proposes correspondences. Require a distributed set of
        matches compatible with one calibrated rotation. A crop, zoom or an
        isolated unchanged logo cannot justify continuing the player tracks.
        """
        if before.shape != after.shape:
            return None
        h, w = after.shape
        detector = cv.ORB_create(1550, nlevels=4, fastThreshold=10, edgeThreshold=18)
        a, ka = detector.detectAndCompute(before, None)
        b, kb = detector.detectAndCompute(after, None)
        if min(len(a), len(b)) < 16:
            return None
        matcher = cv.BFMatcher(cv.NORM_HAMMING)
        pairs = matcher.knnMatch(ka, kb, k=2)
        hits = [p for p, q in pairs if p.distance < 0.79 * q.distance]
        if len(hits) < 14:
            return None
        src = np.array([a[m.queryIdx].pt for m in hits], np.float32)
        dst = np.array([b[m.trainIdx].pt for m in hits], np.float32)
        middle = np.array([w / 2, h / 2])
        left = self.rays((src - middle) / w) * w * self.focal
        right = self.rays((dst - middle) / w) * w * self.focal
        _, fit = cv.findHomography(left, right, cv.RANSAC, 2.5, maxIters=650)
        if fit is None or fit.sum() < 12 or fit.mean() < 0.31:
            return None
        use = fit.ravel() > 0
        src, dst = src[use], dst[use]
        # Recover subpixel correspondences near the coarse descriptor matches.
        opts = {
            "winSize": (17, 17),
            "maxLevel": 1,
            "flags": cv.OPTFLOW_USE_INITIAL_FLOW,
        }
        dst, ok, error = cv.calcOpticalFlowPyrLK(before, after, src, dst, **opts)
        back, reverse, _ = cv.calcOpticalFlowPyrLK(
            after, before, dst, src.copy(), **opts
        )
        keep = (
            (ok.ravel() > 0)
            & (reverse.ravel() > 0)
            & (error.ravel() < 24)
            & (np.linalg.norm(back - src, axis=1) < 1.45)
        )
        if keep.sum() < 11:
            return None
        src, dst = src[keep], dst[keep]
        width, height = np.ptp(dst, axis=0)
        if width < w * 0.22 or height < h * 0.15:
            return None
        turn = self.align([(src, dst)], after.shape)
        if turn is None or np.linalg.norm(turn - np.eye(3)) < 0.065:
            return None
        warp, ok = cv.findHomography(src, dst, cv.RANSAC, 2.6)
        if warp is None or not np.isfinite(warp).all() or ok.sum() < 10:
            return None
        return turn, warp, float(ok.sum() / len(hits))


@dataclass(frozen=True)
class ImageLens:
    model: Lens
    width: int
    height: int

    def unproject(self, pixel):
        x = pixel[0] / self.width - 0.5
        y = (pixel[1] - 0.5 * self.height) / self.width
        z = self.model.focal * (1 - self.model.radial * (x * x + y * y))
        return (x / z, y / z) if z > 1e-6 else None

    def project(self, ray):
        x, y = ray[0] * self.model.focal, ray[1] * self.model.focal
        scale = (
            2
            * self.width
            / (1 + math.sqrt(1 + 4 * self.model.radial * (x * x + y * y)))
        )
        return (self.width * 0.5 + x * scale, self.height * 0.5 + y * scale)


def calibrate(cfg, w, h):
    """Fit a rigid court from the clicked rectangle once, not once per frame."""
    points = np.array(cfg.region, dtype=float)
    vertices = np.column_stack((points, np.zeros(4)))
    uv = (np.array(cfg.anchors) - 0.5) * [1, h / w]
    best = None
    # Search plausible sports and wide-angle focal lengths. Prefer less
    # distortion when two models explain the reference marks equally well.
    for k in (0.0, 0.08, 0.16, 0.24, 0.32):
        for f in (*np.arange(0.6, 1.81, 0.025), 2.0, 2.25, 2.5, 3.0):
            lens = Lens(float(f), k)
            try:
                ok, rot, pos = cv.solvePnP(
                    vertices,
                    lens.rays(uv),
                    np.eye(3),
                    None,
                    flags=cv.SOLVEPNP_ITERATIVE,
                )
            except cv.error:
                continue
            if not ok:
                continue
            R = cv.Rodrigues(rot)[0]
            p = vertices @ R.T + pos.ravel()
            if not np.isfinite(p).all() or p[:, 2].min() <= 0.1:
                continue
            delta = lens.project(p[:, :2] / p[:, 2, None]) - uv
            error = float(np.mean(np.linalg.norm(delta, axis=1)))
            loss = error + 0.001 * k + 0.00012 * abs(f - 1)
            if best is None or loss < best[0]:
                best = (loss, lens, np.column_stack((R[:, :2], pos.ravel())))
    if best is None or best[0] > 0.011:
        raise ValueError(
            "카메라 회전 보정이 어렵습니다. 코트 기준점을 확인하거나 이동 추적을 선택하세요."
        )
    return best[1:]
