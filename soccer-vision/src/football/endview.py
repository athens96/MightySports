"""Oblique sideline view with a visible penalty area and both uprights."""

import cv2 as cv
import numpy as np

from .fieldlines import GROUPS, paint
from .pitch import POINTS, project


def _edge(points, segment):
    x, y, u, v = segment
    xx, yy, weights = points
    close = (xx >= x) & (xx <= u) & (abs(yy - y - (v - y) * (xx - x) / (u - x)) < 3)
    if close.sum() < 40:
        return None
    return np.polyfit(xx[close], yy[close], 1, w=weights[close])


def _cross(l, r):
    x = (r[1] - l[1]) / (l[0] - r[0])
    return x, x * l[0] + l[1]


def _box(ridge):
    # Work at width 640. The two longest converging stripes must end on
    # different sides of the box, separated even at their distant ends.
    lines = cv.HoughLinesP(np.uint8(ridge > 0.14), 1, np.pi / 360, 32, minLineLength=60, maxLineGap=20)
    if lines is None:
        return None
    lines = lines[:, 0]
    x, y, u, v = lines.T
    slope = (v - y) / np.maximum(1, u - x)
    diagonal = lines[(abs(slope) > 0.25) & (abs(slope) < 2) & (u - x > 100)]
    if len(diagonal) < 2:
        return None
    order = np.argsort(-np.linalg.norm(diagonal[:, 2:] - diagonal[:, :2], axis=1))
    left = diagonal[order[0], 3] > diagonal[order[0], 1]
    if left:
        diagonal[:] = diagonal[:, [2, 3, 0, 1]]
        diagonal[:, ::2] = 639 - diagonal[:, ::2]
        x, u, y, v = 639 - u, 639 - x, v, y
        ridge = ridge[:, ::-1]
    a = diagonal[order[0]]
    b = next(
        (d for d in diagonal[order] if d[1] > d[3] and abs(d[0] - a[0]) > 120 and abs(d[2] - a[2]) > 120),
        None,
    )
    if b is None:
        return None
    front, goal = sorted([a, b], key=lambda r: r[0])
    yy, xx = np.where(ridge > 0.08)
    points = xx, yy, np.sqrt(ridge[yy, xx])
    f, g = _edge(points, front), _edge(points, goal)
    if f is None or g is None or not -2 < g[0] < f[0] < -0.25:
        return None
    flat = abs(slope) < 0.1
    near = flat & (u - x > 140) & (abs(v - np.polyval(g, u)) < 25) & (v > front[3] + 70)
    far = flat & (u - x > 80) & (abs(y - front[3]) < 13) & (x >= front[2] - 25)
    if not near.any() or not far.any():
        return None
    segments = np.column_stack((x, y, u, v))
    n, r = (_edge(points, segments[np.argmax((u - x) * mask)]) for mask in (near, far))
    if n is None or r is None or max(abs(n[0]), abs(r[0])) > 0.12:
        return None
    corners = np.float32([_cross(i, j) for i in (f, g) for j in (r, n)])
    # Both cross-field edges must widen towards the viewer. Reject a
    # vanishing point inside the box or a nearly collapsed quadrilateral.
    far_width, near_width = corners[2:, 0] - corners[:2, 0]
    if not 80 < far_width < near_width or np.min(corners[1::2, 1] - corners[::2, 1]) < 55:
        return None
    if not cv.isContourConvex(corners[[0, 1, 3, 2]]):
        return None
    if left:
        corners[:, 0] = 639 - corners[:, 0]
    ground = POINTS[[9, 12, 1, 4] if left else [17, 20, 25, 28]]
    return cv.getPerspectiveTransform(ground, corners), left


def _verify(image, ridge, plane, left):
    # Neither the six-yard box nor the penalty arc was used for the fit.
    clean = cv.dilate(np.uint8(ridge > 0.10), np.ones((5, 5), np.uint8))
    h, w = clean.shape
    votes = []
    for group in GROUPS[0:8] if left else GROUPS[8:16]:
        xy = project(plane, group[:, :2])
        if not np.isfinite(xy).all():
            return False
        x, y = np.rint(xy).astype(int).T
        inside = (x >= 0) & (x < w) & (y >= 0) & (y < h)
        votes.append(int(clean[y[inside], x[inside]].sum()))
    goal, front, far, near, small_front, _, small_near, arc = votes
    if goal < 12 or front < 14 or min(far, near) < 5 or small_front < 9 or small_near < 3 or arc < 10:
        return False
    side = 0 if left else 105
    white = cv.inRange(image, (185, 185, 185), (255, 255, 255))
    poles = []
    for x, y in project(plane, [[side, 30.34], [side, 37.66]]):
        if not 5 < x < w - 5 or not 22 < y < h - 1:
            return False
        x, y = round(x), round(y)
        poles.append(int((white[y - 20 : y - 3, x - 4 : x + 5] > 0).sum(axis=0).max()))
    return min(poles) >= 10


def end_view(image, players, previous, motion, measure):
    """Confirm on separate measurements and check current paint even between them."""
    h, w = image.shape[:2]
    if w < 400 or not 0.38 < h / w < 0.85 or len(players) < 3:
        return None, None
    size = np.array([640, round(640 * h / w)])
    factor = size / [w, h]
    resize = np.diag(np.r_[factor, 1])
    small = cv.resize(image, tuple(size), interpolation=cv.INTER_AREA)
    ridge = paint(small)[0]
    tracked = None
    if previous is not None:
        old, left, confirmed = previous
        tracked = resize @ motion @ old
    if measure:
        result = _box(ridge)
        if result is None:
            return None, None
        plane, left = result
        confirmed = False
        if tracked is not None and previous[1] == left:
            # Include the arc and the near corners to catch errors in depth.
            points = np.vstack(GROUPS[:8] if left else GROUPS[8:16])[:, :2]
            delta = project(plane, points) - project(tracked, points)
            confirmed = np.max(np.linalg.norm(delta, axis=1)) < 6
    elif tracked is not None:
        plane = tracked
    else:
        return None, None
    boxes = np.array([p.box for p in players]) * np.tile(factor, 2)
    for x, y, u, v in np.rint(boxes).astype(int):
        ridge[max(y, 0) : v, max(x, 0) : u] = 0
    if not _verify(small, ridge, plane, left):
        return None, None
    original = np.linalg.inv(resize) @ plane
    if abs(np.linalg.det(original)) < 1e-8:
        return None, None
    return (original, left, confirmed), np.linalg.inv(original) if confirmed else None
