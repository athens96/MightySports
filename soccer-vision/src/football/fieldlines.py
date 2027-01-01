"""Align visible grass markings before publishing a physical pitch position.

Two checks have different roles. Projected touchlines, boxes and arcs must find
oriented paint. The observed paint must also be explained by the projected
pitch, including markings far from the neural network's landmark estimates.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2 as cv
import numpy as np

from .projection import (
    FIELD,
    SIDE_VIEW,
    SIGMA,
    bodies,
    bounded,
    camera_basis,
    fit,
    follow,
    player_votes,
    predict,
    projection,
    seed,
    view_prior,
)


@dataclass
class Alignment:
    matrix: np.ndarray
    pose: np.ndarray
    merit: float


def paint(image, *, floodlit=False):
    """Estimate local contrast and direction of thin ridges within the lawn."""
    b, _, r = cv.split(image)
    # the blue channel separates the markings from strongly coloured green turf
    gray = cv.addWeighted(b, 0.70, r, 0.30, 0)
    hsv = cv.cvtColor(image, cv.COLOR_BGR2HSV)
    mask = cv.inRange(hsv, (18, 21, 38), (98, 255, 252))
    if floodlit:
        # Specular glare desaturates the turf on either side of faint paint.
        # Require a lawn-like neighbourhood instead of two individual pixels.
        pale = cv.inRange(hsv, (6, 10, 90), (40, 80, 240))
        mask = cv.inRange(cv.blur(mask | pale, (17, 17)), 128, 255)
    evidence = np.zeros_like(gray)
    for x, y in ((0, 3), (3, 0), (2, 2), (2, -2)):
        gray1 = np.roll(gray, (x, y), (0, 1))
        gray2 = np.roll(gray, (-x, -y), (0, 1))
        m1 = np.roll(mask, (x, y), (0, 1))
        m2 = np.roll(mask, (-x, -y), (0, 1))
        val = cv.subtract(gray, cv.max(gray1, gray2))
        evidence = cv.max(evidence, val & m1 & m2)
    evidence[:4] = evidence[-4:] = 0
    evidence[:, :4] = evidence[:, -4:] = 0
    if floodlit:
        evidence = cv.multiply(evidence, 3)
    blur = cv.GaussianBlur(evidence, (3, 3), 0.6)
    dx = cv.Sobel(blur, cv.CV_32F, 1, 0, ksize=3)
    dy = cv.Sobel(blur, cv.CV_32F, 0, 1, ksize=3)

    def avg(x):
        return cv.blur(x, (5, 5) if floodlit else (9, 9))

    # The structure tensor uses double angles. Opposite normals agree.
    total = avg(dx * dx + dy * dy)
    cc = avg(dx * dx - dy * dy) / (total + 10.0)
    ss = avg(2 * dx * dy) / (total + 10.0)
    coherence = cc * cc + ss * ss
    weight = (np.minimum(blur / 45.0, 1) * np.minimum(total / 1400.0, 1) * coherence).astype(np.float32)
    return weight, cc, ss


def lines():
    """Sample each stripe along its length and each arc in short chords."""
    groups = []

    def seg(a, b):
        n = max(5, round(np.linalg.norm(np.subtract(a, b)) / 1.1))
        groups.append(np.linspace(a, b, n + 1))

    def arc(x, width, sg):
        a = np.linspace(-width, width, round(25 * width) + 1)
        groups.append(np.stack([x + sg * 9.15 * np.cos(a), 34 + 9.15 * np.sin(a)], axis=1))

    for x, sg in ((0, 1), (105, -1)):
        seg((x, 0), (x, 68))
        for depth, d in ((16.5, 20.16), (5.5, 9.16)):
            b = x + depth * sg
            seg((b, 34 - d), (b, 34 + d))
            for y in (34 - d, 34 + d):
                seg((x, y), (b, y))
        arc(x + 11 * sg, np.arccos(5.5 / 9.15), sg)
    seg((52.5, 0), (52.5, 68))
    arc(52.5, np.pi, 1)
    for y in (0, 68):
        seg((0, y), (105, y))
    xy = np.vstack([(pts[1:] + pts[:-1]) * 0.5 for pts in groups])
    tang = np.vstack([np.diff(pts, axis=0) for pts in groups])
    ids = np.repeat(np.arange(len(groups)), [len(pts) - 1 for pts in groups])
    return (
        np.column_stack((xy, np.ones(len(xy)))),
        tang,
        ids,
        [np.column_stack([g, np.ones(len(g))]) for g in groups],
    )


P, T, IDS, GROUPS = lines()
ENDPTS = np.vstack(GROUPS)


def match(p, maps, sigma):
    """Search along each projected normal. Return signed image residuals."""
    evidence, cc, ss = maps
    h, w = evidence.shape
    m, dm = camera_basis(p)
    vec = P @ m.T
    uv = vec[:, :2] / np.maximum(vec[:, 2:], 2.0)
    ok = (vec[:, 2] > 3) & (np.abs(uv[:, 0]) < w * 0.5 + 5) & (np.abs(uv[:, 1]) < h * 0.5 + 5)
    uv = uv[ok]
    depth = vec[ok, 2:]
    pts = P[ok]
    ids = IDS[ok]
    dv = T[ok] @ m[:, :2].T
    nxt = (dv[:, :2] - uv * dv[:, 2:]) / depth
    speed = np.linalg.norm(nxt, axis=1)
    normal = np.stack([-nxt[:, 1], nxt[:, 0]], axis=1) / np.maximum(speed[:, None], 0.01)
    normcos = normal[:, 0] ** 2 - normal[:, 1] ** 2
    normsin = 2 * normal[:, 0] * normal[:, 1]
    # normal distance in pixels
    radius = round(sigma * 2)
    off = np.arange(-radius, radius + 1, dtype=np.float32)
    u = uv[:, 0:1] + w * 0.5 + normal[:, 0:1] * off
    v = uv[:, 1:2] + h * 0.5 + normal[:, 1:2] * off
    i = np.rint(u).astype(np.int32).clip(0, w - 1)
    j = np.rint(v).astype(np.int32).clip(0, h - 1)
    loc = j * w + i
    angle = cc.ravel()[loc] * normcos[:, None] + ss.ravel()[loc] * normsin[:, None]
    angular = np.maximum(0, (angle - 0.75) * 4.0)
    scores = evidence.ravel()[loc] * angular * np.exp(-0.5 * (off / sigma) ** 2)
    col = scores.argmax(axis=1)
    row = np.arange(len(uv))
    wt = scores[row, col]
    delta = off[col] + (i[row, col] - u[row, col]) * normal[:, 0] + (j[row, col] - v[row, col]) * normal[:, 1]
    wt *= np.minimum(speed / 8, 1)
    diff = (pts @ dm.reshape(-1, 3).T).reshape(len(uv), 7, 3)
    jac = (diff[:, :, :2] - diff[:, :, 2:] * uv[:, None, :]) / depth[:, None, :]
    j = jac[:, :, 0] * normal[:, 0:1] + jac[:, :, 1] * normal[:, 1:2]
    return wt, j, delta, ids, np.stack([normcos, normsin])


def ridges(maps, boxes):
    ratio = maps[0].copy()
    for x, y, a, b in boxes.astype(int):
        ratio[max(0, y - 2) : b + 3, max(0, x - 2) : a + 3] = 0
    # Trim isolated bright details, emphasize long coherent paint
    ratio *= np.minimum(1, cv.blur(ratio, (13, 13)) * 11)
    ratio[ratio < 0.07] = 0
    return ratio


def coverage(p, ratio, size):
    """Fraction of visible ridge energy within four pixels of a pitch marking."""
    h, w = ratio.shape
    m = projection(p, size)
    vec = ENDPTS @ m.T
    uv = vec[:, :2] / np.maximum(vec[:, 2:], 2.0)
    pts = np.clip(np.rint(uv), -20000, 20000).astype(np.int32)
    valid = np.all((uv > [-50, -50]) & (uv < [w + 50, h + 50]), 1) & (vec[:, 2] > 1)
    support = np.zeros((h, w), np.uint8)
    row = 0
    contours = []
    for group in GROUPS:
        n = len(group)
        ok = valid[row : row + n]
        if np.any(ok):
            contours.append(pts[row : row + n][ok])
        row += n
    if contours:
        cv.polylines(support, contours, False, 1, 7, cv.LINE_8)
    return float(np.sum(ratio * support)) / (1 + float(ratio.sum()))


# Radii and vote thresholds refer to the 640-pixel working image.
SEARCH = (22, 19, 15, 12, 10, 8, 7, 5, 4, 3, 2, 1.5, 1.25, 1.2)
PAN = (8, 6, 4, 3, 2.2, 1.6, 1.25)


def refine(start, landmarks, maps, people, ratio, size, following=False):
    p = start.copy()
    inv = 1 / SIGMA**2
    center = SIDE_VIEW.copy()
    if following:
        # In a pan the mounting position should barely change.
        inv[:3] += np.array([1, 1, 2])
        center[:3] = p[:3]
    for sigma in PAN if following else SEARCH:
        wt, j, delta, ids, directions = match(p, maps, sigma)
        if wt.sum() < 1.5:
            return None
        r = wt / ((sigma * 0.54 + 0.72) ** 2)
        jw = j.T * r
        mat = jw @ j + np.diag(inv * 3.0)
        vec = jw @ delta + (center - p) * inv
        loss = 0.0
        if landmarks is not None:
            points, pixels, weights = landmarks
            uv, jac = predict(p, points)
            d = pixels - uv
            squared = np.sum(d * d, axis=1)
            a = jac.transpose(0, 2, 1).reshape(-1, 7)
            # Let clear markings override a hallucinated corner or a short radius.
            aa = a.T * np.repeat(weights**3 / (1 + squared / 40**2), 2) / 72**2
            mat += aa @ a
            vec += aa @ d.ravel()
            loss = float(np.average(np.minimum(160, np.sqrt(squared)), weights=weights))
        sup, obs = player_votes(p, people)
        step = np.linalg.solve(mat + sup, vec + obs)
        p = bounded(
            p + step / max(1, abs(step[5]) / 0.32, abs(step[3]) / 0.19, abs(step[4]) / 0.12, abs(step[1]) / 9)
        )

    votes = wt.sum()
    count = np.count_nonzero(np.bincount(ids, wt) >= 1.5)
    share = votes / len(wt)
    if count < 2 or votes < 15 or share < 0.1 or (votes < 31 and share < 0.22) or abs(p[6]) >= 0.06:
        return None
    # Parallel stripes, including advertising, cannot locate both axes.
    if np.linalg.norm(directions @ wt) > 0.99 * votes:
        return None
    covered = coverage(p, ratio, size)
    if covered < 0.52:
        return None
    merit = 1.5 * covered + share + 0.33 * min(1.0, votes / 73.0) + 0.03 * min(7, count) - 0.001 * loss
    return p, merit


def midfield(start, landmarks, small, boxes, people, ratio, size):
    """Retry low-contrast midfield only with both touchlines and the centre circle."""
    if people is None or len(people[0]) < 6:
        return None
    if landmarks is not None:
        points, pixels, weights = landmarks
        mid = (np.abs(points[:, 0] - 52.5) < 10) & (weights > 0.75)
        if mid.sum() < 6:
            return None
    else:
        # Between detector calls, only follow a view of the entire midfield.
        mid = FIELD[np.abs(FIELD[:, 0] - 52.5) < 10]
        uv, _ = predict(start, np.column_stack((mid, np.ones(len(mid)))))
        if np.any(np.abs(uv) > size * 0.5):
            return None
    maps = paint(small, floodlit=True)
    # Coverage is still measured on the original, unamplified turf evidence.
    candidate = refine(start, landmarks, maps, people, ratio, size, following=landmarks is None)
    if candidate is None:
        return None
    pose, _ = candidate
    if landmarks is not None:
        uv, _ = predict(pose, points[mid])
        if np.max(np.linalg.norm(uv - pixels[mid], axis=1)) > 25:
            return None
    # Exclude shirts from the final independent votes on each marking.
    clean = (ridges(maps, boxes), *maps[1:])
    wt, _, _, ids, _ = match(pose, clean, 1.5)
    halfway, circle, far, near = np.bincount(ids, wt, minlength=len(GROUPS))[-4:]
    if halfway >= 2 and circle >= 2 and min(far, near) >= 6:
        return candidate
    return None


def penalty_area(goal, pan, landmarks, small, boxes, people, ratio, size):
    """Verify the goal line and perpendicular box edges outside player silhouettes."""
    maps = paint(small, floodlit=True)
    candidate = refine(pan, landmarks, maps, people, ratio, size, following=True)
    if candidate is None:
        return None
    clean = (ridges(maps, boxes), *maps[1:])
    wt, _, _, ids, _ = match(candidate[0], clean, 1.5)
    votes = np.bincount(ids, wt, minlength=len(GROUPS))
    offset = 0 if goal == 0 else 8
    line, front, left, right = votes[offset : offset + 4]
    if min(line, front) >= 6 and max(left, right) >= 3:
        return candidate
    return None


def locate(image, players, observations=None, previous=None, matrix=None, *, goal=None):
    """Estimate a ground map from this frame. Only reuse a pose within one shot."""
    h, w = image.shape[:2]
    if w < 400 or not 0.38 < h / w < 0.85 or len(players) < 2:
        return None
    size = np.array([640, round(h * 640 / w)])
    factor = size / [w, h]
    landmarks = None
    if observations is not None:
        score, key = observations
        if score >= 0.45 and np.isfinite(key).all():
            landmarks = seed(key * np.r_[factor, 1], size)
    tracking = previous is not None and matrix is not None
    if not tracking and landmarks is None:
        return None
    small = cv.resize(image, tuple(size), interpolation=cv.INTER_AREA)
    boxes = np.array([p.box for p in players]) * np.tile(factor, 2)
    maps = paint(small)
    ratio = ridges(maps, boxes)
    if ratio.sum() < 260:
        return None
    people = bodies(boxes, size)
    resize = np.diag(np.r_[factor, 1])
    best = None
    try:
        pan = follow(previous, matrix @ np.linalg.inv(resize), size) if tracking else None
        if goal is not None:
            if pan is None or landmarks is None or people is None or key[8 if goal == 0 else 21, 2] < 0.75:
                return None
            best = penalty_area(goal, pan, landmarks, small, boxes, people, ratio, size)
        elif pan is not None:
            best = refine(pan, landmarks, maps, people, ratio, size, True)
            if best is None and observations is None:
                best = midfield(pan, None, small, boxes, people, ratio, size)
        if goal is None and landmarks is not None and (best is None or best[1] < 1.65):
            start = fit(*landmarks, size)
            candidate = refine(start, landmarks, maps, people, ratio, size)
            if candidate and (best is None or candidate[1] > best[1]):
                best = candidate
            if people is not None and (best is None or best[1] < 1.97):
                alternative = view_prior(landmarks, size, people, start)
                candidate = refine(alternative, landmarks, maps, people, ratio, size)
                if candidate and (best is None or candidate[1] > best[1]):
                    best = candidate
            if best is None and score >= 0.8:
                best = midfield(start, landmarks, small, boxes, people, ratio, size)
        if best is None:
            return None
        pose, merit = best
        inv = np.linalg.inv(projection(pose, size)) @ resize
        if not np.isfinite(inv).all() or abs(inv[2, 2]) < 1e-10:
            return None
        return Alignment(inv / inv[2, 2], pose, merit)
    except np.linalg.LinAlgError:
        return None
