"""Tennis ball heat map. Weights can be shared, but history belongs to a session."""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import cv2 as cv
import numpy as np

WEIGHTS = Path(__file__).with_name("racket-v1.onnx")
SHA256 = "51f5298b5346217fb00cb43dc0df0b3a5bf0c8a42463e0a2e4c079fee7184ac2"


def installed():
    if (
        WEIGHTS.is_file()
        and not WEIGHTS.is_symlink()
        and hashlib.sha256(WEIGHTS.read_bytes()).hexdigest() == SHA256
    ):
        return WEIGHTS
    return None


def resize(image, limit):
    h, w = image.shape[:2]
    s = min(1.4, limit / max(h, w))
    width = max(24, round(w * s / 8) * 8)
    height = max(24, round(h * s / 8) * 8)
    if width == w and height == h:
        return image
    return cv.resize(
        image,
        (width, height),
        interpolation=cv.INTER_AREA if s < 1 else cv.INTER_LINEAR,
    )


def _same_view(current, recent, older):
    # Match coarse structure before handing the heat map a pair from the
    # capture buffer. Never compare a rally with a cutaway or an advert.
    def thumbnail(frame):
        return cv.resize(frame, (48, 27), interpolation=cv.INTER_AREA)

    now = thumbnail(current)
    for earlier in (recent, older):
        delta = cv.absdiff(now, thumbnail(earlier))
        if delta.mean() > 22 or np.mean(delta > 42) > 0.17:
            return False
    return True


class Window:
    """Two earlier greys from the same uninterrupted camera shot, capped in time and memory."""

    def __init__(self):
        self.previous = None
        self.older = None
        self.last = None
        self.frame = None
        self.using_capture = False

    def update(self, image, t, shot, mode, *, history=None):
        self.using_capture = False
        if shot.status not in ("play", "unmapped"):
            self.previous = self.older = self.last = self.frame = None
            return None
        key = shot.scene, image.shape, mode
        small = resize(image, {"fast": 960, "auto": 1280, "detail": 1536}[mode])
        gray = cv.cvtColor(small, cv.COLOR_BGR2GRAY)
        gap = t - self.last if self.last is not None and self.frame == key else 0.0
        if history is not None and 0.065 < gap <= 0.55 and _same_view(gray, *history):
            # Auxiliary pictures inform only the current observation. They
            # never advance the camera, pose tracker, ball path or match clock.
            self.using_capture = True
            self.previous, self.older = (
                cv.resize(
                    frame, (gray.shape[1], gray.shape[0]), interpolation=cv.INTER_LINEAR
                )
                for frame in history
            )
        elif not 0 < gap <= 0.186:
            self.previous = self.older = gray
        self.frame, self.last = key, t
        channels = small, self.previous, self.older
        self.older, self.previous = self.previous, gray
        return channels


def peaks(net, window, size):
    w, h = size
    frame, a, b = window
    ih, iw = a.shape
    channels = np.empty((1, 5, ih, iw), dtype=np.float32)
    channels[0, :3] = frame.transpose(2, 0, 1)
    channels[0, 3] = a
    channels[0, 4] = b
    channels *= 1 / 127.5
    channels -= 1
    heat, dx, dy = net.run(["maps"], {"image": channels})[0][0]
    maxima = cv.dilate(heat, np.ones((5, 5), np.uint8))
    ys, xs = np.nonzero((heat == maxima) & (heat > -3.4))
    found = []
    for i in np.argsort(-heat[ys, xs])[:20]:
        x, y = int(xs[i]), int(ys[i])
        u = (x + 0.5 + float(dx[y, x])) * 4 * w / iw
        v = (y + 0.5 + float(dy[y, x])) * 4 * h / ih
        conf = 1 / (1 + math.exp(-float(heat[y, x])))
        if 0 < u < w and 0 < v < h:
            found.append((u, v, conf))
    return found


def _changed(capture, point, size):
    # Only a small patch around the heat-map centre counts. Allow either
    # earlier picture to differ: shared tabs sometimes duplicate one tick.
    image, recent, older = capture
    h, w = recent.shape
    x = int(point[0] * w / size[0])
    y = int(point[1] * h / size[1])
    patch = np.s_[max(0, y - 3) : y + 4, max(0, x - 3) : x + 4]
    now = cv.cvtColor(image[patch], cv.COLOR_BGR2GRAY)
    return any(cv.norm(now, ref[patch], cv.NORM_INF) >= 12 for ref in (recent, older))


class Rally:
    """Associate current frame peaks. No prediction is returned as a measurement.

    For a normal broadcast a court fit may not exist. Compare centres in
    image widths, carrying the evidence along with each camera transform.
    """

    def __init__(self):
        self.scene = None
        self.recent = []
        self.path = []
        self.strong = -1.0
        self.alternative = []

    def update(self, t, shot, boxes, size, *, capture=None):
        from .geometry import _point

        w, h = size
        valid = shot.status in ("play", "unmapped")
        if (
            not valid
            or shot.scene != self.scene
            or self.recent
            and t <= self.recent[-1][0]
        ):
            self.recent = []
            self.path = []
            self.strong = -1.0
            self.alternative = []
        self.scene = shot.scene
        if not valid:
            return None
        # Keep three comparisons available at low capture rates. Only the
        # static clutter check may look this far back, never the flight path.
        period = t - self.recent[-1][0] if self.recent else 0
        horizon = max(0.55, min(1.05, 3.5 * period)) if period < 0.55 else 0
        self.recent = [r for r in self.recent if 0 < t - r[0] <= horizon]
        self.path = [r for r in self.path if 0 < t - r[0] <= 0.226]
        if shot.step is not None:
            self.alternative = [
                (s, p)
                for s, q in self.alternative
                if (p := _point(shot.step, q)) is not None
            ]
            self.path = [
                (s, p) for s, q in self.path if (p := _point(shot.step, q)) is not None
            ]
            self.recent = [
                (s, [p for q in peaks if (p := _point(shot.step, q)) is not None])
                for s, peaks in self.recent
            ]
        last = self.path[-1] if self.path else None
        speed = None
        if last:
            dt = t - last[0]
            for when, xy in reversed(self.path[:-1]):
                delta = last[0] - when
                if delta > 0.13:
                    break
                if math.dist(last[1], xy) > max(0.0016 * w, 2) and delta >= 0.013:
                    speed = tuple((a - b) / delta for a, b in zip(last[1], xy))
                    break
        peaks = []
        alternative = None
        best = 0.0
        picked = None
        for box in boxes:
            if (
                box.kind != "ball"
                or box.source not in ("racket", "tennis")
                or box.score < 0.11
            ):
                continue
            p = box.center
            if not (1 < p[0] < w - 1 and 1 < p[1] < h - 1):
                continue
            if box.score > 0.22:
                peaks.append(p)
            static = 0
            for when, points in self.recent:
                if t - when > 0.09 and any(
                    math.dist(p, old) < max(2.5, 0.0031 * w) for old in points
                ):
                    static += 1
                    if static >= 3:
                        break
            if static >= 3:
                continue
            confidence = box.score
            if box.source == "tennis":
                confidence = 0.90 * confidence
            if (
                capture is not None
                and confidence < 0.75
                and not _changed(capture, p, size)
            ):
                continue
            if (
                last
                and confidence >= 0.645
                and (alternative is None or confidence > alternative[0])
            ):
                alternative = confidence, p
            cutoff = 0.625
            merit = confidence
            if last:
                length = math.dist(last[1], p) / w
                if length > 0.023 + dt * 2.84:
                    continue
                predicted = (
                    last[1]
                    if speed is None
                    else tuple(a + v * dt for a, v in zip(last[1], speed))
                )
                residual = math.dist(predicted, p) / w
                radius = 0.0045 + dt * (0.42 if speed is not None else 0.88)
                cost = min(residual, length * 1.16 + 0.005) / radius
                merit += 0.26 * max(0.0, 1 - cost * 0.53)
                if t - self.strong <= 0.173:
                    if cost < 0.32 and speed is not None:
                        cutoff = 0.22
                    elif cost < 0.76:
                        cutoff = 0.27
                    elif cost < 1.58:
                        cutoff = 0.40
                    elif cost < 2.62:
                        cutoff = 0.53
            if confidence >= cutoff and merit > best:
                picked = box
                best = merit
        self.recent.append((t, peaks))
        # At contact the outgoing ball can be stronger than a slowly moving
        # shoe but outside the old velocity gate. Wait for consistent evidence
        # over multiple exposures, then drop the lock. Do not draw a jump.
        alt = self.alternative
        if alternative and alternative[0] - (picked.score if picked else 0.0) >= 0.085:
            point = alternative[1]
            if alt:
                age = t - alt[-1][0]
                if age > 0.132 or math.dist(point, alt[-1][1]) / w > 0.017 + 2.45 * age:
                    alt.clear()
            alt.append((t, point))
            del alt[:-2]
            if (
                len(alt) >= 2
                and t - alt[0][0] >= 0.014
                and math.dist(alt[0][1], point) > w * 0.006
            ):
                self.path.clear()
                alt.clear()
                self.strong = -1.0
                return None
        else:
            alt.clear()
        if picked:
            self.path.append((t, picked.center))
            if picked.score >= 0.50:
                self.strong = t
        return picked
