"""Conservative fallback for a full pitch seen from nearly overhead.

Short broadcast crops, oblique cameras and single rectangles do not qualify.
The centre of a shirt is observable from above. A foot or a ball touch isn't.
"""

import cv2 as cv
import numpy as np

from .net import Detection
from .pitch import project
from .tracks import feature

FIELD = np.float32([[0, 0], [105, 0], [105, 68], [0, 68]])


def _touchlines(corners, mask):
    """Fit the long lines inside a coarse boundary, omitting corner flags and goal nets."""
    y, x = np.nonzero(mask)
    if len(x) > mask.size * 0.18:
        return
    lines = []
    for a, b in zip(corners, np.roll(corners, -1, axis=0), strict=True):
        mid = (a + b) / 2
        u = b - a
        length = np.linalg.norm(u)
        ux, uy = u / length
        side = -uy * (x - mid[0]) + ux * (y - mid[1])
        along = ux * (x - mid[0]) + uy * (y - mid[1])
        use = (np.abs(side) < 0.026 * min(mask.shape)) & (np.abs(along) < 0.45 * length)
        if np.count_nonzero(use) < 0.5 * length:
            return
        points = np.column_stack([x[use], y[use]]).astype(np.float32)
        dx, dy, px, py = cv.fitLine(points, cv.DIST_HUBER, 0, 0.03, 0.03).ravel()
        if abs(ux * dx + uy * dy) < 0.99:
            return
        lines.append([-dy, dx, dy * px - dx * py])
    points = np.cross(np.roll(lines, 1, axis=0), lines)
    if np.min(np.abs(points[:, 2])) < 0.5:
        return
    return np.float32(points[:, :2] / points[:, 2:])


def _markings(mask, matrix):
    # Check inside the field, independently of the boundary used in fitting.
    inv = np.linalg.inv(matrix)
    sweep = np.linspace(0, 2 * np.pi, 96)
    stripe = np.column_stack((np.full(60, 52.5), np.linspace(4, 64, 60)))
    circle = np.column_stack((52.5 + 9.15 * np.cos(sweep), 34 + 9.15 * np.sin(sweep)))
    area = np.column_stack((np.full(30, 16.5), np.linspace(15, 53, 30)))
    h, w = mask.shape
    k = max(5, round(0.019 * min(w, h)) | 1)
    lines = cv.dilate(mask, np.ones((k, k), np.uint8))

    def coverage(points):
        x, y = project(inv, points).round().astype(int).T
        if not ((x >= 0) & (x < w) & (y >= 0) & (y < h)).all():
            return 0
        return np.count_nonzero(lines[y, x]) / len(x)

    return (
        coverage(stripe) > 0.75
        and coverage(circle) > 0.66
        and coverage(area) > 0.65
        and coverage([105, 68] - area) > 0.65
    )


def field_matrix(image):
    h, w = image.shape[:2]
    if h < 360 or not 1.25 <= w / h <= 2.6:
        return
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    mask = cv.inRange(cv.subtract(gray, cv.blur(gray, (9, 9))), 22, 255)
    edges = cv.morphologyEx(mask, cv.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    contours = cv.findContours(edges, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)[0]
    if not contours:
        return
    outer = max(contours, key=cv.contourArea)
    if cv.contourArea(outer) < 0.34 * w * h:
        return
    # A player can interrupt a painted boundary. The outline only seeds
    # the line fit. Each of the four sides is independently remeasured.
    hull = cv.convexHull(outer)
    poly = cv.approxPolyDP(hull, 0.015 * cv.arcLength(hull, True), True)
    if len(poly) != 4 or not cv.isContourConvex(poly):
        return
    vertices = poly[:, 0].astype(np.float32)
    sides = vertices[np.argsort(vertices[:, 1])]
    top = sorted(sides[:2], key=lambda p: p[0])
    bottom = sorted(sides[2:], key=lambda p: -p[0])
    corners = np.array(top + bottom)
    vec = np.roll(corners, -1, axis=0) - corners
    span = np.linalg.norm(vec, axis=1)
    if (
        np.min(span[[0, 2]]) < 0.52 * w
        or np.min(span[[1, 3]]) < 0.52 * h
        or not 1.28 < span[0] / span[1] < 1.87
        or np.any(abs(span[:2] - span[2:]) > 0.16 * span[:2])
    ):
        return
    box = _touchlines(corners, mask)
    if box is None:
        return
    matrix = cv.getPerspectiveTransform(box, FIELD)
    if abs(np.linalg.det(matrix)) > 1e-9 and _markings(mask, matrix):
        return matrix


# The same field in a normalized eight-pixel-per-metre grid. White paint
# standing alone is not evidence of a light-coloured shirt.
def _lines():
    image = np.zeros((545, 841), np.uint8)
    for flip in (False, True):
        x, z = (840, -1) if flip else (0, 1)
        cv.rectangle(image, (x, 111), (x + z * 132, 433), 255, 10)
        cv.rectangle(image, (x, 199), (x + z * 44, 345), 255, 8)
        cv.circle(image, (x + z * 88, 272), 4, 255, -1)
        cv.circle(image, (x + z * 88, 272), 73, 255, 10)
    cv.circle(image, (420, 272), 73, 255, 9)
    cv.line(image, (420, 0), (420, 544), 255, 9)
    cv.rectangle(image, (0, 0), (840, 544), 255, 8)
    return image


LINES = _lines()


def _kit(pixels, ground, painted):
    b, g, r = pixels.T
    saturated = (np.ptp(pixels, axis=1) > 42) & ((b > g + 7) | (r > g + 6) | (r > b + 43))
    dark = pixels.mean(axis=1) < ground.mean() - 43
    light = pixels.min(axis=1) > max(158, ground.mean() + 35)
    if saturated.sum() >= 4:
        return np.median(pixels[saturated], axis=0)
    if dark.sum() >= 8 and dark.sum() > light.sum():
        return np.median(pixels[dark], axis=0)
    if light.sum() >= 7 and (not painted or (dark.sum() >= 1 and (pixels.min(axis=1) > 210).sum() >= 6)):
        return np.median(pixels[light], axis=0)


def high_players(image, matrix):
    transform = np.diag([8, 8, 1]) @ matrix
    inverse = np.linalg.inv(transform)
    view = cv.warpPerspective(image, transform, (841, 545))
    local = cv.blur(view, (21, 21))
    strength = cv.absdiff(view, local).max(axis=2)
    score = cv.GaussianBlur(strength.astype(np.float32), (11, 11), 1.8)
    peaks = score >= cv.dilate(score, np.ones((11, 11), np.uint8))
    peaks[:6, :] = peaks[-6:, :] = False
    peaks[:, :6] = peaks[:, -6:] = False
    y, x = np.nonzero(peaks & (score > 31))
    candidates = np.argsort(-score[y, x], kind="stable")[:110]
    players = []
    h, w = image.shape[:2]
    for i in candidates:
        u, v = int(x[i]), int(y[i])
        pixels = view[v - 4 : v + 5, u - 4 : u + 5].reshape(-1, 3).astype(float)
        colour = _kit(pixels, local[v, u], LINES[v, u] != 0)
        if colour is None:
            continue
        sample = project(inverse, [[u - 5, v - 5], [u + 5, v + 5]])
        box = sample.ravel()
        if not (0 <= box[0] < box[2] < w and 0 <= box[1] < box[3] < h):
            continue
        players.append(Detection(box, "player", min(0.89, float(score[v, u]) / 75), color=colour))
    return players


def assign_sides(players, kits):
    # Keep potential officials and contrasting keepers out of the shape.
    kits.observe(players)
    if kits.centers is None:
        return
    base = feature(kits.centers)
    for obj in players:
        if obj.side == "?":
            continue
        k = "HA".index(obj.side)
        d = np.linalg.norm(feature(obj.color) - base, axis=1)
        if d[k] > (82 if kits.given else 47) or d[k] + 19 > d[1 - k]:
            obj.side = "?"


class Overhead:
    """Check all pitch marks on each accepted sample. Never coast through a cut."""

    def __init__(self):
        self.next_check = 0
        self.active = False

    def locate(self, t, image, turf):
        if t < self.next_check or turf < 0.53:
            return
        self.next_check = t if self.active else t + 0.65
        matrix = field_matrix(image)
        if matrix is None:
            return
        players = high_players(image, matrix)
        if 8 <= len(players) <= 28:
            self.next_check = t
            return matrix, players
