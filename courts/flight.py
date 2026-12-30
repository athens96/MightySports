"""Court bearings and tennis ball observations across a rotating camera."""

from __future__ import annotations

import math

import cv2 as cv
import numpy as np


def direction(plane, pixel):
    """Unit ray in the reference court's fixed coordinates, positive z down."""
    uv = plane.lens.unproject(pixel)
    if uv is None:
        return None
    axes = plane.matrix[:, :2]
    rotation = np.column_stack((axes, np.cross(*axes.T)))
    ray = rotation.T @ (*uv, 1.0)
    return ray / np.linalg.norm(ray)


def _sideline(plane, pixel):
    """Recover the eye of a pinhole camera from the two metric court axes.

    The focal length is unknown. Solve both orthogonality and equal length
    constraints after moving the principal point to the image centre. A
    top view (parallel edges) or a non-metric four point fit is ambiguous.
    """
    matrix = plane.matrix
    w, h = plane.width, plane.height
    horizon = matrix[2]
    a, b = horizon[:2]
    if math.hypot(a, b) < 0.004:
        return None
    centred = matrix[:2] - np.outer([0.5 * w, 0.5 * h], horizon)
    gram = centred[:, :2].T @ centred[:, :2]
    v = np.array([2 * a * b, a * a - b * b])
    f2 = -np.dot(v, [2 * gram[0, 1], gram[0, 0] - gram[1, 1]]) / np.dot(v, v)
    if not (0.29 * max(w, h)) ** 2 < f2 < (5.5 * max(w, h)) ** 2:
        return None
    normal = np.vstack((centred, horizon * math.sqrt(f2)))
    normal /= np.sqrt(np.sum(normal[:, :2] ** 2) / 2)
    axes = normal[:, :2]
    if np.max(np.abs(axes.T @ axes - np.eye(2))) > 0.025:
        return None
    rotation = np.column_stack((axes, np.cross(*axes.T)))
    eye = -rotation.T @ normal[:, 2]
    eye[2] = abs(eye[2])
    if not (np.isfinite(eye).all() and 3.4 < eye[2] < 64 and np.max(np.abs(eye)) < 115):
        return None
    # Keep the sign of depth when a lob rises beyond the horizon.
    u, v, d = plane.inverse @ (*pixel, 1.0)
    vec = np.array([u - eye[0] * d, v - eye[1] * d, -eye[2] * d])
    size = np.linalg.norm(vec)
    if not size > 1e-8 or not np.isfinite(size):
        return None
    vec /= size
    if np.dot(horizon, [14, 7.5, 1]) < 0:
        vec *= -1
    return [round(float(q), 7) for q in (*eye, *vec)]


def sightline(plane, pixel):
    """Camera centre in metres and unit bearing, positive height above the court."""
    if plane and plane.cfg.sport == "basketball" and plane.lens is None:
        return _sideline(plane, pixel)
    if not plane or plane.lens is None or plane.cfg.sport != "tennis":
        return None
    vec = direction(plane, pixel)
    if vec is None:
        return None
    axes = plane.matrix[:, :2]
    origins = -np.column_stack((axes, np.cross(*axes.T))).T @ plane.matrix[:, 2]
    if not (
        np.isfinite(origins).all()
        and np.max(np.abs(origins)) < 300
        and abs(origins[2]) > 0.4
    ):
        return None
    if origins[2] < 0:
        origins[2], vec[2] = -origins[2], -vec[2]
    return [round(float(q), 7) for q in (*origins, *vec)]


def chroma(image, box):
    """Compressed yellow and pale yellow on clay, with a local contrast check."""
    x, y = map(round, box.center)
    d = round(max(1, min(7, 0.29 * min(box.width, box.height))))
    w = 4 * d + 3
    core = image[max(0, y - d) : y + d + 1, max(0, x - d) : x + d + 1]
    near = image[max(0, y - w) : y + w + 1, max(0, x - w) : x + w + 1, 1]
    if not core.size or not near.size:
        return False
    b, g, r = core.mean(axis=(0, 1))
    high = int(core[:, :, 1].max())
    return (
        high >= 161
        and min(g - b, r - b) > 14
        and abs(g - r) < 52
        and high > np.median(near) + 39
    )


def _rotation(plane):
    axes = plane.matrix[:, :2]
    return np.column_stack((axes, np.cross(*axes.T)))


def _patch(plane, pixel, old, image, half):
    """Align a small crop, including the perspective change at the image edge."""
    x, y = map(round, pixel)
    a, b = max(0, x - half), max(0, y - half)
    c, d = min(plane.width, x + half + 1), min(plane.height, y + half + 1)
    if min(c - a, d - b) < 8:
        return None
    corners = np.float32([(a, b), (c, b), (c, d), (a, d)])
    convert = _rotation(old) @ _rotation(plane).T
    before = []
    for point in corners:
        uv = plane.lens.unproject(point)
        if uv is None:
            return None
        axis = convert @ (*uv, 1.0)
        if axis[2] < 0.3:
            return None
        before.append(old.lens.project(axis[:2] / axis[2]))
    # White border excludes newly uncovered areas from the difference.
    warp = cv.getPerspectiveTransform(np.float32(before), corners - np.float32([a, b]))
    return a, b, cv.warpPerspective(image, warp, (c - a, d - b), borderValue=255)


def _transient(plane, image, previous, predicted, radius):
    """Only fresh bright pixels near a confirmed flight can extend a track."""
    from .detector import Box

    old, prior = previous
    p = _rotation(plane) @ predicted
    if p[2] < 0.3:
        return None
    x, y = plane.lens.project(p[:2] / p[2])
    if not 0 < x < plane.width or not 0 < y < plane.height:
        return None
    half = round(min(100, radius * 2.5 + 12))
    patch = _patch(plane, (x, y), old, prior, half)
    if patch is None:
        return None
    a, b, base = patch
    h, w = base.shape
    region = image[b : b + h, a : a + w]
    green = cv.extractChannel(region, 1)
    # Suppress camera-registration error on logos, court lines and net tape.
    diff = cv.subtract(green, cv.dilate(base, None))
    bright = cv.min(diff, cv.subtract(green, 110))
    strength = cv.GaussianBlur(bright, (5, 5), 1.15)
    yy, xx = np.nonzero((strength == cv.dilate(strength, None)) & (strength >= 28))
    best = 0.0
    found = None
    for i in np.argsort(-strength[yy, xx])[:12]:
        u, v = int(xx[i]), int(yy[i])
        miss = math.hypot(a + u - x, b + v - y) / radius
        if miss > 1.55 or not (3 <= u < w - 3 and 3 <= v < h - 3):
            continue
        area = region[v - 1 : v + 2, u - 1 : u + 2].mean(axis=(0, 1))
        blue, g, r = area
        if g < 154 or min(g, r) < blue - 37 or r < 121:
            continue
        size = max(3, min(12, plane.width * 0.0046))
        if not plane.airborne((a + u, b + v), size, blur=True):
            continue
        up = float(strength[v, u])
        if miss > 0.79 and (up < 52 or min(g, r) - blue < 8):
            continue
        y1, x1 = max(0, v - 9), max(0, u - 9)
        nearby = bright[y1 : v + 10, x1 : u + 10]
        if np.count_nonzero(nearby > max(28, up * 0.55)) > max(72, 3 * size**2):
            continue
        score = up * (1 - 0.40 * miss) + 0.44 * min(50, max(0, min(g, r) - blue))
        if score > max(29, best):
            best = score
            l, t = a + u - size / 2, b + v - size / 2
            found = Box(
                "ball",
                (l, t, l + size, t + size),
                min(0.39, 0.12 + score / 415),
                "motion",
            )
    return found


class PanBall:
    """The same sign stays in the same direction across a pan. A ball moves.
    Store directions only. Output is always one of the detector's current boxes.
    """

    def __init__(self):
        self.scene = None
        self.recent = []
        self.flight = []
        self.last_signal = -1.0
        self.previous = None

    def update(self, image, t, shot, boxes, players=()):
        if self.scene != shot.scene or shot.status != "play" or not shot.plane:
            self.recent = []
            self.flight = []
            self.previous = None
            self.last_signal = -1.0
            self.scene = shot.scene
            if shot.status != "play" or not shot.plane:
                return None
        self.recent = [v for v in self.recent if 0 < t - v[0] < 0.38]
        self.flight = [v for v in self.flight if 0 < t - v[0] <= 0.23]
        plane = shot.plane
        scale = plane.lens.model.focal * plane.width
        last = self.flight[-1] if self.flight else None
        direction_of_motion = None
        if last:
            # Repeated decoded frames should not reset the fitted velocity to zero.
            for ti, r in reversed(self.flight[:-1]):
                if math.dist(r, last[1]) * scale > 3 and last[0] > ti:
                    direction_of_motion = (last[1] - r) / (last[0] - ti)
                    break
        follow = None
        if (
            direction_of_motion is not None
            and self.previous
            and t - self.last_signal <= 0.17
            and 0 < t - last[0] <= 0.112
            and np.linalg.norm(direction_of_motion) > 0.08
        ):
            dt = t - last[0]
            r = max(
                4,
                min(
                    46,
                    scale
                    * (
                        0.002
                        + dt * (0.125 + 0.12 * np.linalg.norm(direction_of_motion))
                    ),
                ),
            )
            follow = _transient(
                plane, image, self.previous, last[1] + direction_of_motion * dt, r
            )
        self.previous = plane, cv.extractChannel(image, 1)
        candidates = []
        picked = None
        best = 0.0
        for box in [*boxes, follow] if follow else boxes:
            if box.kind != "ball" or box.source not in ("tennis", "racket", "motion"):
                continue
            x, y = box.center
            if not 2 < x < plane.width - 2 or not 2 < y < plane.height - 2:
                continue
            d = math.sqrt(box.width * box.height)
            temporal = box.source == "racket"
            net = box.source in ("tennis", "racket")
            if temporal and box.score < 0.12:
                continue
            if not 1.5 <= d <= plane.width * 0.034 or not plane.airborne(
                box.center, d, not net
            ):
                continue
            ray = direction(plane, box.center)
            if ray is None:
                continue
            candidates.append(ray)
            overlap = any(
                abs(p.box.center[0] - x) < min(0.48 * p.box.width, 0.185 * p.box.height)
                and -0.12 < (y - p.box.bounds[1]) / p.box.height < 0.39
                for p in players
            )
            if overlap and (not net or box.score < (0.51 if temporal else 0.35)):
                continue
            repeats = sum(
                t - when > 0.05
                and any(math.dist(ray, v) * scale < max(3, d * 0.62) for v in vs)
                for when, vs in self.recent
            )
            if (
                repeats >= 2
                or repeats
                and (not follow or math.dist(follow.center, box.center) > max(d, 4))
            ):
                continue
            yellow = chroma(image, box)
            moving = False
            if last:
                dt = t - last[0]
                travel = math.dist(ray, last[1])
                # A fast cross-court drive can sweep across most of the picture.
                # Its elevation changes much less than its horizontal bearing.
                rise = abs(ray[2] - last[1][2])
                if travel > 0.044 + dt * 4.3 or rise > 0.013 + dt * 1.21:
                    continue
                if direction_of_motion is not None:
                    miss = math.dist(ray, last[1] + direction_of_motion * dt)
                    moving = rise < 0.009 + 0.54 * dt and miss < max(
                        0.009, dt * (0.22 + 0.24 * np.linalg.norm(direction_of_motion))
                    )
            if not net and not ((yellow or box is follow) and moving):
                continue
            if temporal and box.score < (
                0.21
                if moving and last and t - last[0] < 0.09
                else 0.42
                if moving
                else 0.54
                if yellow
                else 0.79
            ):
                continue
            if (
                not temporal
                and net
                and box.score < (0.055 if moving else 0.24 if yellow else 0.42)
            ):
                continue
            if (
                box is follow
                and picked
                and math.dist(picked[0].center, box.center) < max(3, d * 0.7)
            ):
                continue
            score = (
                box.score
                + (0.31 if net else 0.30 if box is follow else 0)
                + (
                    0.21
                    if follow
                    and math.dist(follow.center, box.center) < max(5, d * 0.84)
                    else 0
                )
                + (0.57 if moving else 0)
                + (0.17 if yellow else 0)
            )
            if score > best:
                best = score
                picked = (box, ray)
        self.recent.append((t, candidates))
        if not picked:
            return None
        if picked[0].source != "motion":
            self.last_signal = t
        self.flight.append((t, picked[1]))
        return picked[0]
