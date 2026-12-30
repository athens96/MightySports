"""3D ball reconstruction from multi-view 2D observations.

1. triangulate: linear DLT per frame (optionally RANSAC over detection candidates).
2. fit_trajectory: physics model (state at a reference time + spin) fitted to all 2D observations
   by minimizing reprojection error. Only spin transverse to the velocity bends the path, so the
   gyro component is unobservable; a small prior keeps it at zero and we report transverse spin.
"""

from dataclasses import dataclass
from itertools import combinations

import numpy as np
from scipy.optimize import least_squares

from . import physics


def triangulate(cams, uvs):
    """DLT for one 3D point seen by >= 2 cameras. uvs: list of (u, v) aligned with cams."""
    rows = []
    for cam, (u, v) in zip(cams, uvs):
        P = cam.P
        rows.append(u * P[2] - P[0])
        rows.append(v * P[2] - P[1])
    A = np.array(rows)
    A /= np.linalg.norm(A[:, :3], axis=1, keepdims=True)  # balance cameras with different focal lengths
    _, _, vt = np.linalg.svd(A)
    X = vt[-1]
    return X[:3] / X[3]


def reprojection_errors(cams, uvs, X):
    return np.array([np.linalg.norm(cam.project(X)[0][0] - np.asarray(uv)) for cam, uv in zip(cams, uvs)])


def triangulate_ransac(cams, candidates, threshold_px=3.0):
    """candidates[i] = list of (u, v) for cams[i] (may be empty). Returns (X, inlier dict cam_index -> uv) or None.

    Tries every pair of views and every candidate in them, keeps the hypothesis with the most
    inlier views (ties broken by error), then re-triangulates from the inliers.
    """
    views = [i for i, c in enumerate(candidates) if len(c)]
    best = None
    for a, b in combinations(views, 2):
        for ua in candidates[a]:
            for ub in candidates[b]:
                X = triangulate([cams[a], cams[b]], [ua, ub])
                if np.any([cams[k].project(X)[1][0] <= 0 for k in (a, b)]):
                    continue
                inliers, err_sum = {}, 0.0
                for k in views:
                    uv_pred = cams[k].project(X)[0][0]
                    d = [np.linalg.norm(uv_pred - np.asarray(c)) for c in candidates[k]]
                    j = int(np.argmin(d))
                    if d[j] < threshold_px:
                        inliers[k] = candidates[k][j]
                        err_sum += d[j]
                score = (len(inliers), -err_sum)
                if len(inliers) >= 2 and (best is None or score > best[0]):
                    best = (score, inliers)
    if best is None:
        return None
    inliers = best[1]
    ks = sorted(inliers)
    return triangulate([cams[k] for k in ks], [inliers[k] for k in ks]), inliers


@dataclass
class TrajectoryFit:
    t_ref: float          # reference time of the fitted state
    pos: np.ndarray       # position at t_ref
    vel: np.ndarray       # velocity at t_ref
    spin: np.ndarray      # rad/s (transverse part is meaningful)
    rms_px: float
    n_obs: int
    offsets: np.ndarray = None  # per-camera clock offset (s), camera 0 = 0, when estimated

    def positions(self, times):
        return physics.positions_at(self.pos, self.vel, self.spin, np.asarray(times) - self.t_ref)

    def transverse_spin(self):
        v_hat = self.vel / np.linalg.norm(self.vel)
        return self.spin - v_hat * (self.spin @ v_hat)


def fit_trajectory(cams, observations, init_points=None, loss='soft_l1', f_scale_px=2.0, estimate_offsets=False):
    """Fit the physics model to observations: list of (time, camera_index, (u, v)).

    init_points: (times, positions) from per-frame triangulation to start from.
    estimate_offsets: also solve each camera's clock offset relative to camera 0. A pitch moves
    ~4 cm per millisecond, so unsynchronized cameras are otherwise the largest error source (M7).
    """
    obs_t = np.array([o[0] for o in observations], float)
    obs_cam = np.array([o[1] for o in observations], int)
    obs_uv = np.array([o[2] for o in observations], float)
    times = np.unique(obs_t)
    t_ref = float(times[0])

    if init_points is None:
        raise ValueError('init_points required')
    ti, xi = (np.asarray(a, float) for a in init_points)
    # Quadratic fit through triangulated points gives position, velocity and acceleration at t_ref.
    coeff = [np.polyfit(ti - t_ref, xi[:, d], 2) for d in range(3)]
    p0 = np.array([c[2] for c in coeff])
    v0 = np.array([c[1] for c in coeff])
    a_obs = np.array([2 * c[0] for c in coeff])
    # Initial spin from the observed non-gravity acceleration (Magnus direction ~ spin x v).
    a_m = a_obs - physics.acceleration(v0, np.zeros(3))
    w0 = np.cross(v0, a_m)
    w0 = w0 / (np.linalg.norm(w0) + 1e-9) * 200.0

    P = np.stack([c.P for c in cams])
    n_off = len(cams) - 1 if estimate_offsets else 0

    def residuals(x):
        if n_off:
            shift = np.concatenate([[0.0], x[9:]])[obs_cam]
            X = physics.positions_at(x[:3], x[3:6], x[6:9], obs_t + shift - t_ref)
        else:
            pos = physics.positions_at(x[:3], x[3:6], x[6:9], times - t_ref)
            X = pos[np.searchsorted(times, obs_t)]
        Xh = np.hstack([X, np.ones((len(X), 1))])
        proj = np.einsum('nij,nj->ni', P[obs_cam], Xh)
        uv = proj[:, :2] / proj[:, 2:3]
        v_hat = x[3:6] / np.linalg.norm(x[3:6])
        gyro = x[6:9] @ v_hat
        return np.concatenate([(uv - obs_uv).ravel(), [1e-3 * gyro]])

    x0 = np.concatenate([p0, v0, w0, np.zeros(n_off)])
    res = least_squares(residuals, x0, loss=loss, f_scale=f_scale_px,
                        x_scale=[0.1] * 3 + [1.0] * 3 + [50.0] * 3 + [1e-3] * n_off)
    r = res.fun[:-1].reshape(-1, 2)
    offsets = np.concatenate([[0.0], res.x[9:]]) if n_off else None
    return TrajectoryFit(t_ref, res.x[:3], res.x[3:6], res.x[6:9], float(np.sqrt((r**2).sum(1).mean())), len(obs_t),
                         offsets)
