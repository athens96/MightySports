"""Find a visible court in a single frame, without a venue or a starting view.

Line intersections propose a projective transform. Lines which did not supply
those intersections must agree before the transform can be used for tracking.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import cv2 as cv
import numpy as np


@dataclass
class Fit:
    matrix: np.ndarray  # court metres to pixels in the supplied picture
    quality: float
    kind: str
    partial: bool = False


_MIN_RISE = 0.38


def _family(segments, weights, span, horizontal, cap, min_rise=_MIN_RISE):
    # Slope/intercept of y(x) or x(y). Join fragments split by players and
    # ignore parallel duplicates on the opposite edge of a painted stripe.
    x, y, u, v = (segments if horizontal else segments[:, [1, 0, 3, 2]]).T
    dx, dy = u - x, v - y
    keep = np.abs(dx) > np.abs(dy) * (2.65 if horizontal else min_rise)
    if not keep.any():
        return np.zeros((0, 5))
    x, y, u, v = x[keep], y[keep], u[keep], v[keep]
    slope = (v - y) / (u - x)
    value = y - slope * x
    length = weights[keep]
    midpoint = (x + u) * 0.5
    pos = (y + v) * 0.5
    used = np.zeros(len(x), bool)
    output = []
    for i in np.argsort(-length)[:95]:
        if used[i]:
            continue
        norm = np.hypot(1, slope[i])
        along = (np.abs(slope - slope[i]) < 0.045 * norm**2) & (
            np.abs(slope[i] * midpoint + value[i] - pos) < span * 0.005 * norm
        )
        used |= along
        votes = length[along].sum()
        if votes < span * 0.049:
            continue
        lower = min(x[along].min(), u[along].min())
        upper = max(x[along].max(), u[along].max())
        output.append((slope[i], value[i], lower, upper, votes))
    if not output:
        return np.zeros((0, 5))
    return np.array(sorted(output, key=lambda row: -row[-1])[:cap])


def _segments(img, sport):
    w = img.shape[1]
    gray = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
    # Include differences in hue on courts with similar paint and floor luma.
    if sport == "basketball":
        gray = cv.addWeighted(gray, 0.7, img[:, :, 1], 0.3, 0)
    lines = cv.createLineSegmentDetector(cv.LSD_REFINE_STD).detect(gray)[0]
    if lines is None:
        return None
    seg = lines[:, 0, :].astype(np.float64)
    length = np.linalg.norm(seg[:, :2] - seg[:, 2:], axis=1)
    good = length >= max(12, w * 0.028)
    if good.sum() < 4:
        return None
    seg, length = seg[good], length[good]
    # In basketball the far lane edge competes with many longer sidelines,
    # hoardings and overlays. Keep a bounded reserve for these short strokes.
    horizontal = _family(seg, length, w, True, 32 if sport == "basketball" else 22)
    vertical = _family(seg, length, w, False, 20)
    # In oblique views a baseline can be as shallow as a sideline. Keep
    # both interpretations without displacing the regular verticals.
    if sport == "basketball":
        rise, run = np.abs(seg[:, 1] - seg[:, 3]), np.abs(seg[:, 0] - seg[:, 2])
        oblique = rise <= _MIN_RISE * run
        extra = _family(seg[oblique], length[oblique], w, False, 6, min_rise=0.22)
        vertical = np.concatenate((vertical, extra))
    if min(len(horizontal), len(vertical)) < 2 and not (
        sport == "tennis" and len(horizontal) >= 4
    ):
        return None
    return horizontal, vertical


def _quads(lines, width, height, sport):
    """Return four corners in raster order, starting with the far left."""
    hs, vs = lines
    # The projected sideline and baseline must intersect each other, not
    # merely point in similar directions. Avoid nearly collinear pairs.
    hs = hs[np.argsort(hs[:, 0] * width * 0.5 + hs[:, 1])]
    vs = vs[np.argsort(vs[:, 0] * height * 0.55 + vs[:, 1])]
    m, b = hs[:, :2].T
    n, c = vs[:, :2].T
    den = 1 - m[:, None] * n
    xx = (c + b[:, None] * n) / np.maximum(0.05, den)
    yy = m[:, None] * xx + b[:, None]
    pad = width * 0.14
    ok = (
        (xx >= -pad)
        & (xx <= width + pad)
        & (yy >= 0.014 * height)
        & (yy <= height * 1.07)
        & (den > 0.4)
    )
    # A corner is often covered, so allow a small gap to the closest fragment.
    ok &= (
        (xx > hs[:, 2, None] - pad)
        & (xx < hs[:, 3, None] + pad)
        & (yy > vs[:, 2] - pad * 0.7)
        & (yy < vs[:, 3] + pad * 0.7)
    )
    top, bottom = np.triu_indices(len(hs), 1)
    left, right = np.triu_indices(len(vs), 1)
    rows, cols = np.nonzero(
        (ok[top] & ok[bottom])[:, left] & (ok[top] & ok[bottom])[:, right]
    )
    a, d, l, r = top[rows], bottom[rows], left[cols], right[cols]
    hidx = np.column_stack([a, a, d, d])
    vidx = np.column_stack([l, r, r, l])
    x, y = xx[hidx, vidx], yy[hidx, vidx]
    far = x[:, 1] - x[:, 0]
    near = x[:, 2] - x[:, 3]
    lh = y[:, 3] - y[:, 0]
    rh = y[:, 2] - y[:, 1]
    valid = (
        (far > 0.085 * width)
        & (near > 0.09 * width)
        & (near > far * (0.55 if sport == "shallow" else 0.91))
        & (near < far * 3.9)
    )
    valid &= (np.minimum(lh, rh) > 0.059 * height) & (
        np.maximum(lh, rh) < np.minimum(lh, rh) * 1.95
    )
    valid &= np.abs(m[a] - m[d]) < 0.36
    if sport != "shallow":
        valid &= n[r] - n[l] > -0.24
    if sport == "tennis":
        valid &= (
            (far > 0.19 * width)
            & (near > 0.31 * width)
            & (np.minimum(lh, rh) > 0.16 * height)
        )
        valid &= (
            (x[:, 0] < 0.64 * width)
            & (x[:, 1] > 0.36 * width)
            & (n[l] < 0.18)
            & (n[r] > -0.18)
        )
        valid &= (np.abs(m[a]) < 0.2) & (np.abs(m[d]) < 0.2)
        # Shallow side views can have white advertising and railings behind
        # the net. A near baseline must extend towards the player in front.
        valid &= (y[:, 2:].mean(axis=1) > 0.51 * height) & (
            y[:, :2].mean(axis=1) < 0.5 * height
        )
        valid &= (near > far * 1.14) | (np.minimum(lh, rh) > 0.54 * height)

    # Require actual coverage of all four proposed edges, not just extended
    # intersections of unrelated segments high in the crowd.
    def overlap(q, p, start, stop):
        return np.minimum(q, stop) - np.maximum(p, start)

    for f, i, j in [(a, 0, 1), (d, 3, 2)]:
        valid &= overlap(hs[f, 3], hs[f, 2], x[:, i], x[:, j]) > 0.16 * (
            x[:, j] - x[:, i]
        )
    for f, i, j in [(l, 0, 3), (r, 1, 2)]:
        valid &= overlap(vs[f, 3], vs[f, 2], y[:, i], y[:, j]) > 0.19 * (
            y[:, j] - y[:, i]
        )
    return np.stack([x[valid], y[valid]], axis=2)


def _matrices(q, transform):
    # Transform the unit square to each proposed quadrilateral at once.
    a, b, c, d = q.transpose(1, 0, 2)
    x, y = b - c, d - c
    delta = c - b - d + a
    det = x[:, 0] * y[:, 1] - x[:, 1] * y[:, 0]
    det[np.abs(det) < 0.001] = 1
    u = (delta[:, 0] * y[:, 1] - delta[:, 1] * y[:, 0]) / det
    v = (x[:, 0] * delta[:, 1] - x[:, 1] * delta[:, 0]) / det
    out = np.empty((len(q), 3, 3))
    out[:, :2, 0] = (1 + u[:, None]) * b - a
    out[:, :2, 1] = (1 + v[:, None]) * d - a
    out[:, :2, 2] = a
    out[:, 2, 0], out[:, 2, 1], out[:, 2, 2] = u, v, 1
    return out @ transform


def _project(m, points):
    source = np.asarray(points, dtype=float).reshape(-1, 2)
    xy = m[:, :2, :2] @ source.T + m[:, :2, 2:3]
    depth = m[:, 2:3, :2] @ source.T + m[:, 2:3, 2:3]
    return xy / np.maximum(0.015, depth)


def _evidence(img, tennis):
    # A distance field makes validation tolerant of anti-aliasing, JPEG
    # artefacts and slightly different thicknesses of painted markings.
    if tennis:
        brightness = cv.cvtColor(img, cv.COLOR_BGR2GRAY)
        white = cv.morphologyEx(brightness, cv.MORPH_TOPHAT, np.ones((7, 7), np.uint8))
        edges = (white > 15) & (brightness > 102)
    else:
        return _directions(img)
    distance = cv.distanceTransform((~edges).astype(np.uint8), cv.DIST_L2, 3)
    return np.clip(1 - (distance - 1.15) / 3.6, 0, 1)


def _directions(img):
    # Distinguish long court strokes from logos, spectators and wood grain.
    # A probe only scores edges tangent to the predicted line or arc.
    small = cv.GaussianBlur(img, (5, 5), 0.85)
    dx = cv.Sobel(small, cv.CV_32F, 1, 0, ksize=3)
    dy = cv.Sobel(small, cv.CV_32F, 0, 1, ksize=3)
    power = dx * dx + dy * dy
    channel = power.argmax(axis=2, keepdims=True)
    u, v = (np.take_along_axis(s, channel, axis=2)[:, :, 0] for s in (dx, dy))
    magnitude, direction = cv.cartToPolar(u, v)
    bins = 12
    orientation = np.rint(direction * (bins / np.pi)).astype(np.uint8) % bins
    confidence = np.clip((magnitude - 28) / 48, 0.0, 1.0)
    density = cv.blur(confidence, (17, 17))
    confidence *= np.clip(1.52 - density * 1.52, 0.06, 1)
    out = np.empty((bins, *magnitude.shape), np.uint8)
    mask = cv.getStructuringElement(cv.MORPH_ELLIPSE, (7, 7))
    for i in range(bins):
        delta = (orientation + bins - i) % bins
        weight = (delta == 0) + 0.84 * ((delta == 1) | (delta == bins - 1))
        out[i] = cv.dilate(np.uint8(weight * confidence * 255), mask)
    return out


def _supports(m, probes, field):
    # Bound temporary XY arrays even in dense stands or tiled graphics.
    if len(m) > 1024:
        return np.concatenate(
            [_supports(m[i : i + 1024], probes, field) for i in range(0, len(m), 1024)]
        )
    h, w = field.shape[-2:]
    xy = _project(m, probes)
    x, y = np.rint(xy).astype(np.int32).transpose(1, 0, 2)
    in_frame = (x >= 1) & (x < w - 1) & (y >= 1) & (y < h - 1)
    if field.ndim == 3:
        coords = xy.reshape(len(m), 2, len(probes), -1)
        dx, dy = np.gradient(coords, axis=-1).astype(np.float32).transpose(1, 0, 2, 3)
        angle = cv.phase(-dy.reshape(x.shape), dx.reshape(x.shape))
        ori = np.rint(angle * (len(field) / np.pi)).astype(np.uint8) % len(field)
        score = field[ori, y.clip(0, h - 1), x.clip(0, w - 1)] * in_frame / 255
    else:
        score = field[y.clip(0, h - 1), x.clip(0, w - 1)] * in_frame
    return score.reshape(len(m), len(probes), -1).mean(axis=2)


def _stripe(a, b):
    return np.linspace(a, b, 25)[1:-1]


@lru_cache
def _tennis_marks():
    return np.array(
        [
            _stripe((0, 0), (0, 10.97)),
            _stripe((23.77, 0), (23.77, 10.97)),
            *[_stripe((0, y), (23.77, y)) for y in (0, 10.97, 1.37, 9.6)],
            *[_stripe((x, 1.37), (x, 9.6)) for x in (5.485, 18.285)],
            _stripe((5.485, 5.485), (18.285, 5.485)),
        ]
    )


def _tennis(q, field):
    if not len(q):
        return None
    # World x runs from the near baseline to the far one. The singles
    # alleys give a second independent hypothesis for partly cropped shots.
    ms = np.concatenate(
        [
            _matrices(
                q, np.array([[0, 1 / span, -y / span], [-1 / 23.77, 0, 1], [0, 0, 1]])
            )
            for span, y in [(10.97, 0), (8.23, 1.37)]
        ]
    )
    support = _supports(ms, _tennis_marks(), field)
    score = support.mean(axis=1)
    valid = (support[:, :2].min(axis=1) > 0.36) & (support[:, 4:6].min(axis=1) > 0.52)
    valid &= (support[:, 6:8].min(axis=1) > 0.43) & (support[:, 8] > 0.35)
    score[~valid] = 0
    best = int(np.argmax(score))
    if score[best] < 0.79:
        return None
    return Fit(ms[best], float(score[best]), "tennis")


@lru_cache
def _backcourt_marks():
    # The near doubles line is often cropped out. The far alley, the continuation
    # of the sideline and the T at the service line must be independently visible.
    return np.array(
        [
            _stripe((0, 1.37), (0, 9.6)),
            _stripe((5.485, 1.37), (5.485, 9.6)),
            *[_stripe((0, y), (5.485, y)) for y in (1.37, 9.6, 0)],
            _stripe((5.485, 5.485), (8.6, 5.485)),
            _stripe((5.485, 1.37), (8.6, 1.37)),
            _stripe((0, 5.485), (5.485, 5.485)),  # the T must not cross the backcourt
        ]
    )


def _stripe_centres(points, field):
    # Locate the centres of the four painted stripes. With a wide-angle lens
    # extrapolating a straight line from the middle misses the actual corners.
    side = np.roll(points, -1, axis=0) - points
    normal = side[:, ::-1] * [-1, 1] / np.linalg.norm(side, axis=1)[:, None]
    t = np.linspace(0.02, 0.98, 71)
    offsets = np.arange(-11, 12)
    grid = (
        points[:, None, None]
        + side[:, None, None] * t[None, :, None, None]
        + normal[:, None, None] * offsets[None, None, :, None]
    )
    weight = cv.remap(
        field,
        grid.reshape(-1, len(offsets), 2).astype(np.float32),
        None,
        cv.INTER_LINEAR,
    ).reshape(grid.shape[:-1])
    # The far doubles alley may be just a few pixels from the singles line.
    weight[0, :, abs(offsets) > 5] = 0
    total = weight.sum(-1)
    centre = weight @ offsets / np.maximum(total, 1)
    good = (total > 1.6) & (total < 15)
    terms = np.stack([np.ones_like(t), t, t * t], axis=1)
    for _ in range(2):
        if good.sum(axis=1).min() < 25:
            return points
        coeff = np.array(
            [
                np.linalg.lstsq(terms[i], v[i], rcond=None)[0]
                for i, v in zip(good, centre)
            ]
        )
        good &= abs(centre - coeff @ terms.T) < 2.3
    if good.sum(axis=1).min() < 25:
        return points
    starts, ends = coeff[:, 0], coeff.sum(axis=1)
    n = np.stack([normal, np.roll(normal, 1, axis=0)], axis=1)
    if np.min(abs(np.linalg.det(n))) < 0.2:
        return points
    delta = np.linalg.solve(n, np.stack([starts, np.roll(ends, 1)], axis=1)[..., None])[
        ..., 0
    ]
    return points + delta if np.linalg.norm(delta, axis=1).max() < 25 else points


def _shallow_corners(lines, w, h):
    horizontal, vertical = lines
    horizontal = horizontal[horizontal[:, 4] >= 0.10 * w]
    # At low elevation both families are shallow. Separate them by their
    # opposite inclinations and express the transverse lines as x(y).
    for sign in (-1, 1):
        angle = horizontal[:, 0] * sign
        sides = horizontal[angle < -0.015]
        ends = horizontal[angle > 0.05].copy()
        if len(sides) < 2 or not len(ends):
            continue
        slope, intercept = ends[:, :2].T.copy()
        ends[:, 2:4] = np.sort(
            ends[:, 2:4] * slope[:, None] + intercept[:, None], axis=1
        )
        ends[:, 0], ends[:, 1] = 1 / slope, -intercept / slope
        # Looking straight down a broad baseline, only the service line
        # is shallow. Keep near-vertical baseline candidates as well.
        upright = vertical[
            (abs(vertical[:, 0]) < 0.4) & (vertical[:, 3] - vertical[:, 2] > 0.10 * h)
        ]
        q = _quads((sides, np.concatenate((ends, upright))), w, h, "shallow")
        if sign > 0:
            q = q[:, [1, 0, 3, 2]]
        service = q[:, 2] - q[:, 1]
        flat = abs(service[:, 1]) < _MIN_RISE * abs(service[:, 0])
        # When the upright is on the other side, it is the baseline.
        baseline = q[:, 3] - q[:, 0]
        swap = ~flat & (abs(baseline[:, 1]) < _MIN_RISE * abs(baseline[:, 0]))
        yield np.concatenate((q[flat], q[swap][:, [1, 0, 3, 2]]))


def _partial_backcourt(q, unit, field, image=None):
    shallow = image is not None
    h, w = field.shape
    x, y = q.transpose(2, 0, 1)
    visible = (x >= 0) & (x < w)
    # Keep three measured corners and only a short extrapolation along
    # both lines meeting at the remaining corner.
    good = (
        (visible.sum(axis=1) >= 3)
        & (x.min(axis=1) >= -0.10 * w)
        & (x.max(axis=1) <= 1.10 * w)
        & (y.min(axis=1) > 0.2 * h)
        & (y.max(axis=1) < h)
        & (y[:, 2:].mean(axis=1) > 0.5 * h)
        & (abs(x[:, 1] - x[:, 0]) > 0.18 * w)
        & (abs(x[:, 2] - x[:, 3]) > 0.15 * w)
    )
    if not shallow:
        good &= ~visible[:, 2] & visible[:, 3]
    q = q[good]
    if not len(q):
        return None
    ms = _matrices(q, unit)
    probes = np.array([*_backcourt_marks(), _stripe((0, 10.97), (5.485, 10.97))])
    if not shallow:
        # A cropped service corner can leave only a short, visible T stem.
        # Skip the junction itself so a thick service line cannot supply it.
        probes[5] = _stripe((5.62, 5.485), (6.70, 5.485))
    # Only score visible paint. Require the T stem, a clear backcourt,
    # and additional evidence from the doubles alley or continuation.
    x, y = np.rint(_project(ms, probes)).astype(np.int32).transpose(1, 0, 2)
    inside = (x >= 1) & (x < w - 1) & (y >= 1) & (y < h - 1)
    paint = field[y.clip(0, h - 1), x.clip(0, w - 1)] * inside
    shape = (len(ms), len(probes), -1)
    if shallow:
        # A wide baseline can exceed the white top-hat kernel. Check for
        # bright paint between darker flanks only on upright baselines.
        baseline = q[:, 3] - q[:, 0]
        upright = abs(baseline[:, 0]) < 0.4 * abs(baseline[:, 1])
        if upright.any():
            gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
            radius = max(6, round(w * 0.014))
            kernel = np.ones((1, 2 * radius + 1), np.uint8)
            contrast = cv.morphologyEx(gray, cv.MORPH_TOPHAT, kernel)
            wide = cv.dilate(
                np.uint8((contrast > 35) & (gray > 170)), np.ones((1, 5), np.uint8)
            )
            stripe = (upright, slice(0, len(probes[0])))
            paint[stripe] = np.maximum(
                paint[stripe],
                wide[y[stripe].clip(0, h - 1), x[stripe].clip(0, w - 1)]
                * inside[stripe],
            )
    fraction = inside.reshape(shape).mean(axis=2)
    raw = paint.reshape(shape).mean(axis=2)
    support = raw / np.maximum(fraction, 0.01)
    extra = np.maximum(raw[:, 6], raw[:, 8])
    valid = (
        (fraction[:, :5].min(axis=1) >= 0.5)
        & (fraction[:, 5] >= (0.5 if shallow else 0.27))
        & (support[:, 0] > 0.55)
        & (support[:, 1:6].min(axis=1) > 0.72)
        & (support[:, 7] < 0.3)
        & (extra > 0.45)
    )
    if shallow:
        # Demand both alleys and a continuation past the service corner
        # when a broad upright stripe supplies the baseline.
        valid &= ~upright | (
            (support[:, 4] > 0.78) & (support[:, 8] > 0.50) & (raw[:, 6] > 0.7)
        )
    else:
        valid &= (support[:, 0] > 0.85) & (support[:, 4] > 0.85) & (raw[:, 6] > 0.40)
    score = support[:, :6].mean(axis=1)
    score[~valid] = 0
    best = int(np.argmax(score))
    if score[best] < 0.87:
        return None
    # Shallow intersections amplify small changes in the stripe normals.
    points = q[best] if shallow else _stripe_centres(q[best], field)
    matrix = _matrices(points[None], unit)[0]
    right = points[0, 0] > points[1, 0]
    if right:
        matrix = matrix @ np.array([[-1, 0, 23.77], [0, 1, 0], [0, 0, 1]])
    return Fit(matrix, float(score[best]), "rightBack" if right else "leftBack", True)


def _tennis_side(lines, field, image):
    """Find one backcourt in a low sideline shot and determine which way the net lies."""
    h, w = field.shape
    q = _quads(lines, w, h, "side")
    far = q[:, 1, 0] - q[:, 0, 0]
    near = q[:, 2, 0] - q[:, 3, 0]
    height = (q[:, [3, 2], 1] - q[:, [0, 1], 1]).min(axis=1)
    q = q[
        (far > 0.135 * w)
        & (near > 1.25 * far)
        & (height > 0.125 * h)
        & (q[:, :2, 1].mean(axis=1) > 0.2 * h)
        & (q[:, 2:, 1].mean(axis=1) > 0.5 * h)
    ]
    unit = np.array([[1 / 5.485, 0, 0], [0, 1 / 8.23, -1.37 / 8.23], [0, 0, 1]])
    # Mirror the image correspondences so both ends use the same line tests.
    corners = np.concatenate((q, q[:, [1, 0, 3, 2]]))
    if len(q):
        fit = _complete_backcourt(corners, unit, field) or _partial_backcourt(
            corners, unit, field
        )
        if fit:
            return fit
    for group in _shallow_corners(lines, w, h):
        fit = _partial_backcourt(group, unit, field, image)
        if fit:
            return fit
    return None


def _complete_backcourt(corners, unit, field):
    support = _supports(_matrices(corners, unit), _backcourt_marks(), field)
    score = support[:, :7].mean(axis=1)
    score[(support[:, :7].min(axis=1) < 0.56) | (support[:, 7] > 0.32)] = 0
    best = int(np.argmax(score))
    if score[best] < 0.85:
        return None
    # Merge the two edges of a painted line, but never average distinct courts.
    close = (
        np.linalg.norm(corners - corners[best], axis=2).max(axis=1)
        < 0.03 * field.shape[1]
    )
    points = np.median(corners[close & (score >= score[best] - 0.045)], axis=0)
    points = _stripe_centres(points, field)
    matrix = _matrices(points[None], unit)[0]
    if best >= len(corners) // 2:
        matrix = matrix @ np.array([[-1, 0, 23.77], [0, 1, 0], [0, 0, 1]])
        return Fit(matrix, float(score[best]), "rightBack")
    return Fit(matrix, float(score[best]), "leftBack")


def _arc(x, radius, start, end):
    angle = np.linspace(start, end, 25)[1:-1]
    return np.stack([x + radius * np.cos(angle), 7.5 + radius * np.sin(angle)], axis=1)


@lru_cache
def _key_marks(width, radius):
    a, b = 7.5 - width * 0.5, 7.5 + width * 0.5
    return np.array(
        [
            _stripe((0, a), (5.8, a)),
            _stripe((0, b), (5.8, b)),
            _stripe((0, a), (0, b)),
            _stripe((5.8, a), (5.8, b)),
            _stripe((0, 0), (0, a)),
            _stripe((0, b), (0, 15)),
            _stripe((0, 0), (12, 0)),
            _stripe((0, 15), (12, 15)),
            _arc(5.8, 1.8, -1.55, 1.55),
            _arc(1.575, 1.25, -1.52, 1.52),
            *[_arc(1.575, radius, r, r + 0.87) for r in (-1.305, -0.435, 0.435)],
        ]
    )


@lru_cache
def _full_marks():
    key = _key_marks(4.9, 6.75)[[0, 1, 3]]
    return np.array(
        [
            _stripe((0, 0), (28, 0)),
            _stripe((0, 15), (28, 15)),
            _stripe((0, 0), (0, 15)),
            _stripe((28, 0), (28, 15)),
            _stripe((14, 0), (14, 15)),
            _arc(14, 1.8, 0, 2 * np.pi),
            *key,
            *([28, 0] + key * [-1, 1]),
        ]
    )


def _full(q, field):
    if not len(q):
        return None
    ms = _matrices(q, np.diag([1 / 28, 1 / 15, 1]))
    support = _supports(ms, _full_marks(), field)
    bounds = support[:, :4].mean(axis=1)
    key = support[:, 6:].reshape(-1, 2, 3).mean(axis=2)
    middle = support[:, 4:6].max(axis=1)
    valid = (bounds > 0.52) & (key.min(axis=1) > 0.48) & (middle > 0.38)
    score = 0.38 * bounds + 0.48 * key.mean(axis=1) + 0.14 * middle
    score[~valid] = 0
    best = int(np.argmax(score))
    if score[best] < 0.63:
        return None
    return Fit(ms[best], float(score[best]), "full")


_FLIP = np.array([[-1.0, 0, 28], [0, 1, 0], [0, 0, 1]])


def _baseline(lines, w, h, lane):
    # An upright broadcast camera sees the long court lines converge
    # towards one horizon. Intersect a baseline with two of those lines
    # and try plausible horizons, in case a player hides the free-throw line.
    hs, vs = lines
    # Shallow lines may belong to both families. Only use those in
    # four-edge proposals, never to infer a missing free-throw line.
    vs = vs[np.abs(vs[:, 0]) < 1 / _MIN_RISE]
    vs = vs[(np.abs(vs[:, 0]) > 0.52) & (vs[:, 4] > 0.117 * w) & (vs[:, 3] > 0.44 * h)][
        :3
    ]
    hs = hs[(np.abs(hs[:, 0]) < 0.255) & (hs[:, 4] > w * 0.125)][:13]
    hs = hs[np.argsort(hs[:, 0] * w * 0.5 + hs[:, 1])]
    a, b = np.triu_indices(len(hs), 1)
    z, pair = np.indices((len(vs), len(a)))
    z = z.ravel()
    i, j = a[pair.ravel()], b[pair.ravel()]
    m, b = hs[i, :2].T
    r, c = hs[j, :2].T
    n, k = vs[z, :2].T
    sign = -np.sign(n)
    y = (b + m * k) / (1 - m * n)
    y2 = (c + r * k) / (1 - r * n)
    x = y * n + k
    ok = (m * sign > 0.014) & (r * sign > 0.008) & (np.abs(m - r) < 0.065)
    ok &= (y > 0.14 * h) & (y < 0.68 * h) & (y2 - y > 0.078 * h) & (y2 < 1.05 * h)
    ok &= ((w * 0.5 - x) * sign > 0.036 * w) & ((w * 0.5 - x) * sign < 0.56 * w)
    ok &= (y2 > vs[z, 2] - 0.15 * h) & (y < vs[z, 3] + 0.12 * h)
    if not ok.any():
        return
    x, y, d, n, m, sign, r = (q[ok, None] for q in (x, y, y2 - y, n, m, sign, r))

    # Each axis points at its vanishing point at height v. For square
    # pixels and perpendicular axes, their relative scales are determined
    # by the horizontal offsets of the two vanishing points.
    v = np.array([-0.05, -0.26, -0.53, -0.86, -1.35, -2.1, -3.4, -6.0]) * h
    u = 1 / (v - y)
    t = m * u
    ratio2 = -(n + (x - w * 0.5) * u) / ((1 + (x - w * 0.5) * t) * m)
    delta = d / (1 - d * u)
    length = delta * np.sqrt(np.maximum(0, ratio2))
    along = np.stack((1 + x * t, v * t, t), axis=2) * ((sign * length)[:, :, None])
    across = np.stack((n + x * u, v * u, u), axis=2) * delta[:, :, None]
    origin = np.stack((x, y, np.ones_like(x)), axis=2)
    valid = np.abs(r - (m - d * t) / (1 - n * d * t)) < 0.032
    top = 7.5 - lane * 0.5
    for start, span in [(top, lane), (0, top), (0, 15 - top), (0, 15)]:
        good = valid & (length > w * 0.024 * span) & (length < w * 0.106 * span)
        if not good.any():
            continue
        yaxis = across[good] / span
        yield np.stack(
            (along[good] / span, yaxis, origin[np.nonzero(good)[0], 0] - start * yaxis),
            axis=2,
        )


def _paint(q, field, lines):
    h, w = field.shape[-2:]
    right = q[:, :, 0].mean(axis=1) > w * 0.5
    q = q.copy()
    q[right] = q[right][:, [1, 0, 3, 2]]
    dx = (q[:, 0, 0] - q[:, 3, 0]) * np.where(right, -1, 1)
    good = (dx > -0.04 * w) & (np.abs(q[:, 2, 0] - q[:, 1, 0]) < dx + 0.09 * w)
    q = q[good]
    best = None
    for lane, radii in [(4.9, [6.75, 7.24]), (3.66, [6.32])]:
        base = _matrices(
            q, np.array([[1 / 5.8, 0, 0], [0, 1 / lane, 0.5 - 7.5 / lane], [0, 0, 1]])
        )
        ms = np.concatenate([base, *_baseline(lines, w, h, lane)])
        if not len(ms):
            continue
        x, y = _project(ms, [(0, 0), (14, 0), (14, 15), (0, 15)]).transpose(1, 0, 2)
        near = np.abs(x[:, 2] - x[:, 3])
        far = np.abs(x[:, 1] - x[:, 0])
        height = y[:, 2:] - y[:, 1::-1]
        valid = (
            (far > 0.33 * w)
            & (far < 1.53 * w)
            & (near > 0.52 * w)
            & (near < 2.9 * w)
            & (near > far * 0.97)
            & (near < far * 3.0)
        )
        # A foreshortened baseline still needs a long horizontal span.
        # Reject extreme perspective that stretches a logo into a lane.
        shallow = height.min(axis=1) <= 0.32 * h
        baseline_run = np.abs(x[:, 0] - x[:, 3])
        oblique = baseline_run * _MIN_RISE >= height[:, 1]
        valid &= (height.min(axis=1) > 0.20 * h) & (height.max(axis=1) < 1.9 * h)
        valid &= ~shallow | (baseline_run > 0.36 * w)
        valid &= (y[:, :2].min(axis=1) > 0.06 * h) & (y[:, :2].max(axis=1) < 0.66 * h)
        valid &= (y[:, 2:].min(axis=1) > 0.56 * h) & (
            np.abs(y[:, 1] - y[:, 0]) < 0.27 * h
        )
        ms = ms[valid]
        if not len(ms):
            continue
        for radius in radii:
            support = _supports(ms, _key_marks(lane, radius), field)
            key = support[:, :4].mean(axis=1)
            outside = support[:, 4:8].max(axis=1)
            arc = support[:, 10:]
            three = arc.mean(axis=1)
            circle = support[:, 8:10].max(axis=1)
            score = (
                0.35 * key
                + 0.19 * outside
                + 0.19 * three
                + 0.12 * arc.max(axis=1)
                + 0.15 * circle
            )
            ok = (
                (key > 0.425)
                & (outside > 0.4)
                & (three > 0.23)
                & (arc.max(axis=1) > 0.4)
                & (circle > 0.32)
            )
            # Require extra evidence from independent curves in shallow views.
            ok &= ~(shallow | oblique)[valid] | (
                (key > 0.54)
                & (three > 0.35)
                & (circle > 0.48)
                & (
                    (support[:, 8:10].min(axis=1) > 0.32)
                    | (support[:, :4].min(axis=1) > 0.425)
                )
            )
            # Other sports' rectangles can mimic a narrow lane. Verify a
            # sideline and either the restricted area or two arc sections.
            if lane < 4:
                ok &= (support[:, 6:8].max(axis=1) > 0.3) & (
                    (support[:, 9] > 0.32) | ((arc > 0.32).sum(axis=1) >= 2)
                )
            score[~ok] = 0
            i = int(np.argmax(score))
            if score[i] < 0.535 or best and score[i] <= best.quality:
                continue
            mat = ms[i]
            right = x[valid, 1][i] < x[valid, 0][i]
            best = Fit(
                mat @ _FLIP if right else mat,
                float(score[i]),
                "right" if right else "left",
            )
    return best


@lru_cache
def _half_marks():
    return np.concatenate((_key_marks(4.9, 6.75), _full_marks()[4:6]))


def _half(q, field):
    """Use a visible halfway line when a logo or a player hides the free throw."""
    if not len(q):
        return None
    # Both ends must be tested. The centre circle identifies which end is
    # midcourt, while the paint and arcs independently identify the basket.
    corners = np.concatenate((q, q[:, [1, 0, 3, 2]]))
    ms = _matrices(corners, np.diag([1 / 14, 1 / 15, 1]))
    support = _supports(ms, _half_marks(), field)
    bounds = support[:, [4, 5, 6, 7, 13]]
    lane = support[:, :2]
    circle = support[:, 14]
    three = support[:, 10:13].mean(axis=1)
    valid = (
        (bounds.min(axis=1) > 0.25)
        & (bounds.mean(axis=1) > 0.55)
        & (lane.min(axis=1) > 0.50)
        & (circle > 0.50)
        & (support[:, 8:10].max(axis=1) > 0.45)
        & (three > 0.45)
    )
    score = support.mean(axis=1)
    score[~valid] = 0
    i = int(np.argmax(score))
    # Competing strong explanations at opposite ends cannot establish
    # which basket to show, even if one scores slightly higher.
    left, right = (score >= 0.63).reshape(2, -1).any(axis=1)
    if left == right:
        return None
    if right:
        return Fit(ms[i] @ _FLIP, float(score[i]), "right")
    return Fit(ms[i], float(score[i]), "left")


def _basketball(q, field, lines):
    h, w = field.shape[-2:]
    far = q[:, 1, 0] - q[:, 0, 0]
    near = q[:, 2, 0] - q[:, 3, 0]
    height = (q[:, 2:, 1] - q[:, 1::-1, 1]).mean(axis=1)
    full = (
        (near > 0.58 * w)
        & (far > 0.36 * w)
        & (height > 0.13 * h)
        & (near > height * 1.38)
    )
    full &= (q[:, 0, 0] < 0.44 * w) & (q[:, 1, 0] > 0.56 * w)
    fit = _full(q[full], field)
    if fit:
        return fit
    key = (
        (far < 0.63 * w)
        & (near < 0.71 * w)
        & (near > 0.13 * w)
        & (height > 0.081 * h)
        & (height < 0.48 * h)
    )
    key &= (far > height * 0.96) & (far < height * 4.55)
    fit = _paint(q[key], field, lines)
    if fit:
        return fit
    half = (
        (far > 0.30 * w)
        & (near > 0.48 * w)
        & (height > 0.25 * h)
        & (q[:, :2, 1].mean(axis=1) < 0.60 * h)
        & (q[:, 2:, 1].mean(axis=1) > 0.55 * h)
    )
    return _half(q[half], field)


def _lane_intersections(hs, w, h, sign):
    # In a low sideline view even the baseline and free throw line can
    # be in the horizontal family. Keep the original families intact.
    middle = hs[:, 0] * (hs[:, 2] + hs[:, 3]) / 2 + hs[:, 1]
    hs = hs[(middle > 0.18 * h) & (middle < 0.76 * h)]
    slope = hs[:, 0] * sign
    base = hs[(slope < -0.14) & (hs[:, 4] > w * 0.20)][:5]
    throw = hs[(slope < -0.18) & (hs[:, 4] > w * 0.065)][:10]
    side = hs[(slope > 0.005) & (slope < 0.18) & (hs[:, 4] > w * 0.20)][:8]
    lane = hs[(slope > -0.04) & (slope < 0.23) & (hs[:, 4] > w * 0.105)][:12]
    i, j, k, edge = np.indices((len(base), len(throw), len(side), len(lane))).reshape(
        4, -1
    )
    b, f, s, e = base[i], throw[j], side[k], lane[edge]

    def cross(a, b):
        x = (b[:, 1] - a[:, 1]) / (a[:, 0] - b[:, 0])
        return x, a[:, 0] * x + a[:, 1]

    x, y = cross(b, s)
    u, v = cross(b, e)
    r, t = cross(f, e)
    span = (r - u) * sign
    ok = (y > 0.21 * h) & (y < 0.60 * h) & (v - y > 0.085 * h) & (v - y < 0.28 * h)
    ok &= (span > 0.21 * w) & (span < 0.65 * w) & ((u - w / 2) * sign < -0.12 * w)
    ok &= (u > 0) & (u < w) & (r > 0) & (r < w) & (t < 0.85 * h)
    ok &= (x > 0) & (x < w) & (x > s[:, 2] - 0.11 * w) & (x < s[:, 3] + 0.11 * w)
    ok &= (u > b[:, 2] - 0.09 * w) & (u < b[:, 3] + 0.09 * w)
    ok &= (r > f[:, 2] - 0.06 * w) & (r < f[:, 3] + 0.06 * w)
    ok &= (np.minimum(u, r) < e[:, 3] - 0.06 * w) & (
        np.maximum(u, r) > e[:, 2] + 0.06 * w
    )
    return np.stack([x, y, u, v, r, t], axis=1)[ok].reshape(-1, 3, 2)


@lru_cache
def _lane_template(base, width, radius):
    marks = _key_marks(width, radius).copy()
    for i in range(2):
        marks[i] = _stripe((0, 7.5 + (i - 0.5) * base), (5.8, 7.5 + (i - 0.5) * width))
    corners = [[0, 0, 1], [0, 7.5 + base / 2, 1], [5.8, 7.5 + width / 2, 1]]
    return marks, np.linalg.inv(corners)


def _paint_contrast(image, matrix, edges):
    # Both long edges must separate the same paint from the floor.
    # Medians tolerate players crossing the sampled strips.
    offset = np.array([[[0, 0.45]], [[0, -0.45]]])
    probes = np.stack((edges + offset, edges - offset))
    x, y = np.rint(_project(matrix[None], probes)[0]).astype(int)
    h, w = image.shape[:2]
    if x.min() < 0 or x.max() >= w or y.min() < 0 or y.max() >= h:
        return False
    inside, outside = np.median(image[y, x].reshape(*probes.shape[:-1], 3), axis=2)
    delta = inside - outside
    # Remove neutral illumination changes, such as shadows.
    delta -= delta.mean(axis=1, keepdims=True)
    strength = np.linalg.norm(delta, axis=1)
    return strength.min() > 16 and delta[0] @ delta[1] > 0.8 * strength.prod()


def _low_lane(lines, field, image):
    hs, vs = lines
    vs = vs[(np.abs(vs[:, 0]) > 1.25) & (np.abs(vs[:, 0]) < 1 / _MIN_RISE)]
    n, b, lo, hi, s = vs.T
    x, y = n * lo + b, n * hi + b
    hs = np.vstack(
        (hs, np.column_stack((1 / n, -b / n, np.minimum(x, y), np.maximum(x, y), s)))
    )
    h, w = image.shape[:2]
    best = None
    for sign in (1, -1):
        points = _lane_intersections(hs, w, h, sign)
        if not len(points):
            continue
        # With an upright camera the depth at each intersection is
        # inversely proportional to its distance below the horizon.
        y = points[:, :, 1]
        horizon = h * np.array(
            [
                -0.9,
                -0.65,
                -0.5,
                -0.4,
                -0.3,
                -0.2,
                -0.12,
                -0.06,
                0,
                0.04,
                0.08,
                0.12,
                0.16,
            ]
        )
        depth = (y[:, None, 1:2] - horizon[:, None]) / (
            y[:, None, :] - horizon[:, None]
        )
        anchors = np.concatenate((points, np.ones_like(points[:, :, :1])), axis=2)
        anchors = (anchors[:, None] * depth[:, :, :, None]).reshape(-1, 3, 3)
        # Narrow rectangular keys and the older trapezoidal key have
        # different free throw corners and different three point arcs.
        for layout in ((3.66, 3.66, 6.02), (6.0, 3.6, 6.25)):
            marks, inverse = _lane_template(*layout)
            ms = (inverse @ anchors).transpose(0, 2, 1)
            x, y = _project(ms, [(0, 0), (14, 0), (14, 15), (0, 15)]).transpose(1, 0, 2)
            far = sign * (x[:, 1] - x[:, 0])
            near = sign * (x[:, 2] - x[:, 3])
            valid = (
                (far > 0.35 * w) & (far < 1.45 * w) & (near > far) & (near < 2.6 * w)
            )
            valid &= (y[:, 2:].min(axis=1) > 0.59 * h) & (
                y[:, 2:].max(axis=1) < 1.65 * h
            )
            valid &= (np.abs(y[:, 1] - y[:, 0]) < 0.26 * h) & (
                y[:, 2] - y[:, 1] > 0.18 * h
            )
            ms = ms[valid]
            if not len(ms):
                continue
            support = _supports(ms, marks, field)
            key = support[:, :4]
            outside = support[:, 6:8].max(axis=1)
            circle = support[:, 8]
            arc = support[:, 10:]
            ok = (key.min(axis=1) > 0.31) & (key.mean(axis=1) > 0.55) & (outside > 0.43)
            ok &= (
                (circle > 0.53)
                & (arc.mean(axis=1) > 0.45)
                & ((arc > 0.42).sum(axis=1) >= 2)
            )
            score = (
                0.34 * key.mean(axis=1)
                + 0.17 * outside
                + 0.17 * circle
                + 0.32 * arc.mean(axis=1)
            )
            # The tips of the two arcs nearly touch on narrow courts.
            # Demand a separate wing, away from the free throw circle.
            ok &= (score > 0.63) & (arc[:, [0, 2]].max(axis=1) > 0.55)
            for i in np.argsort(-score * ok)[:8]:
                if not ok[i]:
                    break
                if not _paint_contrast(image, ms[i], marks[:2]):
                    continue
                # Competing baskets or lane widths imply incompatible
                # ground coordinates. Never choose between them by score.
                if best is not None:
                    return None
                # Require a second agreeing observation before first lock.
                best = Fit(
                    ms[i] if sign == 1 else ms[i] @ _FLIP,
                    0.59,
                    "left" if sign == 1 else "right",
                )
                break
    return best


def detect(image, sport):
    """Locate court markings. Unreliable views return no plane."""
    h, w = image.shape[:2]
    lines = _segments(image, sport)
    if lines is None:
        return None
    q = _quads(lines, w, h, sport)
    field = _evidence(image, sport == "tennis")
    if sport == "tennis":
        return _tennis(q, field) or _tennis_side(lines, field, image)
    fit = _basketball(q, field, lines) or _low_lane(lines, field, image)
    if fit:
        # A net, service boxes and singles alleys can mimic the lane.
        # Reject this explanation if both complete sets of tennis markings
        # are visible; a strong alternative is not a basketball anchor.
        alternate = _quads(lines, w, h, "tennis")
        if len(alternate) and _tennis(alternate, _evidence(image, True)):
            return None
    return fit


def _displacement(a, b, size):
    # Compare the same patch of visible floor, not off-screen corners of a
    # half-court homography, where small angle errors are needlessly amplified.
    h, w = size
    xy = np.float64(
        [[[x * w, y * h] for x in (0.25, 0.5, 0.75) for y in (0.43, 0.56, 0.7)]]
    )
    u, v = (cv.perspectiveTransform(xy, np.linalg.inv(m)) for m in (a, b))
    return float(np.median(np.linalg.norm(u - v, axis=2)))


class AutoCourt:
    """Follow visible lines between independent fits. Never bridge a cut."""

    def __init__(self, sport):
        self.sport = sport
        self.fit = None
        self.checked = self.locked = -10.0
        self.pending = None

    def update(self, frame, size, t, step):
        old = self.fit

        def follow(fit):
            if fit is not None and step is not None:
                return Fit(step @ fit.matrix, fit.quality, fit.kind, fit.partial)

        predicted = follow(old)
        pending = follow(self.pending)
        changed = False
        if step is None or t - self.checked >= (
            0.65 if predicted and not pending else 0.24
        ):
            self.checked = t
            h, w = size
            small = cv.resize(frame, (w, h), interpolation=cv.INTER_AREA)
            fresh = detect(small, self.sport)
            prior = pending
            pending = None
            if fresh is not None:
                drift = (
                    _displacement(predicted.matrix, fresh.matrix, size)
                    if predicted
                    else 0.0
                )
                weak = fresh.quality < (0.86 if self.sport == "tennis" else 0.60)
                confirm = (weak and not predicted) or drift > 0.65
                if confirm and (
                    not prior or _displacement(prior.matrix, fresh.matrix, size) > 0.50
                ):
                    pending = fresh
                else:
                    # A small difference is usually line thickness. A large
                    # correction needs two observations and breaks trails.
                    changed = drift > 0.65
                    if not predicted or drift > 0.22:
                        predicted = fresh
                    self.locked = t
        if t - self.locked > 1.6:
            predicted = None
        self.pending = pending
        self.fit = predicted
        return predicted, changed or bool(old) != bool(predicted)
