"""Overhead basketball from a calibrated court, stride-four image detections."""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import cv2 as cv
import numpy as np

WEIGHTS = Path(__file__).with_name("overhead-v1.onnx")
SHA256 = "ab31865da92b67015a7e3bea8e3a244a975e81beab0fbe16ce90d3c9167df97e"


def installed():
    if (
        WEIGHTS.is_file()
        and not WEIGHTS.is_symlink()
        and hashlib.sha256(WEIGHTS.read_bytes()).hexdigest() == SHA256
    ):
        return WEIGHTS
    return None


def view(plane):
    if plane is None or plane.cfg.sport != "basketball":
        return False
    anchors = plane.cfg.region
    points = [plane.pixel(p) for p in anchors]
    if any(x is None for x in points):
        return False
    per_meter = [
        math.dist(p, points[i - 1]) / math.dist(anchors[i], anchors[i - 1])
        for i, p in enumerate(points)
    ]
    if not min(per_meter) > 0 or max(per_meter) > min(per_meter) * 1.16:
        return False
    sides = np.diff(np.asarray([*points, points[0]]), axis=0)
    sides = sides / np.linalg.norm(sides, axis=1)[:, None]
    return bool(
        (np.abs(np.sum(sides * np.roll(sides, 1, axis=0), axis=1)) < 0.13).all()
    )


def peaks(net, image, limit):
    h, w = image.shape[:2]
    scale = min(1.33, limit / max(w, h))
    width = max(24, round(w * scale / 8) * 8)
    height = max(24, round(h * scale / 8) * 8)
    img = cv.resize(
        image,
        (width, height),
        interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_LINEAR,
    )
    data = cv.dnn.blobFromImage(img, 1 / 127.5, (width, height), (127.5, 127.5, 127.5))
    maps = net.run(["maps"], {"image": data})[0][0]
    xs, ys = w / width, h / height
    for k in (0, 1):
        heat = maps[k]
        threshold = -2.32
        peaks = cv.dilate(heat, np.ones((3, 3), np.uint8))
        v, u = np.nonzero((heat == peaks) & (heat > threshold))
        for i in np.argsort(-heat[v, u])[: (12 if k else 30)]:
            x, y = int(u[i]), int(v[i])
            dx, dy, lw, lh = map(float, maps[2 + 4 * k : 6 + 4 * k, y, x])
            typical = 12 if k else 40
            a = (4 * x + 2 + 4 * dx) * xs
            b = (4 * y + 2 + 4 * dy) * ys
            rx = typical * 0.5 * math.exp(max(-1.48, min(1.38, lw))) * xs
            ry = typical * 0.5 * math.exp(max(-1.48, min(1.38, lh))) * ys
            if not (0 < a < w and 0 < b < h):
                continue
            p = 1 / (1 + math.exp(-float(heat[y, x])))
            yield (
                ("ball" if k else "person"),
                (max(0, a - rx), max(0, b - ry), min(w, a + rx), min(h, b + ry)),
                p,
            )


class Ball:
    """Use motion on the ground only to select among actual image detections."""

    def __init__(self):
        self.clear()

    def clear(self):
        self.scene = None
        self.location = None
        self.speed = np.zeros(2)
        self.last = -1.0
        self.strong = -1.0

    def update(self, t, shot, boxes):
        if self.scene != shot.scene or not 0 < t - self.last <= 0.84:
            self.clear()
        self.scene = shot.scene
        plane = shot.plane
        w, h = plane.cfg.size
        dt = t - self.last
        chosen = None
        best = 0.0
        for box in boxes:
            if box.kind != "ball" or not box.score >= 0.21:
                continue
            xy = plane.field(box.center)
            if not xy:
                continue
            outside_x = max(0, -xy[0], xy[0] - w)
            outside_y = max(0, -xy[1], xy[1] - h)
            # A shot above the rim can project slightly beyond one edge of
            # the floor. Never admit a distant spectator or an outside corner.
            if outside_x + outside_y > 0.78 or (
                max(outside_x, outside_y) > 0.17 and box.score < 0.53
            ):
                continue
            pos = np.array(xy)
            size = math.sqrt(box.width * box.height) / max(1, plane.scale(xy))
            if not 0.103 < size < 0.605:
                continue
            cost = box.score
            if self.location is not None:
                if dt > 0.27 and box.score < 0.60:
                    continue
                residual = math.dist(pos, self.location + self.speed * min(0.13, dt))
                if math.dist(pos, self.location) > 0.52 + 24 * dt:
                    continue
                if box.score < 0.52 and (
                    residual > 0.31 + 10 * dt or t - self.strong > 0.3
                ):
                    continue
                cost += 0.32 * math.exp(-residual / (0.36 + dt * 7))
            elif box.score < 0.60:
                continue
            if cost > best:
                chosen, best = (box, pos), cost
        if not chosen:
            return None
        box, pos = chosen
        if box.score >= 0.52:
            self.strong = t
        if self.location is not None:
            speed = (pos - self.location) / max(0.018, dt)
            self.speed = 0.41 * self.speed + 0.59 * speed * min(
                1.0, 19 / max(1.0, np.linalg.norm(speed))
            )
        self.location = pos
        self.last = t
        return box
