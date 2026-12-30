"""A sideline camera for refining an approximate set of pitch landmarks.

Coordinates measured from the centre of a working image 640 px across.
The seven unknowns are the camera position (x, y, height) in metres, yaw,
downward tilt, log focal length and roll. The camera mount is a weak constraint
except when following a cut-free pan.
"""

from __future__ import annotations

from math import atan2, cos, exp, sin

import numpy as np

from .pitch import POINTS, project

# Penalty area intersects the 9.15 m arc 5.5 m along the long axis.
FIELD = POINTS.copy().astype(float)
arc = np.sqrt(9.15**2 - 5.5**2)
FIELD[[10, 18], 1] = 34 - arc
FIELD[[11, 19], 1] = 34 + arc
SIDE_VIEW = np.array([52.5, 85, 11, 0, 0.2, np.log(950), 0])
SIGMA = np.array([2.4, 7, 3.2, 10, 5, 2, 0.018])


def bounded(p):
    return np.clip(p, [33, 69, 5, -1.2, 0.03, 5.7, -0.065], [72, 129, 36, 1.2, 0.89, 8.45, 0.065])


def camera_basis(p):
    """Ground to homogeneous camera pixels, plus its seven derivatives."""
    x, y, z, a, b, lf, r = p
    f = exp(lf)
    sa, ca, sb, cb, sr, cr = sin(a), cos(a), sin(b), cos(b), sin(r), cos(r)
    # horizontal, into field, height
    A = np.array([[ca, sa, -ca * x - sa * y], [sa, -ca, ca * y - sa * x], [0, 0, z]])
    B = np.array([[1, 0, 0], [0, -sb, cb], [0, cb, sb]])
    C = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    m = C @ B @ A
    m[:2] *= f
    # A yaw increment rotates the two horizontal axes into each other.
    dm = np.empty((7, 3, 3))
    dm[:3] = 0
    dm[0, :, 2] = -m[:, 0]
    dm[1, :, 2] = -m[:, 1]
    dm[2, :, 2] = C @ B[:, 2]
    dm[2, :2, 2] *= f
    dm[3] = C @ B @ np.array([-A[1], A[0], A[2] * 0])
    dm[3, :2] *= f
    dm[4] = C @ np.array([np.zeros(3), -B[2], B[1]]) @ A
    dm[4, :2] *= f
    dm[5] = m
    dm[5, 2] = 0
    dm[6] = np.array([-m[1], m[0], np.zeros(3)])
    return m, dm


def projection(p, size):
    m, _ = camera_basis(p)
    m[:2] += size[:, None] * 0.5 * m[2]
    return m


def predict(p, xy):
    """Centred pixel locations and their Jacobian for the ground samples."""
    m, dm = camera_basis(p)
    vec = xy @ m.T
    uv = vec[:, :2] / np.maximum(vec[:, 2:], 0.01)
    dv = xy @ dm.reshape(-1, 3).T
    diff = dv.reshape(len(xy), 7, 3)
    jac = (diff[:, :, :2] - diff[:, :, 2:] * uv[:, None, :]) / np.maximum(vec[:, None, 2:], 0.01)
    return uv, jac


def initial(points, pixels, size):
    x0, y0, z0 = SIDE_VIEW[:3]
    f = size[0] * 1.55
    dst = points[:, :2].mean(axis=0)
    dx, dy = dst[0] - x0, y0 - dst[1]
    a = atan2(dx, dy)
    b = atan2(z0, np.hypot(dx, dy))
    orient = SIDE_VIEW.copy()
    orient[3:5] = [a, b]
    orient[5] = np.log(f)
    q, _ = predict(orient, points)
    s = np.linalg.norm(pixels - pixels.mean(0)) / np.linalg.norm(q - q.mean(0))
    f *= max(0.3, min(3, s))
    orient[3] -= atan2(pixels[:, 0].mean(), f)
    orient[4] -= atan2(pixels[:, 1].mean(), f)
    orient[5] = np.log(f)
    return orient


def bodies(res, sz):
    """Only use complete, upright detections to estimate the view SIGMA."""
    x, y, r, b = res.T
    h = b - y
    good = (
        (x > 2)
        & (r < sz[0] - 2)
        & (y > 2)
        & (b < sz[1] - 2)
        & (h > sz[1] * 0.022)
        & (h < sz[1] * 0.27)
        & (r - x < h * 0.95)
    )
    if good.sum() < 4:
        return
    w = (x + r) / 2 - sz[0] / 2
    v = b - sz[1] / 2
    return (w[good], v[good], h[good])


def player_votes(p, people):
    """Soft SIGMA constraint from the spread of apparent player heights.

    Intersecting each foot ray with the ground gives an implied height
    z*h/(s*g). Robust residuals and a vote cap limit the effect of crouching,
    foot occlusion, or a team being taller or shorter than the reference.
    """
    if people is None:
        return 0, 0
    _x, _y, z, _a, b, lf, r = p
    u, v, h = people
    f = exp(lf)
    sb, cb, sr, cr = sin(b), cos(b), sin(r), cos(r)
    k = (v * cr - u * sr) / f
    s = np.maximum(0.015, sb + cb * k)
    g = np.maximum(25, f * cb * cr - (v - h) * sb)
    err = np.log(z * h / (1.79 * s * g))
    j = np.zeros((len(v), 7))
    j[:, 2] = 1 / z
    j[:, 4] = (f * sb * cr + (v - h) * cb) / g - (cb - sb * k) / s
    j[:, 5] = -f * cb * cr / g + cb * k / s
    j[:, 6] = f * cb * sr / g + cb * (v * sr + u * cr) / f / s
    wt = 1 / (1 + (err / 0.21) ** 2) ** 0.63
    jw = j.T * (wt * min(1, 10 / len(wt)) / (0.17**2))
    return jw @ j, -jw @ err


def fit(points, pixels, weights, size):
    """Start with a robust fit to network landmarks alone."""
    p = initial(points, pixels, size)
    inv = 1 / SIGMA**2
    for i in range(9):
        uv, jac = predict(p, points)
        delta = pixels - uv
        q = 50 if i == 0 else 28
        w = weights / (1 + np.sum(delta * delta, axis=1) / (q * q * 4)) ** 0.5 / q**2
        j = jac.transpose(0, 2, 1).reshape((-1, 7))
        jw = j.T * np.repeat(w, 2)
        step = np.linalg.solve(jw @ j + np.diag(inv * 1.08), jw @ delta.ravel() + (SIDE_VIEW - p) * inv)
        if i and np.linalg.norm(step / SIGMA) < 1e-4:
            break
        p += step / max(1, abs(step[5]) / 0.6, abs(step[3]) / 0.7, abs(step[4]) / 0.3)
        p = bounded(p)
    return p


def seed(mark, sz):
    """Require distinct markings with a baseline along the length of the field."""
    x, y, c = mark.T
    good = (c > 0.37) & (x >= -0.02 * sz[0]) & (x <= 1.02 * sz[0]) & (y >= 0) & (y <= sz[1])
    if good.sum() < 3 or np.ptp(FIELD[good, 0]) < 5:
        return None
    pts = FIELD[good]
    points = np.column_stack([pts, np.ones(len(pts))])
    pixels = mark[good, :2] - sz * 0.5
    return points, pixels, c[good].astype(float)


def view_prior(landmarks, size, people, p):
    """Alternate initial zoom when the subject size conflicts with the model."""
    if people is None:
        return p
    pts, pix, conf = landmarks
    _u, v, h = people
    # Stabilise the view near the best supported region
    lf = p[5]
    pts0 = pts[:, :2]
    is_mid = np.abs(pts0[:, 0] - 52.5) < 10
    is_spot = (pts0[:, 0] == 11) | (pts0[:, 0] == 94)
    reg = float(conf[is_mid].sum() / conf.sum())
    weights = conf**4
    if np.any(is_mid) and reg > 0.38:
        valid = is_mid & (pts0[:, 1] > 10) & (pts0[:, 1] < 58)
        if np.sum(valid) >= 1:
            weights *= np.where(valid, 3, 0.01)
    elif np.any(is_spot):
        weights[is_spot] *= 3
    target = np.average(pts0, axis=0, weights=weights)
    xy = np.average(pix, axis=0, weights=weights)
    x = 52.5
    y = 85.0
    dx, dy = target[0] - x, y - target[1]
    d = np.hypot(dx, dy)
    if np.ptp(v) > size[1] * 0.19 and len(v) > 6:
        slope = (h - h[:, None]) / np.where(abs(v - v[:, None]) > size[1] * 0.125, v - v[:, None], np.nan)
        t = slope[np.isfinite(slope)]
        rate = float(np.median(t)) if len(t) > 6 else 0.18
        z = 0.55 * 11 + 0.45 * 1.79 / min(0.30, max(0.10, rate))
    else:
        z = 11.0
    yt = xy[1]
    center = np.median(h - (v - yt) * 1.8 / z)
    f = max(0.5 * size[0], min(4.5 * size[0], center * np.sqrt(d * d + z * z) / 1.8))
    f = max(exp(lf) * 0.72, min(exp(lf) * 2.25, f))
    a = atan2(dx, dy) - atan2(xy[0], f)
    b = atan2(z, d) - atan2(xy[1], f)
    p = np.array([x, y, z, a, b, np.log(f), 0.0])
    pp = np.r_[target, 1.0][None, :]
    for i in range(2):
        uv, jac = predict(p, pp)
        p[3:5] += np.linalg.solve(jac[0, 3:5, :].T, (xy - uv[0]))
    return bounded(p)


def follow(pose, matrix, size):
    """Refit yaw, tilt and zoom from tracked ground points on the current view."""
    uv = np.array([[-0.28, 0], [0, -0.13], [0, 0], [0, 0.18], [0.28, 0]]) * size
    world = project(matrix, uv + 0.5 * size)
    if not np.isfinite(world).all() or np.max(abs(world)) > 220:
        return None
    xyz = np.column_stack([world, np.ones(len(uv))])
    p = pose.copy()
    for _ in range(3):
        screen, j = predict(p, xyz)
        a = j[:, 3:6, :].transpose(0, 2, 1).reshape(-1, 3)
        p[3:6] += np.linalg.solve(a.T @ a + np.eye(3), a.T @ (uv - screen).ravel())
        p = bounded(p)
    return p
