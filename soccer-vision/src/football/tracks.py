"""Short-lived identities and measured ball positions. No imputed locations in the log."""

from __future__ import annotations

from dataclasses import dataclass
from math import hypot

import cv2 as cv
import numpy as np
from scipy.optimize import linear_sum_assignment

from .pitch import project
from .posts import near_goal


def shirt(frame, box):
    x, y, u, v = box
    dx, dy = u - x, v - y
    crop = frame[round(y + dy * 0.19) : round(y + dy * 0.52), round(x + dx * 0.23) : round(x + dx * 0.77)]
    if crop.size < 12:
        return None
    pixels = crop.reshape(-1, 3).astype(float)
    # Reject grass between sleeves, then take a robust centre.
    b, g, r = pixels.T
    other = pixels[~((g > b + 12) & (g > r + 8))]
    if len(other) > 0.5 * len(pixels):
        pixels = other
    return np.median(pixels, axis=0)


def feature(bgr):
    values = np.asarray(bgr, dtype=np.float64)
    delta = values - values.mean(axis=-1, keepdims=True)
    return np.concatenate((delta, 0.45 * values.mean(axis=-1, keepdims=True)), axis=-1)


def as_hex(bgr):
    return "#" + bytes(np.clip(bgr, 0, 255).astype(np.uint8)[::-1]).hex()


def _two_tone(img, box, centre):
    """A large number, stripe or sleeve can dominate the centre of a shirt."""
    x, y, u, v = box
    dx, dy = u - x, v - y
    patch = img[
        max(0, round(y + dy * 0.18)) : round(y + dy * 0.48),
        max(0, round(x + dx * 0.22)) : round(x + dx * 0.78),
    ]
    if patch.size < 48:
        return False
    grey = patch.reshape(-1, 3).mean(axis=1)
    return np.ptp(np.percentile(grey, [10, 90])) >= 80 and np.mean(np.abs(grey - centre.mean()) < 25) >= 0.16


def doubtful_kits(players, img=None):
    """Flag colour conflicts without changing detector or tracking output.

    A non-team outfit (often a goalkeeper) may be assigned to whichever
    cluster is less distant. Check it against other shirts in this picture.
    """
    visible = [p for p in players if p.kind == "player" and p.side in ("H", "A") and p.color is not None]
    if len(visible) < 2:
        return []
    colors = np.asarray([p.color for p in visible], dtype=float)
    tones = feature(colors)
    home = np.asarray([p.side == "H" for p in visible])
    flags = []
    for group in (home, ~home):
        ids = np.flatnonzero(group)
        if len(ids) < 2:
            continue
        centre = np.median(colors[group], axis=0)
        shade = np.linalg.norm(colors[group] - centre, axis=1)
        base = feature(centre)
        tint = np.linalg.norm(tones[group] - base, axis=1)
        # Use both tint and brightness: a grey kit can be a poor match for black.
        conflict = (tint > 46) | ((shade > 75) & (tint > 24))
        opponent = np.zeros(len(ids), dtype=bool)
        if (~group).sum() >= 2:
            other = feature(np.median(colors[~group], axis=0))
            opponent = (tint > 24) & (np.linalg.norm(tones[group] - other, axis=1) + 12 < tint)
        for i in np.flatnonzero(conflict | opponent):
            pos = ids[i]
            player = visible[pos]
            if not opponent[i] and tint[i] <= 70:
                # In shade a saturated kit may still have the same hue.
                a, b = base[:3], tones[pos, :3]
                strength, measured = np.linalg.norm(a), np.linalg.norm(b)
                if (
                    min(strength, measured) > 30
                    and abs(strength - measured) < 40
                    and a @ b > 0.94 * strength * measured
                ):
                    continue
                if img is not None and _two_tone(img, player.box, centre):
                    continue
            flags.append(player.track)
    return sorted(flags)


class KitDisplay:
    """A stable pair of spectator swatches, separate from classification.

    Keep the first available pair. Refine it twice during warm-up using
    consecutive playing time rather than time spent on a break. The three
    timestamps let replays reproduce even colour changes near kick-off.
    """

    def __init__(self):
        self.history = []
        self.previous = None
        self.samples = []
        self.elapsed = 0.0
        self.window = 5.0

    def observe(self, t, colors):
        if not self.window or not colors or colors[0] == colors[1]:
            return
        if self.previous is None:
            self.history.append({"t": t, "colors": list(colors)})
        elif t <= self.previous:
            return
        elif t - self.previous <= 0.6:
            self.elapsed += t - self.previous
        self.previous = t
        self.samples.append([list(bytes.fromhex(c[1:])) for c in colors])
        if self.elapsed < self.window - 1e-6 and len(self.samples) < 320:
            return
        centre = np.rint(np.median(self.samples, axis=0)).astype(np.uint8)
        shown = [list(bytes.fromhex(c[1:])) for c in self.history[-1]["colors"]]
        if (np.any(np.linalg.norm(centre - shown, axis=1) >= 18)
                and not np.array_equal(centre[0], centre[1])):
            self.history.append({"t": t, "colors": ["#" + bytes(c).hex() for c in centre]})
        self.samples.clear()
        # The second window spans ten further seconds of play.
        self.window = 10.0 if self.window == 5 else 0
        self.elapsed = 0.0


class Kits:
    def __init__(self, colors=None):
        self.centers = np.array([list(bytes.fromhex(c[1:]))[::-1] for c in colors], float) if colors else None
        self.given = bool(colors)
        self.pool = []

    def observe(self, detections):
        colors = [p.color for p in detections if p.kind == "player" and p.color is not None and p.conf > 0.43]
        if self.centers is None and len(colors) >= 3:
            self.pool.extend(colors)
            self.pool = self.pool[-80:]
            if len(self.pool) >= 9:
                rgb = np.array(self.pool)
                x = feature(rgb)
                dist = np.linalg.norm(x[:, None] - x, axis=2)
                support = (dist < 46).sum(axis=1)
                i, j = np.unravel_index(
                    np.argmax(support[:, None] * support[None, :] * np.minimum(dist, 130)), dist.shape
                )
                if dist[i, j] >= 48 and min(support[i], support[j]) >= 2:
                    label = dist[i] < dist[j]
                    centers = [np.median(rgb[mask], axis=0) for mask in (label, ~label)]
                    if np.linalg.norm(feature(centers)[0] - feature(centers)[1]) > 46:
                        self.centers = np.array(sorted(centers, key=lambda c: c.mean()))
        if self.centers is None:
            return
        base = feature(self.centers)
        for p in detections:
            if p.kind != "player" or p.color is None:
                continue
            tint = feature(p.color)
            if self.given and np.ptp(p.color) >= 67:
                # A vivid goalkeeper or referee kit cannot be assigned to a
                # white or black team on the strength of brightness alone.
                chroma = np.linalg.norm(base[:, :3], axis=1)
                cosine = (base[:, :3] @ tint[:3]) / np.maximum(chroma * np.linalg.norm(tint[:3]), 1)
                if not np.any((chroma >= 24) & (cosine > 0.42)):
                    continue
            d = np.linalg.norm(tint - base, axis=1)
            k = int(d.argmin())
            if d[k] < (157 if self.given else 104) and d[k] + 13 < d[1 - k]:
                p.side = "HA"[k]
                if not self.given and d[k] < 42:
                    self.centers[k] += 0.012 * (p.color - self.centers[k])

    def colors(self):
        return [as_hex(c) for c in self.centers] if self.centers is not None else None

    def goal_kit(self, detections, matrix):
        """Flag a single contrasting kit inside each box. Never infer its team."""
        if self.centers is None or matrix is None or not detections:
            return
        base = feature(self.centers)
        chroma = np.linalg.norm(base[:, :3], axis=1)
        groups = [[], []]
        ground = project(matrix, [p.foot for p in detections])
        for p, (x, y) in zip(detections, ground):
            if not (-1 <= x <= 106 and min(x, 105 - x) <= 17 and abs(y - 34) < 18):
                continue
            group = groups[int(x > 52.5)]
            if p.kind == "keeper":
                group.append(p)
                continue
            if p.kind != "player" or p.color is None or p.conf < 0.42:
                continue
            contrast = np.ptp(p.color)
            if contrast < max(75, 0.40 * np.max(p.color)) or np.max(p.color) < 136:
                continue
            tint = feature(p.color)
            cosine = (base[:, :3] @ tint[:3]) / np.maximum(chroma * np.linalg.norm(tint[:3]), 1)
            exceptional = contrast > 2 * max(55, np.ptp(self.centers, axis=1).max()) and np.max(p.color) > 182
            if (not exceptional and np.any((chroma > 22) & (cosine > 0.94))) or min(
                np.linalg.norm(base - tint, axis=1)
            ) < 43:
                continue
            group.append(p)
        for group in groups:
            if len(group) == 1:
                group[0].kind = "keeper"
                group[0].side = "?"


@dataclass
class Track:
    idx: int
    foot: np.ndarray
    velocity: np.ndarray
    height: float
    kind: str
    team: float
    last: float
    t: float
    keeper_at: float = -100.0

    def advance(self, affine, t):
        self.velocity = affine[:2, :2] @ self.velocity
        self.foot = project(affine, self.foot)[0] + self.velocity * (t - self.t)
        self.t = t


def same_body(a, b):
    """Do not replace a primary player, referee, or keeper with a second box."""
    x, y, u, v = a.box
    i, j, k, l = b.box
    intersection = max(0, min(u, k) - max(x, i)) * max(0, min(v, l) - max(y, j))
    smaller = min((u - x) * (v - y), (k - i) * (l - j))
    return intersection > 0.46 * smaller or hypot(*(a.foot - b.foot)) < 0.16 * min(a.h, b.h)


def join_fragments(detections, full):
    """One detector may split a colourful jersey and two legs into players.

    Only replace the pieces when a confident, independent, full-height
    detection covers them. Two overlapping full-height bodies stay separate.
    """
    for person in full:
        if person.kind != "player" or person.conf < 0.46 or person.h < 25:
            continue
        left, top, right, bottom = person.box
        if not 0.16 < (right - left) / person.h < 0.93:
            continue
        parts = []
        for p in detections:
            x, y, u, v = p.box
            dx = min(u, right) - max(x, left)
            dy = min(v, bottom) - max(y, top)
            if dx < 0.62 * (u - x) or dy < 0.73 * p.h:
                continue
            if p.kind != "player" or p.h >= 0.93 * person.h:
                parts.clear()
                break
            parts.append(p)
        if not parts or not any(abs(p.box[3] - bottom) < 0.17 * person.h for p in parts):
            continue
        if len(parts) == 1 and (person.conf < 0.78 or parts[0].h > 0.62 * person.h):
            continue
        if person.conf < 0.62 and max(p.h for p in parts) > 0.72 * person.h:
            continue
        if any(q is not person and q.conf > 0.45 and any(same_body(q, p) for p in parts) for q in full):
            continue
        # Use identity, not ndarray equality. Preserve the original ordering
        # of unaffected tracks for stable matching and replay.
        ids = {id(p) for p in parts}
        detections[:] = [p for p in detections if id(p) not in ids]
        detections.append(person)


class People:
    def __init__(self):
        self.tracks = []
        self.next = 1

    def reset(self):
        self.tracks = []

    def supplement(self, detections, others, motion, t, height):
        """Fill gaps near the goal. Weak observations need a continuous track."""
        # A small, contained box on the shins can be a second detection of
        # a full-height player. Keep separate players standing behind them.
        detections[:] = [
            p
            for p in detections
            if p.kind != "player"
            or p.conf >= 0.50
            or not any(
                q.conf >= 0.62
                and q.kind == "player"
                and p.h < 0.52 * q.h
                and abs(p.box[3] - q.box[3]) < 0.09 * q.h
                and p.box[0] >= q.box[0] - 1
                and p.box[2] <= q.box[2] + 1
                for q in detections
            )
        ]
        for p in others:
            if p.kind != "player" or not 0.037 * height <= p.h <= 0.29 * height:
                continue
            if any(same_body(p, known) for known in detections):
                continue
            if p.conf < 0.46:
                if p.conf < 0.27:
                    continue
                matched = False
                for r in self.tracks:
                    if r.kind != "player" or t - r.last > 0.26 or not 0.61 < p.h / r.height < 1.55:
                        continue
                    predicted = project(motion, r.foot + r.velocity * (t - r.t))[0]
                    if hypot(*(p.foot - predicted)) < 0.54 * p.h:
                        matched = True
                        break
                if not matched:
                    continue
            detections.append(p)

    def update(self, detections, affine, t, *, hold_keepers=False):
        live = [r for r in self.tracks if t - r.last < 0.75]
        self.tracks = live
        for r in live:
            r.advance(affine, t)
        assignments = {}
        if len(live) and detections:
            h = np.array([r.height for r in live])[:, None]
            v = np.array([p.h for p in detections])[None, :]
            avg = np.maximum((h + v) * 0.5, 12)
            dt = np.array([t - r.last for r in live])[:, None]
            xy = (
                np.array([p.foot for p in detections])[None, :, :]
                - np.array([r.foot for r in live])[:, None, :]
            )
            xy[:, :, 1] *= 1.4
            dist = np.linalg.norm(xy, axis=2) / (avg * (0.68 + 2.5 * dt))
            cost = dist + 0.72 * abs(np.log(v / h))
            for i, r in enumerate(live):
                for j, p in enumerate(detections):
                    if (r.team > 0 and p.side == "A") or (r.team < 0 and p.side == "H"):
                        cost[i, j] += 0.65
                    if p.kind != r.kind:
                        cost[i, j] += 0.32
            for i, j in zip(*linear_sum_assignment(np.minimum(cost, 1.2))):
                if cost[i, j] < 1.18:
                    assignments[j] = live[i]
        for j, p in enumerate(detections):
            vote = {"?": 0, "H": 1, "A": -1}[p.side]
            if j in assignments:
                r = assignments[j]
                gap = max(0.05, t - r.last)
                # A player's arm can hide the contrasting shirt for a few
                # samples. Only bridge a short, unbroken full-body track.
                if (
                    hold_keepers
                    and p.kind == "player"
                    and t - r.keeper_at <= 0.31
                    and gap <= 0.21
                    and 0.76 < p.h / r.height < 1.29
                    and hypot(*(p.foot - r.foot)) < 0.40 * p.h
                ):
                    p.kind, p.side, vote = "keeper", "?", 0
                elif p.kind == "keeper" and hold_keepers:
                    r.keeper_at = t
                    r.kind, r.team = "keeper", 0
                r.velocity = 0.78 * r.velocity + 0.4 * (p.foot - r.foot) / gap
                r.team = max(-4, min(4, r.team * 0.91 + vote))
                r.foot, r.height, r.last = p.foot, p.h, t
                if p.kind == "player" and abs(r.team) > 0.35:
                    p.side = "H" if r.team > 0 else "A"
                if p.kind == "player" and abs(r.team) > 1:
                    r.kind = "player"
            else:
                r = Track(self.next, p.foot, np.zeros(2), p.h, p.kind, vote, t, t)
                if hold_keepers and p.kind == "keeper":
                    r.keeper_at = t
                self.next += 1
                live.append(r)
            p.track = r.idx


def bright_points(camera, people):
    """Short-range support for a faint ball. Spots cannot start a track."""
    gray = camera.gray
    if camera.before is None:
        return []
    h, w = gray.shape
    # At 720p, a ball on the grass spans roughly 4-13 pixels.
    prev = cv.warpAffine(camera.before, camera.motion[:2], (w, h), borderMode=cv.BORDER_REPLICATE)
    small = cv.GaussianBlur(gray, (3, 3), 0)
    mask = (
        (small > 169) & (cv.subtract(small, prev) > 24) & (cv.subtract(small, cv.blur(gray, (17, 17))) > 28)
    )
    for p in people:
        x, y, a, b = p.box.astype(int)
        mask[y:b, x:a] = False
    contours, _ = cv.findContours(mask.astype(np.uint8), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    out = []
    for contour in contours:
        x, y, a, b = cv.boundingRect(contour)
        if not (h * 0.0028 <= min(a, b) and max(a, b) <= h * 0.022 and 0.5 <= a / b <= 1.85):
            continue
        if cv.contourArea(contour) < 0.28 * a * b or y < 0.12 * h:
            continue
        out.append((x + a * 0.5, y + b * 0.5, 0.12, "flow"))
    return out


def tiny_motion(camera, players, center, age):
    """Search a small moving window for a few bright pixels on distant turf."""
    if camera.before is None:
        return []
    h, w = camera.gray.shape
    x, y = center
    dx, dy = round(w * (0.042 + 0.2 * age)), round(h * (0.045 + 0.16 * age))
    x0, y0 = max(0, round(x) - dx), max(0, round(y) - dy)
    x1, y1 = min(w, round(x) + dx), min(h, round(y) + dy)
    if x1 - x0 < 7 or y1 - y0 < 7:
        return []
    g = camera.gray[y0:y1, x0:x1]
    transform = camera.motion[:2].copy()
    transform[:, 2] -= [x0, y0]
    prev = cv.warpAffine(camera.before, transform, (x1 - x0, y1 - y0), borderMode=cv.BORDER_REPLICATE)
    lift = cv.subtract(g, cv.blur(g, (13, 13)))
    spots = (g >= 143) & (lift > 28) & (cv.subtract(g, prev) > 20)
    for player in players:
        left, top, right, bottom = player.box.astype(int)
        # Uncertain spots on boots should not replace a missing ball.
        bottom += 1
        spots[max(0, top - y0) : max(0, bottom - y0), max(0, left - x0) : max(0, right - x0)] = False
    count, _, stats, centers = cv.connectedComponentsWithStats(spots.astype(np.uint8))
    result = []
    if count > 100:
        return result
    for (a, b, width, height, n), (u, v) in zip(stats[1:], centers[1:]):
        if (
            not 4 <= n <= 0.00046 * h * h
            or not 2 <= min(width, height)
            or max(width, height) > 0.026 * h
            or not 0.42 <= width / height <= 2.7
            or n < 0.44 * width * height
        ):
            continue
        if not 0.1 * h < y0 + v < 0.91 * h:
            continue
        peak = g[b : b + height, a : a + width].max()
        contrast = lift[b : b + height, a : a + width].max()
        if peak < 165 or contrast < 42:
            continue
        if getattr(camera, "image", None) is not None:
            ix, iy = round(x0 + u), round(y0 + v)
            radius = max(5, round(h * 0.015), max(width, height))
            left = max(0, ix - radius)
            patch = camera.image[iy - radius : iy + radius, left : ix + radius]
            if not patch.size:
                continue
            # Measure the background ring only. Including the bright centre
            # would disproportionately reject the clearest white balls.
            mask = np.ones(patch.shape[:2], bool)
            col = a + x0 - left
            row = b + y0 - iy + radius
            mask[row : row + height, col : col + width] = False
            if not mask.any():
                continue
            blue, green, red = patch[mask].astype(np.int16).T
            turf = ((green > blue + 6) & (green > red + 6)).mean()
            if turf < 0.71 or (blue + green + red).std() > 113:
                continue
        confidence = 0.14 + min(0.04, (float(contrast) - 42) * 0.0007)
        result.append((x0 + u + 0.5, y0 + v + 0.5, confidence, "flow"))
    return result


@dataclass
class Spare:
    xy: np.ndarray
    at: float
    rejected: int


class Ball:
    def __init__(self):
        self.xy = None
        self.anchor = None
        self.velocity = np.zeros(2)
        self.last = self.at = -100
        self.trusted = -100
        self.flow = 0
        self.spares = []

    def alternatives(self, choices, camera, t):
        """Track background candidates in camera-relative coordinates.

        A stationary set piece alone is never a reason to suppress the ball.
        Require a separate, repeatedly observed ball moving elsewhere.
        """
        self.spares = [s for s in self.spares if t - s.at < 0.76]
        for s in self.spares:
            s.xy = project(camera.motion, s.xy)[0]
        result = []
        radius = camera.gray.shape[1] * 0.012
        now = []
        for x, y, score, method in choices:
            if method != "expert" or score < 0.105:
                result.append((x, y, score, method))
                continue
            pos = np.array([x, y], dtype=float)
            nearest = min(self.spares, key=lambda s: hypot(*(s.xy - pos)), default=None)
            if nearest is None or hypot(*(nearest.xy - pos)) > radius:
                nearest = Spare(pos, t, 0)
                self.spares.append(nearest)
            else:
                nearest.xy = pos
                nearest.at = t
            if nearest.rejected >= 2:
                continue
            if not any(s is nearest for s in now):
                now.append(nearest)
            result.append((x, y, score, method))
        return result, now

    def high_position(self, xy, velocity, t):
        """Preserve the camera-relative direction and rejected spare balls."""
        self.xy = self.anchor = xy
        self.velocity = velocity
        self.last = t
        self.flow = 2

    def zoom(self, image, detector, choices, camera, t):
        """Try a second scale only near a recently observed low-resolution ball."""
        h, w = image.shape[:2]
        age = t - self.last
        if h > 540 or self.xy is None or not 0 < age <= 0.34 or t - self.trusted > 0.7:
            return []
        center = project(camera.motion, self.xy)[0]
        radius = w * (0.038 + 0.23 * age)
        spares = [
            project(camera.motion, candidate.xy)[0]
            for candidate in self.spares
            if candidate.rejected >= 2 and 0 <= t - candidate.at < 0.76
        ]

        def spare(x, y):
            return any(hypot(x - u, y - v) < w * 0.014 for u, v in spares)

        if any(
            score >= 0.13 and hypot(x - center[0], y - center[1]) < radius and not spare(x, y)
            for x, y, score, _ in choices
        ):
            return []
        # A nearby spare may be the strongest detection just as the moving
        # ball reaches a boot. Require two independently sized crops to agree
        # before accepting a weak contact, never promote a prediction.
        moving = (
            age < 0.19
            and t - self.trusted < 0.27
            and np.linalg.norm(self.velocity) > 0.04 * w
            and any(hypot(*(s - center)) < 0.19 * w for s in spares)
        )
        focus = center + (camera.motion[:2, :2] @ self.velocity) * (t - self.at) if moving else center

        def crop(size):
            size = min(w, size)
            x0 = max(0, min(w - size, round(focus[0]) - size // 2))
            y0 = max(0, min(h - size, round(focus[1]) - size // 2))
            return [
                (x + x0, y + y0, score, "zoom")
                for x, y, score, _ in detector(image[y0 : y0 + size, x0 : x0 + size])
                if 3 < min(x, y)
                and max(x, y) < size - 3
                and hypot(x + x0 - center[0], y + y0 - center[1]) < radius
                and not spare(x + x0, y + y0)
            ]

        found = crop(round(h * 0.625))
        strong = [row for row in found if row[2] >= 0.26]
        if strong or not moving:
            return strong
        weak = [row for row in found if row[2] >= 0.09 and hypot(*(row[:2] - focus)) < 0.021 * w]
        if not weak:
            return []
        for scale in (0.533, 0.467):
            second = crop(round(h * scale))
            for x, y, score, kind in weak:
                for u, v, conf, _ in second:
                    if conf >= 0.09 and max(conf, score) >= 0.13 and hypot(x - u, y - v) < 0.005 * h:
                        return [((x + u) / 2, (y + v) / 2, max(conf, score), kind)]
        return []

    def update(self, choices, players, camera, t, occluded):
        h, w = camera.gray.shape
        dt = max(0.04, t - self.at)
        age = t - self.last
        self.at = t
        active = self.xy is not None and age < 0.62
        alternatives = []
        if h <= 540:
            choices, alternatives = self.alternatives(choices, camera, t)
        if active:
            self.velocity = camera.motion[:2, :2] @ self.velocity
            self.anchor = project(camera.motion, self.anchor)[0]
            self.xy = project(camera.motion, self.xy)[0] + self.velocity * dt
            if (
                self.flow < 2
                and age <= 0.36
                and (h > 540 or t - self.trusted <= 1)
                and not any(
                    c[2] > (0.13 if h <= 540 else 0.28) and hypot(*(self.xy - c[:2])) < w * 0.1
                    for c in choices
                )
            ):
                support = (
                    tiny_motion(camera, players, self.xy, age) if h <= 540 else bright_points(camera, players)
                )
                choices = list(choices) + support
        best = None
        if h <= 540 and players:
            feet = [p.foot[1] for p in players]
            far_limit = max(0.57 * h, max(feet) + 0.055 * h, float(np.median(feet)) + 0.19 * h)
        else:
            far_limit = h
        for x, y, score, model in choices:
            if any(l <= x < r and top <= y < b for l, top, r, b in occluded):
                continue
            if not (0.03 * h < y < 0.982 * h):
                continue
            at_net = near_goal(getattr(camera, "posts", None), [x, y])
            corner = getattr(camera, "corner", None)
            at_net = at_net or (corner is not None and corner.near(x, y))
            if (
                y > far_limit
                and not at_net
                and len(players) >= 3
                and (not active or abs(self.anchor[1] - y) > 0.115 * h)
            ):
                continue
            if camera.matrix is not None:
                gx, gy = project(camera.matrix, [x, y])[0]
                if not at_net and not (-3 < gx < 108 and -11 < gy < 71):
                    continue
                # A spare ball next to the touchline is often detected more
                # confidently than the actual ball in flight near the box.
                if active and (gy < 1 or gy > 66.5) and score < 0.36 and abs(self.anchor[1] - y) > h * 0.20:
                    continue
            # Flags, shirt numbers and studs are common false positives.
            inside, on_ref, on_boot = False, False, False
            for p in players:
                l, top, r, b = p.box
                if l < x < r and top < y < b - 0.19 * p.h:
                    inside = True
                if p.h < 0.08 * h and l - 1 < x < r + 1 and b - 0.28 * p.h < y < b + 1:
                    on_boot = True
                if p.kind == "ref" and l - 0.45 * p.h < x < r + 0.45 * p.h and top < y < b + 0.10 * p.h:
                    on_ref = True
            if on_ref and score < 0.65:
                continue
            near = 0.0
            if active:
                error = hypot(*(self.xy - [x, y]))
                radius = w * (0.027 + 0.24 * age)
                if model == "flow" and h <= 540:
                    radius *= 1.55
                near = max(0.0, 1 - error / radius)
                if age <= 0.26 and hypot(*(self.anchor - [x, y])) > w * (0.05 + 0.86 * age):
                    continue
                if model == "flow" and (near < (0.52 if h <= 540 else 0.67) or age > 0.36):
                    continue
                if error > radius * 2 and score < 0.33 and age < 0.40:
                    continue
            support = any(
                hypot(x - a, y - b) < 0.016 * h and m != model and m != "flow" for a, b, _, m in choices
            )
            # The white boot of a distant player is often a stronger single-frame
            # response than the ball. Do not start a weak, unsupported track on it.
            if h <= 540 and on_boot and not (active or at_net or support) and score < 0.5:
                continue
            value = score + near * 0.23 + (0.125 if support else 0.0) - (0.14 if inside else 0.0)
            if at_net and active and model == "expert" and score >= 0.145:
                value += 0.06
            if value < (0.295 if model == "flow" else 0.19):
                continue
            if best is None or value > best[0]:
                best = (value, np.array([x, y]), score, model, near)
        if best is None:
            return None
        _, xy, prob, model, near = best
        if model != "flow" and (prob > 0.16 or near > 0.42):
            for item in alternatives:
                if hypot(*(item.xy - xy)) > w * 0.075:
                    item.rejected += 1
                else:
                    item.rejected = 0
        if active and near > 0:
            scale = 0.25 if model == "flow" else 0.60
            self.velocity = 0.88 * self.velocity + scale * (xy - self.xy) / max(age, 0.07)
        else:
            self.velocity = np.zeros(2)
        self.last, self.xy = t, xy
        self.anchor = xy
        if model != "flow" and (prob >= 0.38 or (active and age <= 0.36 and near > 0.42 and prob > 0.13)):
            self.trusted = t
        self.flow = self.flow + 1 if model == "flow" else 0
        return xy, float(prob), model


def control(players, pos, matrix, ball_plane=None):
    """A nearby foot is evidence of control only below a ball-height tolerance."""
    if pos is None:
        return None
    xy, _, method = pos
    if method in {"flow", "air"}:
        return None
    close = []
    for p in players:
        if p.side == "?" or p.kind != "player":
            continue
        dx, dy = (p.foot - xy) / max(12, p.h)
        if -0.34 < dy < 0.48:
            cost = hypot(dx, dy * 1.3)
            if cost < 0.74:
                if matrix is not None:
                    a = project(matrix, p.foot)[0]
                    b = project(ball_plane if ball_plane is not None else matrix, xy)[0]
                    if not np.linalg.norm(a - b) <= 3.0:
                        continue
                close.append((cost, p.track))
    close.sort()
    if not close or (len(close) > 1 and close[1][0] - close[0][0] < 0.13):
        return None
    return close[0][1]
