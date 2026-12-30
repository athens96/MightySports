"""Motion evidence for balls above the pitch in a low resolution wide shot.

Positions are image measurements only. We never extrapolate a missing point to
the log or map a lofted ball to a location on the ground.
"""

from dataclasses import dataclass
from math import hypot

import cv2 as cv
import numpy as np

from .pitch import project


@dataclass
class Spot:
    xy: np.ndarray
    area: int
    score: float
    seen: bool = False


def moving_spots(camera, players, hidden, choices, accepted, top):
    gray = camera.gray
    h, w = gray.shape
    bottom = min(h, round(top + h * 0.22))
    prev = cv.warpAffine(camera.before, camera.motion[:2], (w, bottom), borderMode=cv.BORDER_REPLICATE)
    g = gray[:bottom]
    # Require a new bright patch, relative to both the local background
    # and the same part of the scene before the pan.
    changed = (g > 169) & (cv.subtract(g, prev) > 36) & (cv.subtract(g, cv.blur(g, (17, 17))) > 33)
    for box in [*hidden, *(p.box for p in players)]:
        x, y, right, base = map(int, box)
        changed[max(0, y - 1) : base + 2, max(0, x - 1) : right + 2] = False
    n, _, rects, centers = cv.connectedComponentsWithStats(changed.astype(np.uint8))
    if n > 450:
        return []
    spots = []
    for (a, b, dx, dy, area), center in zip(rects[1:], centers[1:]):
        if (
            min(dx, dy) < 2
            or max(dx, dy) > h * 0.043
            or max(dx, dy) > 2.6 * min(dx, dy)
            or area < max(5, 0.33 * dx * dy)
            or area > 0.00079 * h * h
        ):
            continue
        x, y = center + 0.5
        if not (2 < x < w - 2 and y > 2) or g[b : b + dy, a : a + dx].max() < 192:
            continue
        score = max(
            (s for u, v, s, m in choices if m in {"expert", "zoom"} and hypot(x - u, y - v) < 0.011 * h),
            default=0.0,
        )
        seen = accepted is not None and accepted[2] != "flow" and hypot(*(accepted[0] - (x, y))) < h * 0.011
        if y < top or seen or score >= 0.08:
            spots.append(Spot(center + 0.5, int(area), score, seen))
    return spots if len(spots) <= 50 else []


class MeasuredArc:
    """Follow a ball detected over a patterned background at 10 Hz.

    All positions, including the two seeds, come from the detector. A
    prediction can narrow the next search, never supply a missing point.
    """

    def __init__(self):
        self.rows = []
        self.active = None
        self.velocity = None

    def update(self, camera, people, hidden, choices, top, t):
        h, w = camera.gray.shape
        points = []
        for x, y, score, kind in choices:
            if (
                kind not in ("expert", "zoom")
                or score < 0.07
                or not (3 < x < w - 3 and 3 < y < top + 0.088 * h)
            ):
                continue
            if any(l <= x <= r and a <= y <= b for l, a, r, b in hidden):
                continue
            if any(p.box[0] < x < p.box[2] and p.box[1] < y < p.box[3] for p in people):
                continue
            if any(hypot(x - u, y - v) < h * 0.009 for (u, v), _ in points):
                continue
            points.append((np.array([x, y], float), float(score)))
        for row in self.rows:
            for point, _ in row:
                point[:] = camera.motion[:2, :2] @ point + camera.motion[:2, 2]
        self.rows = (self.rows + [points])[-3:]
        if self.active is not None:
            start, at, last = self.active
            self.active = None
            ticks = (t - at) * 10
            if 0 < ticks <= 2.12 and t - start <= 1.8:
                prev = camera.motion[:2, :2] @ last + camera.motion[:2, 2]
                vel = camera.motion[:2, :2] @ self.velocity
                estimate = prev + vel * ticks + [0, h * 0.0032 * ticks * (ticks + 1)]
                close = [
                    (p, s)
                    for p, s in points
                    if p[1] < top + h * 0.053 and hypot(*(p - estimate)) < h * (0.014 + 0.008 * (ticks - 1))
                ]
                if len(close) == 1:
                    p, s = close[0]
                    self.active = (start, t, p.copy())
                    self.velocity = (p - prev) / ticks
                    return p.copy(), s, "air"
                if ticks < 1.3 and not close and 0 <= estimate[1] < top + h * 0.053:
                    self.active = (start, at, prev)
                    self.velocity = vel
        if len(self.rows) < 3 or not points:
            return None
        first, middle, _ = self.rows
        matches = []
        for a, s0 in first:
            for b, s1 in middle:
                dx, dy = b - a
                if not (0.014 * h < abs(dx) < 0.19 * h and -0.16 * h < dy < -0.011 * h):
                    continue
                for c, s2 in points:
                    if c[1] > top + h * 0.024 or min(s0, s1, s2) < 0.105 or s0 + s1 + s2 < 0.83:
                        continue
                    ux, uy = c - b
                    if abs(ux - dx) > 0.012 * h or not 0.0012 * h < uy - dy < 0.019 * h:
                        continue
                    matches.append((c, s2, c - b))
        if len(matches) != 1:
            return None
        point, score, self.velocity = matches[0]
        self.active = (t, t, point.copy())
        return point.copy(), score, "air"


class Flight:
    """Find consecutive measurements consistent with a short ballistic arc."""

    def __init__(self):
        self.track = None
        self.history = []
        self.last = -10
        self.detector_arc = MeasuredArc()
        self.measured = False

    @property
    def velocity(self):
        return (self.detector_arc.velocity if self.measured else self.track[2]) * 10

    def update(self, camera, players, hidden, choices, accepted, t):
        dt = t - self.last
        self.last = t
        self.measured = False
        if camera.before is None or not players or not 0.08 <= dt <= 0.13:
            self.history.clear()
            self.track = None
            self.detector_arc = MeasuredArc()
            if camera.before is None or not players:
                return None
        h = camera.gray.shape[0]
        top = float(np.median([p.box[1] for p in players])) - 0.018 * h
        observed = self.detector_arc.update(camera, players, hidden, choices, top, t)
        # No search until the detector supplies a possible ball.
        if (
            not self.track
            and not any(c[2] >= 0.075 for c in choices)
            and not any(s.score for row in self.history for s in row)
        ):
            self.history.clear()
            return None
        for row in self.history:
            if row:
                coords = project(camera.motion, [p.xy for p in row])
                for s, xy in zip(row, coords):
                    s.xy = xy
        spots = moving_spots(camera, players, hidden, choices, accepted, top)
        self.history.append(spots)
        self.history = self.history[-3:]
        found = self.advance(spots, camera, top, t)
        if found is None and len(self.history) == 3:
            found = self.launch(top, h, t)
        if found is None and len(self.history) >= 2 and (accepted is None or accepted[2] == "flow"):
            found = self.rising(top, h, t)
        if found is None:
            self.measured = observed is not None
            return observed
        return found.xy, float(found.score or 0.12), "air"

    def rising(self, top, h, t):
        """A large visible ball can clear head height in a single interval.

        Require the same apparent size, a clear departure from the detector's
        last observation and no other candidate above the players.
        """
        previous, now = self.history[-2:]
        source = [p for p in previous if p.seen and p.score > 0.38 and p.area > 0.00016 * h * h]
        if len(source) != 1:
            return None
        p = source[0]
        options = [q for q in now if q.xy[1] < top and 0.74 * p.area < q.area < 1.35 * p.area]
        if len(options) != 1:
            return None
        q = options[0]
        dx, dy = q.xy - p.xy
        if abs(dx) < 0.055 * h or dy > -0.09 * h or hypot(dx, dy) > 0.23 * h:
            return None
        self.track = (t, q.xy.copy(), q.xy - p.xy, float(q.area), t)
        return q

    def advance(self, spots, camera, top, t):
        if not self.track:
            return None
        at, last, vel, area, start = self.track
        self.track = None
        if t - start > 2.3 or t - at > 0.21:
            return None
        h = camera.gray.shape[0]
        prev = project(camera.motion, last)[0]
        v = camera.motion[:2, :2] @ vel
        ticks = (t - at) * 10
        expected = prev + v * ticks + np.array([0, 0.008 * h * ticks**2])
        candidates = [
            (hypot(*(s.xy - expected)), s)
            for s in spots
            if s.xy[1] < top and 0.34 * area <= s.area <= 2.3 * area
        ]
        error, spot = min(candidates, key=lambda c: c[0], default=(np.inf, None))
        if error > h * (0.023 + 0.017 * (ticks - 1)):
            if ticks < 1.2 and expected[1] >= 0:
                # One dropout is allowed for reacquisition only.
                self.track = (at, prev, v, area, start)
            return None
        self.track = (t, spot.xy.copy(), (spot.xy - prev) / ticks, 0.6 * spot.area + 0.4 * area, start)
        return spot

    def launch(self, top, h, t):
        first, middle, now = self.history
        arcs = []
        for p in first:
            for q in middle:
                if not (0.31 * p.area <= q.area <= 3.2 * p.area):
                    continue
                strong = max(p.score, q.score) >= 0.22
                pair = (p.seen or q.seen) and p.score >= 0.075 and q.score >= 0.075
                if not (strong or pair):
                    continue
                vx, vy = q.xy - p.xy
                if not (0.039 * h < hypot(vx, vy) < 0.23 * h and abs(vy) > 0.021 * h and abs(vx) > 0.011 * h):
                    continue
                if vy > 0 and not p.xy[1] < q.xy[1] < top:
                    continue
                for z in now:
                    if z.xy[1] >= top or not 0.30 * q.area <= z.area <= 3.0 * q.area:
                        continue
                    dx, dy = z.xy - q.xy
                    if abs(dx - vx) > 0.015 * h or not -0.009 * h < dy - vy < 0.025 * h:
                        continue
                    arcs.append((q, z))
        # Do not break a tie among unrelated lights or the crowd.
        if len(arcs) != 1:
            return None
        q, z = arcs[0]
        self.track = (t, z.xy.copy(), z.xy - q.xy, float(z.area), t)
        return z
