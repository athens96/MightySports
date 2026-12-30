"""Causal association with explicit abstention. Missing samples stay missing."""

from __future__ import annotations

import math
from dataclasses import dataclass

import cv2 as cv
import numpy as np
from scipy.optimize import linear_sum_assignment

from .detector import Box
from .flight import PanBall
from .geometry import _point


def _lab(bgr):
    return cv.cvtColor(np.uint8([[bgr]]), cv.COLOR_BGR2LAB)[0, 0].astype(np.float32)


def shirt(image, box):
    """Prioritise the middle of the shirt. Avoid shorts, elbows and the head."""
    a, b, c, d = map(round, box.bounds)
    patch = image[max(0, b) : d, max(0, a) : c]
    if patch.size < 9:
        return None
    tile = cv.resize(patch, (20, 48), interpolation=cv.INTER_AREA)
    lab = cv.cvtColor(tile[8:25, 6:14], cv.COLOR_BGR2LAB).reshape(-1, 3)
    # A large white numeral tends to dominate a mean luminance estimate.
    return np.array(
        [np.percentile(lab[:, 0], 25), *np.median(lab[:, 1:], axis=0)], np.float32
    )


def _kit(image, box):
    """Appearance from the current detection only. The lower central band
    helps disambiguate opponents in similar lighting and matching shirts.
    Keep the descriptor local to the track, not in the exported recording.
    """
    a, b, c, d = map(round, box.bounds)
    patch = image[max(0, b) : d, max(0, a) : c]
    if patch.size < 9:
        return None, None
    tile = cv.resize(patch, (20, 48), interpolation=cv.INTER_AREA)
    view = cv.cvtColor(tile, cv.COLOR_BGR2LAB)
    aerial = box.source == "overhead"
    part = view[19:35, 5:15] if aerial else view[10:25, 6:14]
    lab = part.reshape(-1, 3)
    # Avoid the head in the overhead view. An upright player has a
    # relatively wide panel of jersey visible below the shoulders.
    low = 38 if aerial else 31
    lower = np.percentile(lab[:, 0], low)
    upper = lab[lab[:, 0] >= lower]
    value = np.percentile(upper[:, 0], low) if aerial else lower
    color = np.asarray([value, *np.median(upper[:, 1:], axis=0)], np.float32)
    if aerial:
        # Garments rotate around the centre overhead. Use a symmetric
        # bright/dark distribution in place of a fixed shorts rectangle.
        luminance = cv.cvtColor(patch, cv.COLOR_BGR2LAB)[:, :, 0]
        bright = np.percentile(luminance, 92)
        return color, np.asarray([*color, bright, (luminance < 68).mean()], np.float32)
    shorts = np.median(view[23:31, 6:14].reshape(-1, 3), axis=0)
    thigh = (view[25:43, 4:16, 0] < 73).mean()
    appearance = np.asarray([*shorts, np.percentile(lab[:, 0], 76), thigh], np.float32)
    return color, appearance


def _sideline_staff(row, centres, size):
    """Do not start an extra track in long dark trousers near the baseline
    when the other shirts are bright. Never discard an established track.
    """
    if centres is None or row.kit is None or row.xy is None:
        return False
    x, y = row.xy
    width, height = size
    if min(x, width - x) > 3.5 and min(y, height - y) > 1.6:
        return False
    minimum = centres[:, 0].min()
    if minimum < 132 or math.dist(row.color[1:], (128, 128)) > 42:
        return False
    if row.box.source == "overhead":
        return (
            row.kit[3] < minimum and row.kit[4] > 0.078 and row.color[0] < minimum - 14
        )
    return (
        row.kit[3] < minimum + 38 and row.kit[4] > 0.198 and row.kit[0] < minimum - 10
    )


def _unit(value):
    return round(max(0.0, min(1.0, float(value))), 4)


def _conf(value):
    return round(max(0.0, min(1.0, float(value))), 3)


def ground(xy):
    return (
        (None, None) if xy is None else (round(float(xy[0]), 3), round(float(xy[1]), 3))
    )


@dataclass
class Seen:
    box: Box
    xy: tuple | None
    color: np.ndarray | None
    priority: float
    side: str = "?"
    team_strength: float = 0.0
    label: str = ""
    n: int = 1
    kit: np.ndarray | None = None

    def packet(self, w, h):
        x, y = ground(self.xy)
        sx, sy = self.box.foot
        out = {
            "id": self.label,
            "side": self.side,
            "x": x,
            "y": y,
            "u": _unit(sx / w),
            "v": _unit(sy / h),
            "w": _unit(self.box.width / w),
            "h": _unit(self.box.height / h),
            "q": _conf(self.box.score),
            "teamQ": _conf(self.team_strength),
        }
        if self.box.action:
            out["action"] = self.box.action
        return out


class Uniforms:
    def __init__(self, cfg):
        self.manual = bool(cfg.colors)
        self.centres = (
            np.array([_lab(list(bytes.fromhex(c[1:]))[::-1]) for c in cfg.colors])
            if cfg.colors
            else None
        )

    @staticmethod
    def _learn(colors):
        if len(colors) < 6:
            return None
        # Initially use a capped loss. One dissimilar official often forms
        # the farthest pair with a genuine player but never forms a team.
        v = np.asarray(colors)
        shade = (0.62, 1.0, 1.0)
        dist = np.linalg.norm((v - v[:, None]) * shade, axis=2)
        candidates = np.nonzero(np.triu(dist > 24, 1))
        a, b = candidates
        if not a.size:
            return None
        da, db = dist[a], dist[b]
        viable = ((da + 7 < db).sum(1) >= 2) & ((db + 7 < da).sum(1) >= 2)
        if not viable.any():
            return None
        loss = np.minimum(np.minimum(da, db), 35).sum(1)
        lowest = int(np.argmin(np.where(viable, loss, np.inf)))
        c = v[[a[lowest], b[lowest]]].copy()
        for _ in range(4):
            d = np.linalg.norm((v[:, None] - c) * shade, axis=2)
            ok = d.min(1) < 38
            groups = d.argmin(1)
            members = [v[(groups == i) & ok] for i in (0, 1)]
            if any(len(m) < 2 for m in members):
                return None
            c = np.asarray([np.median(m, axis=0) for m in members])
        if ok.sum() < len(v) * 0.67:
            return None
        spread = np.median(np.linalg.norm((v - c[groups]) * shade, axis=1))
        if np.linalg.norm((c[0] - c[1]) * shade) > max(27, 2.6 * spread):
            return c[np.argsort(c[:, 0])]
        return None

    def assign(self, rows):
        if self.centres is None:
            self.centres = self._learn(
                [
                    o.color
                    for o in sorted(rows, key=lambda o: -o.priority)[:14]
                    if o.color is not None
                ]
            )

        if self.centres is None:
            return
        a, b = self.centres
        # Indoor shadows affect lightness far more than the hue difference
        # of two coloured kits. Retain lightness for black versus white.
        weights = (0.52, 1, 1) if np.linalg.norm((a - b)[1:]) > 31 else (1, 1, 1)
        scale = np.linalg.norm((a - b) * weights)
        if scale < 16:
            return
        for row in rows:
            if row.color is None:
                continue
            da, db = np.linalg.norm((self.centres - row.color) * weights, axis=1)
            strength = min(1.0, float(abs(da - db) / scale))
            # A dark numeral or another arm can hide a shirt. Only borrow
            # colour from shorts when it resembles a known kit and the two
            # teams are distinguishable by hue, including under shadow.
            if (
                strength < 0.7
                and weights[0] < 1
                and row.kit is not None
                and row.box.source != "overhead"
                and np.min(
                    np.linalg.norm((self.centres - row.kit[:3]) * weights, axis=1)
                )
                < 0.7 * scale
            ):
                mixed = 0.72 * row.color + 0.28 * row.kit[:3]
                da, db = np.linalg.norm((self.centres - mixed) * weights, axis=1)
                strength = min(1.0, float(abs(da - db) / scale))
            if strength < 0.26 or min(da, db) > max(scale * 0.65, 68):
                continue
            row.side = "A" if da < db else "B"
            row.team_strength = strength
        if not self.manual:
            for index, side in enumerate("AB"):
                take = [
                    p.color for p in rows if p.side == side and p.team_strength > 0.52
                ]
                if len(take) >= 2:
                    self.centres[index] = (
                        self.centres[index] * 0.97 + np.median(take, axis=0) * 0.03
                    )


@dataclass
class Track:
    label: str
    time: float
    pos: np.ndarray
    screen: np.ndarray
    height: float
    color: np.ndarray | None
    side: str
    strength: float
    velocity: np.ndarray
    hits: int = 1
    drift: np.ndarray | None = None
    kit: np.ndarray | None = None
    past: list | None = None

    def trend(self, t):
        """Fit earlier feet before a shared box can pull both IDs onto one torso."""
        if not self.past or t - self.time > 0.34:
            return None
        rows = [p for p in self.past if 0.07 < t - p[0] < 0.64]
        if len(rows) < 3 or rows[-1][0] - rows[0][0] < 0.16:
            return None
        times = [when - t for when, _ in rows]
        mean = sum(times) / len(rows)
        var = sum((x - mean) ** 2 for x in times)
        weights = [1 / len(rows) - mean * (x - mean) / var for x in times]
        return tuple(sum(v * p[j] for (_, p), v in zip(rows, weights)) for j in (0, 1))

    def cost(self, row, t, calibrated, panorama=False, trend=None):
        elapsed = t - self.time
        z = np.array(row.xy if calibrated else row.box.foot)
        predict = self.pos + self.velocity * min(0.38, elapsed)
        # The bounds depend on elapsed time and visible size, not the number of frames.
        limit = (
            (0.83 + 10.5 * elapsed)
            if calibrated
            else self.height * (0.47 + 5.8 * elapsed)
        )
        residual = np.linalg.norm(z - predict) / limit
        if panorama:
            # Near the edges of a panoramic view, a single homography
            # exaggerates floor movement. Cross-check in the static image.
            expected = (
                self.screen
                if self.drift is None
                else self.screen + self.drift * min(0.38, elapsed)
            )
            avg = (self.height + row.box.height) / 2
            relative = math.dist(expected, row.box.foot) / (
                avg * (0.33 + 5.6 * elapsed)
            )
            residual = (residual + relative) * 0.5
            if trend is not None:
                long_error = math.dist(trend, row.box.foot) / (
                    avg * (0.42 + 2 * elapsed)
                )
                residual = 0.53 * residual + 0.47 * min(long_error, 1.15)
        if residual > 1 or abs(math.log(row.box.height / self.height)) > 0.77:
            return 100.0
        hue = (
            0.0
            if self.color is None or row.color is None
            else min(1.0, np.linalg.norm(self.color - row.color) / 92.0)
        )
        size = abs(math.log(row.box.height / self.height))
        conflict = self.side != "?" and row.side != "?" and self.side != row.side
        kit = 0.0
        if (
            self.kit is not None
            and row.kit is not None
            and row.box.source != "overhead"
        ):
            delta = math.dist(self.kit[:3], row.kit[:3])
            kit = min(1.0, max(0.0, (delta - 24) / 113))
        return float(
            0.91 * residual
            + 0.24 * hue
            + 0.36 * kit
            + 0.28 * size
            + 0.12 * conflict
            + 0.05 * (1 - row.box.score)
        )

    def update(self, row, t):
        pos = np.array(row.xy if row.xy is not None else row.box.foot)
        speed = (pos - self.pos) / max(0.018, t - self.time)
        speed *= min(
            1.0,
            (10.5 if row.xy is not None else self.height * 6)
            / max(0.01, np.linalg.norm(speed)),
        )
        self.velocity = 0.54 * self.velocity + 0.46 * speed
        if self.kit is not None and row.box.source != "overhead":
            self.past = [p for p in (self.past or []) if t - p[0] < 0.64]
            self.past.append((self.time, self.screen))
        self.pos = pos
        screen = np.array(row.box.foot)
        delta = (screen - self.screen) / max(0.018, t - self.time)
        delta *= min(1.0, self.height * 6 / max(0.01, math.hypot(*delta)))
        self.drift = (
            0.46 * delta if self.drift is None else 0.54 * self.drift + 0.46 * delta
        )
        self.screen = screen
        self.height = self.height * 0.4 + row.box.height * 0.6
        if row.color is not None:
            self.color = (
                row.color
                if self.color is None
                else self.color * 0.75 + row.color * 0.25
            )
        if row.kit is not None:
            self.kit = row.kit if self.kit is None else 0.86 * self.kit + 0.14 * row.kit
        self.hits += 1
        if row.side != "?":
            if (
                self.side == "?"
                or self.strength < 0.28
                or self.side != row.side
                and self.strength + 0.34 < row.team_strength
            ):
                self.side = row.side
                self.strength = row.team_strength
            elif self.side == row.side:
                self.strength = 0.68 * self.strength + 0.32 * row.team_strength
            else:
                self.strength *= 0.8
        self.time = t


def _duplicate(a, b):
    if a.side != "?" and b.side != "?" and a.side != b.side:
        return False
    x, y = a.box.foot
    u, v = b.box.foot
    small = min(a.box.height, b.box.height)
    if abs(y - v) > 0.12 * small or abs(x - u) > 0.23 * small:
        return False
    a0, a1, a2, a3 = a.box.bounds
    b0, b1, b2, b3 = b.box.bounds
    area = max(0, min(a2, b2) - max(a0, b0)) * max(0, min(a3, b3) - max(a1, b1))
    return area >= 0.68 * min(a.box.height * a.box.width, b.box.height * b.box.width)


def _distinct(rows):
    # An extra, taller detection can cover the same dribbler and the
    # stanchion behind him. Filter before the assignment so a lower-quality
    # duplicate cannot claim the identity then fall outside the on-court ten.
    kept = []
    for row in sorted(rows, key=lambda q: -q.priority):
        if not any(_duplicate(row, old) for old in kept):
            kept.append(row)
    return kept


def _partial_torso(smaller, larger):
    if smaller.box.score >= 0.78 or smaller.box.score >= larger.box.score - 0.09:
        return False
    a, b, c, d = smaller.box.bounds
    l, top, r, bot = larger.box.bounds
    covered = max(0, min(c, r) - max(a, l)) * max(0, min(d, bot) - max(b, top))
    return covered > 0.46 * (c - a) * (d - b)


def _seated(box):
    if box.joints is None or len(box.joints) < 10:
        return False
    hips, knees = box.joints[6:8], box.joints[8:10]
    supported = (hips[:, 2] > 0.18) & (knees[:, 2] > 0.18)
    return bool(
        supported.any()
        and np.abs(knees[supported, 1] - hips[supported, 1]).mean() < 0.09 * box.height
    )


class People:
    """A session owns all identities. A lost camera never recycles an earlier label."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.tracks = []
        self.count = 0
        self.scene = None
        self.uniforms = Uniforms(cfg)
        self.tennis = cfg.sport == "tennis"

    def _bench_entry(self, row, plane, old, t):
        # A new seated spectator or an official behind a crowded sideline
        # should not steal an absent player's ID. An established player
        # can crouch near the line or return to make an inbound pass.
        if (
            self.tennis
            or plane is None
            or row.xy is None
            or row.box.source == "overhead"
        ):
            return False
        y = row.xy[1]
        margin = min(y, self.cfg.size[1] - y)
        if margin > 1.85:
            return False
        if old is not None:
            return t - old.time > 0.34 and row.priority < 0.17
        b = row.box
        short = b.height < 1.5 * plane.scale(row.xy) and b.width > 0.59 * b.height
        if short and b.score < 0.82:
            return True
        return (
            margin < 1.6
            and b.score < 0.8
            and sum(t - p.time < 0.32 and p.hits >= 4 for p in self.tracks) >= 9
        )

    def _sideline(self, xy):
        """Do not initiate a second doubles player at an official's station."""
        if xy is None or not self.tennis or self.cfg.match != "doubles":
            return False
        w, h = self.cfg.size
        x, y = xy
        return (
            x < -4.15
            or x > w + 4.15
            or (4.65 < x < w - 4.65 and (y < -0.95 or y > h + 0.95))
        )

    def _expires(self, old, plane, pan):
        if pan and old.hits >= 4:
            return 4.9 if old.hits >= 12 else 3.25
        if (
            self.tennis
            or self.cfg.camera != "fixed"
            or not plane
            or old.side == "?"
            or old.hits < 12
        ):
            return 1.08
        x, y = old.pos
        w, h = self.cfg.size
        return 4.65 if min(x, y, w - x, h - y) < 1.45 else 1.08

    def _link(self, old, row, t, plane, panorama, trend=None):
        if not self.tennis and t - old.time > 1.08:
            # An inbounder can leave a fixed full-court view for several
            # seconds. Require the same edge, same kit and a nearby return.
            w, h = self.cfg.size
            x, y = row.xy
            a, b = old.pos
            if min(max(x, a), max(y, b), w - min(x, a), h - min(y, b)) > 2.1:
                return 100.0
            d = math.dist(old.pos, row.xy)
            if d > 4.6 or old.side != row.side or row.team_strength < 0.44:
                return 100.0
            if (
                old.color is None
                or row.color is None
                or math.dist(old.color, row.color) > 53
            ):
                return 100.0
            if (
                old.kit is not None
                and row.kit is not None
                and math.dist(old.kit, row.kit) > 87
            ):
                return 100.0
            return 0.39 + 0.064 * d
        if not self.tennis or not plane or self.cfg.camera != "pan":
            return old.cost(row, t, plane is not None, panorama, trend)
        dt = t - old.time
        if dt > 0.26 and self._sideline(row.xy):
            return 100.0
        if dt > 1.08 and (old.side == "?" or old.side != row.side):
            return 100.0
        # A few pixels of foot jitter along the viewing axis can correspond
        # to a large floor displacement. Reproject the last floor point into
        # this picture before matching, so camera rotation is not player speed.
        guess = old.pos + old.velocity * min(0.15, dt) * math.exp(-dt / 0.4)
        distance = math.dist(guess, row.xy)
        size = abs(math.log(row.box.height / old.height))
        if size > 0.81 or distance > min(10, 1.95 + 10.5 * dt):
            return 100.0
        error = distance / min(11, 1.08 + 10.5 * dt)
        uv = plane.pixel(guess)
        if uv is not None and dt < 0.55:
            pixels = math.dist(uv, row.box.foot)
            error = 0.45 * error + 0.55 * pixels / (
                (old.height + row.box.height) * 0.5 * (0.35 + dt * 6.0)
            )
        color = (
            0
            if old.color is None or row.color is None
            else min(1, math.dist(old.color, row.color) / 88)
        )
        return 0.89 * error + 0.21 * color + 0.16 * size + 0.06 * (1 - row.box.score)

    def _samples(self, image, shot, boxes):
        plane = shot.plane
        w, h = self.cfg.size
        rows = []
        for b in boxes:
            aerial = b.source == "overhead"
            if (
                b.kind != "person"
                or b.score < 0.25
                or b.height < (5 if aerial else max(11, image.shape[0] * 0.032))
            ):
                continue
            xy = plane.field(b.center if aerial else b.foot) if plane else None
            penalty = 0.0
            if plane:
                if not plane.playable(xy):
                    continue
                x, y = xy
                scale = plane.scale(xy)
                ratio = b.height / max(scale, 1)
                if aerial:
                    if min(x, y, w - x, h - y) < 0 or not 0.28 < ratio < 2.35:
                        continue
                    penalty += 0.11 * abs(ratio - 0.885)
                elif not 0.66 < ratio < 3.25:
                    continue
                else:
                    penalty += 0.13 * min(2, abs(ratio - 1.72))
                if self.tennis:
                    # Net posts and courtside seating are in the same pose crop.
                    # Never infer a seated official from bent knees *inside* play.
                    outside = max(0, -y, y - h)
                    if (outside > 0.3 and abs(x - w * 0.5) < 0.85) or (
                        outside > 0.50 and _seated(b)
                    ):
                        continue
                    penalty += 0.13 * outside + 0.106 * max(0, -x - 4, x - w - 4)
                    penalty += 0.24 * max(0, -x - 5.8, x - w - 5.8)
                elif not aerial:
                    if min(x, y, w - x, h - y) < -0.27:
                        continue
                    penalty += 0.49 * max(0, 1.3 - min(x, y, w - x, h - y))
                    if min(x, y, w - x, h - y) < 0 and b.score < 0.52:
                        continue
            if self.tennis:
                color, kit = shirt(image, b), None
            else:
                color, kit = _kit(image, b)
            row = Seen(b, xy, color, float(b.score - penalty), kit=kit)
            if self.tennis and xy is not None and abs(xy[0] - w * 0.5) > 0.06:
                row.side = "A" if xy[0] < w * 0.5 else "B"
                row.team_strength = min(1.0, abs(xy[0] - w * 0.5) * 2)
            rows.append(row)
        if not self.tennis:
            self.uniforms.assign(rows)
        return rows

    def update(self, image, t, shot, boxes):
        if shot.scene != self.scene:
            self.tracks = []
            self.scene = shot.scene
        pan = self.tennis and self.cfg.camera == "pan" and shot.plane is not None
        self.tracks = [
            p for p in self.tracks if t - p.time <= self._expires(p, shot.plane, pan)
        ]
        if shot.status not in ("play", "unmapped"):
            return []
        samples = _distinct(self._samples(image, shot, boxes))
        if pan:
            samples = [
                p for p in samples if not any(_partial_torso(p, q) for q in samples)
            ]
        if not samples:
            return []
        calibrated = shot.plane is not None
        if not calibrated and shot.step is not None:
            for old in self.tracks:
                pos = _point(shot.step, old.pos)
                if pos is not None:
                    old.pos = np.array(pos)
        pairs = {}
        if self.tracks:
            panorama = (
                not self.tennis
                and calibrated
                and self.cfg.camera == "fixed"
                and samples[0].box.source != "overhead"
            )
            trends = [p.trend(t) if panorama else None for p in self.tracks]
            costs = np.array(
                [
                    [self._link(p, q, t, shot.plane, panorama, trend) for q in samples]
                    for p, trend in zip(self.tracks, trends)
                ]
            )
            # Accept an unmatched track as an alternative to a forced assignment.
            age = np.array([min(1, (t - p.time) / 0.38) for p in self.tracks])
            costs = costs + age[:, None] * 0.2
            if not self.tennis:
                # A colour mismatch should not split a lone moving track.
                # But where two kits approach, favour a compatible track
                # through a short occlusion over the nearest wrong torso.
                for b, row in enumerate(samples):
                    if row.side == "?" or row.team_strength < 0.42:
                        continue
                    if not any(
                        old.side == row.side
                        and old.strength > 0.36
                        and costs[a, b] < 0.71
                        for a, old in enumerate(self.tracks)
                    ):
                        continue
                    for a, old in enumerate(self.tracks):
                        if old.side not in ("?", row.side):
                            costs[a, b] += 0.43 * min(
                                1, old.strength * 1.5, row.team_strength * 1.6
                            )
            if self.tennis:
                for a, old in enumerate(self.tracks):
                    for b, p in enumerate(samples):
                        if old.side != "?" and p.side != "?" and old.side != p.side:
                            costs[a, b] = 100.0
            padded = np.hstack(
                [costs, np.full((len(self.tracks), len(self.tracks)), 0.99)]
            )
            i, j = linear_sum_assignment(padded)
            for a, b in zip(i, j, strict=True):
                if b < len(samples) and costs[a, b] < 0.99:
                    pairs[b] = self.tracks[a]
                    samples[b].priority += (
                        0.23 * min(1, self.tracks[a].hits / 3) * (1 - costs[a, b] / 1.4)
                    )
        people = []
        sides = {"A": 0, "B": 0}
        limit = (2 if self.cfg.match == "doubles" else 1) if self.tennis else 5
        for index in sorted(range(len(samples)), key=lambda i: -samples[i].priority):
            if len(people) >= 2 * limit:
                break
            old = pairs.get(index)
            sample = samples[index]
            side = old.side if old is not None and old.side != "?" else sample.side
            if self.tennis and side != "?" and sides[side] >= limit:
                continue
            if self._bench_entry(sample, shot.plane, old, t):
                continue
            # A doubles partner may retreat past the baseline, but someone
            # first seen against the back fence is usually a line official.
            if old is None and (
                self._sideline(sample.xy) or (pan and sample.box.score < 0.44)
            ):
                continue
            if (
                not self.tennis
                and old is None
                and _sideline_staff(sample, self.uniforms.centres, self.cfg.size)
            ):
                continue
            if sample.priority < (0.21 if self.tennis else 0.38) and old is None:
                continue
            if old is None:
                self.count += 1
                old = Track(
                    f"P{self.count:02d}",
                    t,
                    np.array(sample.xy if calibrated else sample.box.foot),
                    np.array(sample.box.foot),
                    sample.box.height,
                    sample.color,
                    sample.side,
                    sample.team_strength,
                    np.zeros(2),
                    kit=sample.kit,
                )
                self.tracks.append(old)
            else:
                old.update(sample, t)
            sample.label = old.label
            sample.side = old.side
            sample.team_strength = old.strength
            sample.n = old.hits
            if old.side != "?":
                sides[old.side] += 1
            people.append(sample)
        if not self.tennis:
            for side in ("A", "B"):
                same = sorted(
                    (p for p in people if p.side == side),
                    key=lambda p: (
                        p.team_strength + 0.14 * min(1.0, p.n / 6) + 0.18 * p.priority
                    ),
                    reverse=True,
                )
                for extra in same[limit:]:
                    extra.side = "?"
                    extra.team_strength = 0.0
        return people


def _contact_distance(person, center):
    box = person.box
    x, y = center
    u, v = box.foot
    h = box.height
    score = 0.0
    source = ""
    if box.joints is not None and len(box.joints) >= 6:
        for xx, yy, q in box.joints[4:6]:
            if q > 0.28:
                distance = math.hypot(x - float(xx), y - float(yy)) / h
                if distance < 0.19:
                    score = max(score, 0.97 - distance * 1.36)
                    source = "wrist"
    dx, dy = abs(x - u) / h, (v - y) / h
    if not source and 0.13 < dy < 1.06 and dx < 0.49:
        action = box.action in ("handle", "layup", "shot")
        score = 0.75 - 0.67 * dx - 0.49 * abs(0.57 - dy) + (0.16 if action else 0)
        source = "action" if action else "torso"
    return score, source


def ball_contact(people, box, cfg):
    if box is None or not people:
        return None
    if cfg.sport == "basketball" and box.source == "hoop" and box.score < 0.195:
        # A faint peak in the follow-up crop is not a new possession.
        return None
    if cfg.sport == "basketball" and box.source == "overhead":
        # An overhead rectangle has no upright foot/wrist axis. A short,
        # unambiguous separation from the centre is proximity evidence only.
        # The event analyser requires repeated observations for possession.
        ranked = []
        for p in people:
            separation = math.dist(p.box.center, box.center) / max(
                1.0, math.sqrt(p.box.width * p.box.height)
            )
            ranked.append((separation, p.label))
        ranked.sort()
        distance, who = ranked[0]
        margin = ranked[1][0] - distance if len(ranked) > 1 else 1.0
        if distance > 0.88 or margin < 0.185:
            return None
        source = "proximity"
        best = 0.86 - distance * 0.48
    elif cfg.sport == "basketball":
        ranked = sorted(
            [(*_contact_distance(p, box.center), p.label) for p in people], reverse=True
        )
        best, source, who = ranked[0]
        margin = best - (ranked[1][0] if len(ranked) > 1 else 0.0)
        if best < 0.44 or margin < 0.105:
            return None
    else:
        # Candidate proximity only. A later reversal is needed to propose a stroke.
        ranked = []
        for p in people:
            a, b = p.box.foot
            x, y = box.center
            h = p.box.height
            dx, dy = abs(a - x) / h, (b - y) / h
            if dx > 0.98 or not -0.06 < dy < 1.45:
                continue
            value = 0.84 - 0.32 * dx - 0.28 * abs(dy - 0.52)
            ranked.append((value, p.label))
        ranked.sort(reverse=True)
        if not ranked or (len(ranked) > 1 and ranked[0][0] - ranked[1][0] < 0.075):
            return None
        best, who = ranked[0]
        source = "reach"
        margin = best - (ranked[1][0] if len(ranked) > 1 else 0.0)
    return {
        "id": who,
        "evidence": source,
        "q": _conf(best * 0.76 + min(1, box.score * 1.5) * 0.24),
        "margin": _conf(margin),
    }


class FlightSeed:
    """Require three real saliency peaks on a compatible path before relocking."""

    def __init__(self):
        self.history = []
        self.scene = None

    def check(self, t, shot, offers, scale):
        if self.scene != shot.scene or shot.status != "play":
            self.history = []
        self.scene = shot.scene
        if shot.status != "play" or not shot.plane:
            return set(), set()
        self.history = [s for s in self.history if t - s[0] <= 0.19]
        if shot.step is not None:
            for sample in self.history:
                sample[1] = [(_point(shot.step, pos), size) for pos, size in sample[1]]
                sample[1] = [(pos, size) for pos, size in sample[1] if pos is not None]
        candidates = [
            q
            for q in offers
            if q.kind == "ball" and q.score >= (0.226 if q.source == "motion" else 0.13)
        ]
        chain = set()
        stationary = set()
        for box in candidates:
            xy = box.center
            size = math.sqrt(box.height * box.width)
            matches = [
                when
                for when, points in self.history
                if any(math.dist(xy, z) < max(2.0, size * 0.37) for z, s in points)
            ]
            if len(matches) >= 2 and t - matches[0] > 0.076:
                stationary.add(id(box))
                continue
            for index, (when, points) in enumerate(self.history):
                if not index or not 0.009 <= t - when <= 0.095:
                    continue
                for mid, mid_size in points:
                    step = math.dist(xy, mid)
                    if (
                        not 0.4 < size / mid_size < 2.5
                        or step < max(3.0, 0.68 * size, 0.038 * scale)
                        or step > (t - when) * scale * 39
                    ):
                        continue
                    for start, first in self.history[:index]:
                        if not 0.009 <= when - start <= 0.095:
                            continue
                        ratio = (when - start) / (t - when)
                        guess = (
                            mid[0] + (mid[0] - xy[0]) * ratio,
                            mid[1] + (mid[1] - xy[1]) * ratio,
                        )
                        if any(
                            0.4 < mid_size / s0 < 2.5
                            and math.dist(guess, p)
                            <= max(size * 0.98, step * ratio * 0.38)
                            and math.dist(mid, p) >= max(3.0, 0.58 * s0, 0.03 * scale)
                            for p, s0 in first
                        ):
                            chain.add(id(box))
                            break
                    if id(box) in chain:
                        break
                if id(box) in chain:
                    break
        if candidates:
            self.history.append(
                [t, [(o.center, math.sqrt(o.width * o.height)) for o in candidates]]
            )
        return chain, stationary


class SpareBalls:
    """A spare on the sideline can be as round and orange as the live ball.

    Remember peaks that stayed in place while another strong detection was
    in motion. Permit a real pass back to that region if the track approaches.
    """

    def __init__(self):
        self.recent = []
        self.scene = None

    def advance(self, t, shot):
        if self.scene != shot.scene or shot.status not in ("play", "unmapped"):
            self.recent = []
        self.scene = shot.scene
        self.recent = [item for item in self.recent if 0 < t - item[0] <= 1.36]
        if shot.step is not None:
            for row in self.recent:
                row[1] = [
                    p for old in row[1] if (p := _point(shot.step, old)) is not None
                ]

    def observe(self, t, chosen, boxes):
        if chosen.source != "hoop" or chosen.score < 0.61:
            return
        other = [
            b.center
            for b in boxes
            if b.source == "hoop"
            and math.dist(chosen.center, b.center) > 6 * chosen.width
        ]
        if other:
            self.recent.append([t, other])

    def excludes(self, box, prev, speed, dt):
        if len(self.recent) < 3 or prev is not None and dt <= 0.17:
            return False
        xy = box.center
        width = max(4.0, math.sqrt(box.width * box.height))
        if prev is not None:
            goal = prev + speed * min(0.12, dt)
            if min(math.dist(prev, xy), math.dist(goal, xy)) < width * 2.9:
                return False
        times = [
            t
            for t, row in self.recent
            if any(math.dist(xy, p) < width * 0.83 for p in row)
        ]
        return len(times) >= 3 and times[-1] - times[0] > 0.10


_YOLO_RESTART = 0.42


class BallTracker:
    """Select only measured candidates. Track motion does not create observations."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.scene = None
        self.prev = None
        self.velocity = np.zeros(2)
        self.last = None
        self.diameter = None
        self.same = 0.0
        self.confirm = None
        self.tentative = False
        self.seed = FlightSeed()
        self.spares = SpareBalls()
        self.pan = (
            PanBall()
            if cfg.sport == "tennis" and cfg.camera == "pan" and cfg.anchors
            else None
        )

    def basket_window(self, t, shot, boxes):
        """Focus only a recent, confirmed track in the same scene."""
        if (
            self.prev is None
            or self.last is None
            or self.confirm is None
            or not self.diameter
            or self.scene != shot.scene
            or shot.status not in ("play", "unmapped")
            or t - self.confirm > 0.33
            or not 0 < t - self.last <= 0.29
        ):
            return None
        previous = self.prev
        if shot.step is not None:
            projected = _point(shot.step, previous)
            if projected is None:
                return None
            previous = np.array(projected)
        center = previous + self.velocity * min(0.18, t - self.last)
        if any(
            b.kind == "ball"
            and b.score >= 0.57
            and math.dist(b.center, center) < 4 * self.diameter
            for b in boxes
        ):
            return None
        return center, self.diameter

    def update(self, image, t, shot, boxes, people):
        h, w = image.shape[:2]
        tennis = self.cfg.sport == "tennis"
        if self.pan is not None:
            return self.pan.update(image, t, shot, boxes, people)
        if not tennis:
            self.spares.advance(t, shot)
        if (
            shot.scene != self.scene
            or shot.status not in ("play", "unmapped")
            or self.last is None
            or t - self.last > (0.26 if tennis else 0.34)
        ):
            self.prev = None
            self.velocity = np.zeros(2)
            self.diameter = None
            self.same = 0.0
            self.confirm = None
            self.tentative = False
        self.scene = shot.scene
        if self.prev is not None and shot.step is not None:
            projected = _point(shot.step, self.prev)
            if projected is not None:
                self.prev = np.array(projected)
        if shot.status not in ("play", "unmapped"):
            return None
        delta = t - self.last if self.last is not None else 0
        body = (
            np.median([o.box.height for o in people])
            if people
            else h * (0.14 if tennis else 0.18)
        )
        body = min(body, h * 0.65)
        coherent, stationary = (
            self.seed.check(t, shot, boxes, body) if tennis else (set(), set())
        )
        chosen = None
        high = -1.0
        for box in boxes:
            if box.kind != "ball" or box.width < 1 or box.height < 1:
                continue
            size = math.sqrt(box.width * box.height)
            if size > body * (0.18 if tennis else 0.42):
                continue
            pos = np.array(box.center)
            if not 0 < pos[0] < w or not 0 < pos[1] < h:
                continue
            patch = not tennis and box.source == "appearance"
            hoop = not tennis and box.source == "hoop"
            # A moderate patch can follow a measured dribble. Without that
            # context faces and jersey numbers are frequent false restarts.
            if self.prev is None and (
                hoop
                and box.score < 0.66
                or box.source == "yolox"
                and box.score < _YOLO_RESTART
            ):
                continue
            if hoop and self.spares.excludes(box, self.prev, self.velocity, delta):
                continue
            faint = (patch and box.score < 0.44) or (hoop and box.score < 0.51)
            if faint:
                # Weak orange patches may bridge a measured dribble, but
                # cannot start a track or indefinitely extend one another.
                if self.prev is None or self.confirm is None or t - self.confirm > 0.32:
                    continue
                estimate = self.prev + self.velocity * min(0.12, delta)
                if math.dist(pos, estimate) > body * (0.2 + 4.6 * min(0.19, delta)):
                    continue
            if (
                tennis
                and shot.plane
                and not shot.plane.airborne(box.center, size, box.source == "motion")
            ):
                continue
            dist = min(
                (
                    math.dist(person.box.center, pos) / person.box.height
                    for person in people
                ),
                default=2.0,
            )
            # High lobs are possible but a weak sideline patch cannot establish a
            # new track from outside the projected corridor without a reference.
            if (
                tennis
                and shot.plane
                and dist > 1.54
                and (self.prev is None or delta > 0.06 or box.source == "motion")
            ):
                xy = shot.plane.field(box.center)
                if (not xy or not -5.2 <= xy[1] <= 16.17 or not -11 < xy[0] < 42) and (
                    box.source == "motion" or box.score < 0.42
                ):
                    continue
                if box.source == "motion" and dist > 2.25:
                    length, width = self.cfg.size
                    # Motion on the back wall and along the sideline can be
                    # coherent for long periods. Only accept remote peaks over
                    # the playing corridor, with room for high, deep returns.
                    run = 0.9 if dist > 3.6 else 5.2
                    if not -run < xy[0] < length + run or not -1 < xy[1] < width + 1:
                        continue
                    if dist > 3.6 and pos[1] > h * 0.84:
                        continue
            if id(box) in stationary and dist > 0.58:
                continue
            if (
                tennis
                and box.score < 0.115
                and id(box) not in coherent
                and self.prev is None
            ):
                continue
            overlap = (
                next(
                    (
                        p.box
                        for p in people
                        if p.box.bounds[0] <= pos[0] <= p.box.bounds[2]
                        and p.box.bounds[1] <= pos[1] <= p.box.bounds[3]
                    ),
                    None,
                )
                if tennis
                else None
            )
            if overlap is not None:
                # Neon wrist and head bands can yield strong detections.
                # A compact, confident ball can also emerge from occlusion.
                compact = box.source == "tennis" and (
                    box.score >= 0.71
                    or box.score >= 0.46
                    and size < overlap.height * 0.069
                )
                if not compact:
                    if self.prev is None or delta > 0.095:
                        continue
                    predicted = self.prev + self.velocity * delta
                    if math.dist(pos, predicted) > max(
                        self.diameter * 2, body * (0.04 + 6.5 * delta)
                    ):
                        continue
            strength = min(1.0, box.score * 1.7)
            if hoop:
                strength = box.score * 1.2 + 0.12
            evidence = strength * 0.69 + 0.13 * max(0, 1 - dist * 0.8)
            recover = (
                not tennis
                and self.tentative
                and self.confirm is not None
                and t - self.confirm > 0.32
                and (
                    patch
                    and box.score >= 0.5
                    or box.source == "yolox"
                    and box.score >= _YOLO_RESTART
                )
            )
            if self.prev is not None and not recover:
                new = self.prev + self.velocity * min(0.12, delta)
                discrepancy = np.linalg.norm(pos - new)
                speed = (43.0 if tennis else 14.0) * body
                radius = (0.37 if tennis else 0.29) * body + delta * speed
                if np.linalg.norm(pos - self.prev) > radius:
                    if id(box) not in coherent or delta < 0.066:
                        continue
                    evidence -= 0.24
                if tennis:
                    span = max(6.0, self.diameter) + body * (0.04 + 11 * delta)
                    evidence += 0.64 * max(0.0, 1 - discrepancy / span) - 0.57 * min(
                        1.0, discrepancy / radius
                    )
                    if box.score < 0.145 and discrepancy > max(
                        self.diameter * 1.25, radius * 0.14
                    ):
                        continue
                    if (
                        not 0.30 < size / self.diameter < 3.45
                        and id(box) not in coherent
                    ):
                        continue
                    if (
                        evidence < 0.22
                        and id(box) not in coherent
                        and (dist > 1.5 or box.score < 0.3)
                        and not (
                            box.score >= 0.32
                            and box.source == "tennis"
                            and self.last is not None
                            and delta > 0.04
                        )
                    ):
                        continue
                else:
                    evidence += (0.26 if patch else 0.45) * max(
                        0.0, 1 - discrepancy / radius
                    )
                    if not 0.38 < size / self.diameter < 2.6:
                        continue
            elif box.score < 0.09 and (dist > 0.85 or tennis):
                continue
            if id(box) in coherent:
                evidence += 0.30
            elif tennis and dist > 2.5 and self.prev is None and box.score < 0.245:
                continue
            elif tennis and box.source == "motion":
                if self.prev is None and (
                    not people or dist > 1.02 or box.score < 0.21
                ):
                    continue
                if dist > 1.35 and (self.confirm is None or t - self.confirm > 0.45):
                    continue
                if self.prev is not None and dist > 1.15:
                    slack = (
                        max(2 * size, body * (0.05 + 6 * delta))
                        if np.linalg.norm(self.velocity) > body
                        else radius * 0.64
                    )
                    if discrepancy > slack:
                        continue
            if evidence > high:
                high = evidence
                chosen = box
        if chosen is None:
            return None
        if not tennis:
            self.spares.observe(t, chosen, boxes)
        xy = np.array(chosen.center)
        was_tentative = self.tentative
        self.tentative = not tennis and (
            chosen.source == "appearance"
            and chosen.score < 0.44
            or chosen.source == "hoop"
            and chosen.score < 0.51
        )
        if not self.tentative and (
            id(chosen) in coherent
            or chosen.source != "motion"
            or any(math.dist(p.box.center, xy) < 1.03 * p.box.height for p in people)
        ):
            self.confirm = t
        if (
            was_tentative
            and not self.tentative
            and self.prev is not None
            and math.dist(self.prev, xy) > body * (0.29 + 14 * delta)
        ):
            self.prev = None
            self.velocity = np.zeros(2)
            self.same = 0.0
        if (
            self.prev is not None
            and tennis
            and math.dist(self.prev, xy) > body * (0.37 + delta * 43)
        ):
            self.prev = None
            self.velocity = np.zeros(2)
            self.same = 0.0
        if self.prev is not None:
            vec = (xy - self.prev) / max(0.01, delta)
            self.velocity = 0.42 * self.velocity + 0.58 * vec
            self.same = (
                self.same + delta
                if math.dist(self.prev, xy) < max(1.8, self.diameter * 0.24)
                else 0.0
            )
        self.prev = xy
        self.last = t
        self.diameter = math.sqrt(chosen.width * chosen.height)
        if self.same > (0.62 if tennis else 1.1) and not ball_contact(
            people, chosen, self.cfg
        ):
            return None
        return chosen
