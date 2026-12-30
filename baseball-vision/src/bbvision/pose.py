"""Pitcher 3D pose from multi-view 2D keypoints.

2D: RTMPose (rtmlib, Apache-2.0) on each view, or ground-truth projections + noise for testing.
3D: per frame, try every per-view left/right flip (2D models often swap sides on a figure without
a visible face), triangulate with confidence weights, keep the most consistent hypothesis, then
refine under constant bone lengths. Evaluated with MPJPE on the 12 COCO limb joints.
"""

from itertools import product
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares

# Our joint name -> COCO-17 index. Pelvis/neck/head have no exact COCO counterpart.
COCO = {'l_shoulder': 5, 'r_shoulder': 6, 'l_elbow': 7, 'r_elbow': 8, 'l_wrist': 9, 'r_wrist': 10,
        'l_hip': 11, 'r_hip': 12, 'l_knee': 13, 'r_knee': 14, 'l_ankle': 15, 'r_ankle': 16}
NAMES = list(COCO)
FLIP = [NAMES.index(n.replace('l_', 'X').replace('r_', 'l_').replace('X', 'r_')) for n in NAMES]
# Rigid limbs only: shoulder-shoulder, hip-hip and torso sides change length as the trunk twists.
LIMBS = [('l_shoulder', 'l_elbow'), ('l_elbow', 'l_wrist'), ('r_shoulder', 'r_elbow'), ('r_elbow', 'r_wrist'),
         ('l_hip', 'l_knee'), ('l_knee', 'l_ankle'), ('r_hip', 'r_knee'), ('r_knee', 'r_ankle')]
LIMB_IDX = [(NAMES.index(a), NAMES.index(b)) for a, b in LIMBS]
MOUND = np.array([0.0, 17.9, 1.0])  # where to look for the pitcher in each view


def detect_2d(run, cams, frames, cache=True, model=None, mode='balanced'):
    """RTMPose keypoints for the person nearest the mound: kp (V, F, 12, 2), conf (V, F, 12).

    mode: rtmlib preset ('balanced' = RTMPose-m, 'performance' = RTMPose-x, slower but more accurate).
    """
    run = Path(run)
    path = run / 'result' / f'pose2d_{mode}.npz'
    if cache and path.exists():
        d = np.load(path)
        if d['kp'].shape[1] == len(frames):
            return d['kp'], d['conf']
    import cv2
    from rtmlib import Body
    model = model or Body(mode=mode, backend='onnxruntime', device='cpu')
    cols = [COCO[n] for n in NAMES]
    kp = np.full((len(cams), len(frames), 12, 2), np.nan)
    conf = np.zeros((len(cams), len(frames), 12))
    for v, cam in enumerate(cams):
        mound_uv = cam.project(MOUND)[0][0]
        for j, f in enumerate(frames):
            people, scores = model(cv2.imread(str(run / 'render' / cam.name / f'{f:04d}.png')))
            if len(people) == 0:
                continue
            d = [np.linalg.norm(np.median(p, 0) - mound_uv) for p in people]
            k = int(np.argmin(d))
            kp[v, j], conf[v, j] = people[k][cols], scores[k][cols]
    path.parent.mkdir(exist_ok=True)
    np.savez_compressed(path, kp=kp, conf=conf)
    return kp, conf


def _triangulate_weighted(Ps, uvs, ws):
    rows = []
    for P, (u, v), w in zip(Ps, uvs, ws):
        r1, r2 = u * P[2] - P[0], v * P[2] - P[1]
        rows += [w * r1 / np.linalg.norm(r1[:3]), w * r2 / np.linalg.norm(r2[:3])]
    X = np.linalg.svd(np.array(rows))[2][-1]
    return X[:3] / X[3]


def _project(P, X):
    x = P @ np.append(X, 1.0)
    return x[:2] / x[2]


def triangulate_frame(Ps, kp, conf, conf_thr=0.3, outlier_px=25.0):
    """kp (V, 12, 2), conf (V, 12) -> (12, 3) with NaN where < 2 views agree; also returns the flip mask."""
    V = len(Ps)
    best = None
    for flips in product([False, True], repeat=V):
        if sum(flips) > V / 2 or (sum(flips) == V / 2 and flips[0]):
            continue  # a global flip is indistinguishable: trust the majority of the detector's labels
        k = np.where(np.array(flips)[:, None, None], kp[:, FLIP], kp)
        c = np.where(np.array(flips)[:, None], conf[:, FLIP], conf)
        X, errs, dropped, used = _joints_from_views(Ps, k, c, conf_thr, outlier_px)
        # Dropping a view always makes the rest agree, so every dropped view costs a full outlier.
        score = np.nansum(errs) + outlier_px * dropped if np.isfinite(errs).any() else np.inf
        if best is None or score < best[0]:
            best = (score, X, flips, k, np.where(used, c, 0.0))
    # The returned confidences are zeroed for views the triangulation rejected, so later refinement
    # cannot be pulled back toward outlier detections.
    return best[1], np.array(best[2]), best[3], best[4]


def _joints_from_views(Ps, k, c, conf_thr, outlier_px):
    X = np.full((12, 3), np.nan)
    errs = np.full(12, np.nan)
    used = np.zeros((len(Ps), 12), bool)
    dropped = 0
    for j in range(12):
        views = [v for v in range(len(Ps)) if c[v, j] > conf_thr and np.isfinite(k[v, j]).all()]
        while len(views) >= 2:
            Xj = _triangulate_weighted([Ps[v] for v in views], [k[v, j] for v in views], [c[v, j] for v in views])
            e = np.array([np.linalg.norm(_project(Ps[v], Xj) - k[v, j]) for v in views])
            if e.max() < outlier_px or len(views) == 2:
                X[j], errs[j] = Xj, e.sum()
                used[views, j] = True
                break
            views.pop(int(np.argmax(e)))
            dropped += 1
    return X, errs, dropped, used


def refine(Ps, X0, kp, conf, lengths, w_len=200.0, conf_thr=0.3):
    """Least squares on reprojection (confidence weighted, robust) + bone-length prior (meters -> px scale)."""
    ok = np.isfinite(X0).all(1)
    if ok.sum() < 6:
        return X0
    x0 = np.where(ok[:, None], X0, np.nanmean(X0, 0)).ravel()

    def res(x):
        X = x.reshape(12, 3)
        r = []
        for v, P in enumerate(Ps):
            for j in range(12):
                if conf[v, j] > conf_thr and np.isfinite(kp[v, j]).all():
                    r.extend(conf[v, j] * (_project(P, X[j]) - kp[v, j]))
        for (a, b), L in zip(LIMB_IDX, lengths):
            r.append(w_len * (np.linalg.norm(X[a] - X[b]) - L))
        return np.array(r)

    return least_squares(res, x0, loss='soft_l1', f_scale=5.0).x.reshape(12, 3)


def reconstruct(cams, kp, conf, conf_thr=0.3):
    """kp (V, F, 12, 2) -> 3D joints (F, 12, 3)."""
    Ps = [c.P for c in cams]
    V, F = kp.shape[:2]
    raw = np.full((F, 12, 3), np.nan)
    used_k, used_c = kp.copy(), conf.copy()
    tied = np.zeros(F, bool)
    for f in range(F):
        raw[f], flips, used_k[:, f], used_c[:, f] = triangulate_frame(Ps, kp[:, f], conf[:, f], conf_thr)
        tied[f] = flips.sum() == V / 2
    # Half the views flipped: the mirrored skeleton fits equally well, so follow the nearest
    # unambiguous frame instead.
    anchors = np.nonzero(~tied & np.isfinite(raw).any((1, 2)))[0]
    for f in np.nonzero(tied)[0]:
        if len(anchors) == 0:
            break
        ref = raw[anchors[np.argmin(np.abs(anchors - f))]]
        if np.nanmean(np.linalg.norm(raw[f][FLIP] - ref, axis=1)) < np.nanmean(np.linalg.norm(raw[f] - ref, axis=1)):
            raw[f] = raw[f][FLIP]
            used_k[:, f] = used_k[:, f][:, FLIP]
            used_c[:, f] = used_c[:, f][:, FLIP]
    seg = np.linalg.norm(raw[:, [a for a, _ in LIMB_IDX]] - raw[:, [b for _, b in LIMB_IDX]], axis=2)
    lengths = np.nanmedian(seg, axis=0)
    refined = np.array([refine(Ps, raw[f], used_k[:, f], used_c[:, f], lengths, conf_thr=conf_thr) for f in range(F)])
    # Triangulated joints are the estimate; the bone-length refinement only fills joints that fewer
    # than two views saw. (Refining everything hurt on the human body: the 2D model's joint
    # definitions differ slightly from the skeleton's, so the length prior adds bias, not accuracy.)
    out = np.where(np.isfinite(raw), raw, refined)
    return raw, out, lengths


def gt_joints(scene_desc):
    names = scene_desc['pitcher']['joints']
    J = np.array(scene_desc['pitcher']['pos'])
    return J[:, [names.index(n) for n in NAMES]]


def mpjpe(est, gt):
    """Mean per-joint position error (m) over frames/joints where the estimate exists."""
    d = np.linalg.norm(est - gt, axis=-1)
    return float(np.nanmean(d)), np.nanmean(d, axis=0)
