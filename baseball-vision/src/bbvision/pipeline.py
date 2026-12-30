"""End-to-end ball pipeline on a rendered run: images -> detections -> 3D track -> physics fit -> metrics."""

import json
from pathlib import Path

import cv2
import numpy as np

from . import detect, evaluate, reconstruct, scene


def load_frames(run, cam_name):
    files = sorted((Path(run) / 'render' / cam_name).glob('*.png'))
    return [int(f.stem) for f in files], files


def detect_run(run, cams, bg_stride=3):
    """candidates[frame][cam_index] = list of (u, v)."""
    per_cam = []
    for cam in cams:
        idx, files = load_frames(run, cam.name)
        bg = detect.background([cv2.imread(str(f)) for f in files[::bg_stride]])
        cands = {}
        for i, f in zip(idx, files):
            cands[i] = detect.detect(cv2.imread(str(f)), bg)
        per_cam.append(cands)
    frames = sorted(set().union(*[c.keys() for c in per_cam]))
    return {i: [[(c.u, c.v) for c in per_cam[k].get(i, [])] for k in range(len(cams))] for i in frames}


def triangulate_frames(cams, candidates, threshold_px=3.0):
    track = []
    for i in sorted(candidates):
        res = reconstruct.triangulate_ransac(cams, candidates[i], threshold_px)
        if res is not None:
            X, inliers = res
            track.append((i, X, inliers))
    return track


def find_flight(track, times, min_speed=20.0, max_gap=3, fit_tol=0.01):
    """The free-flight part of a 3D track: from release (or first sighting) to the mitt.

    1. Longest run of points moving fast toward home (gaps up to `max_gap` frames).
    2. Drop isolated outliers against a cubic in time (drag and Magnus make it non-quadratic).
    3. Trim the start until the cubic fits within `fit_tol` m: before release the ball follows the
       hand's arc, which leaves the smooth ballistic curve.
    """
    if len(track) < 6:
        return []
    f = np.array([tr[0] for tr in track])
    t = np.array([times[i] for i in f])
    X = np.array([tr[1] for tr in track])
    v = np.diff(X, axis=0) / np.diff(t)[:, None]
    fast = (np.linalg.norm(v, axis=1) > min_speed) & (v[:, 1] < -0.5 * min_speed)
    best, cur = (0, 0), None
    for k in range(len(fast)):
        if fast[k] and cur is not None and f[k] - f[cur[1]] <= max_gap:
            cur = (cur[0], k + 1)
        elif fast[k]:
            cur = (k, k + 1)
        else:
            continue
        if cur[1] - cur[0] > best[1] - best[0]:
            best = cur
    seg = np.arange(best[0], best[1] + 1)
    if len(seg) < 6:
        return []

    def cubic_resid(idx):
        coeff = [np.polyfit(t[idx], X[idx, d], 3) for d in range(3)]
        return np.linalg.norm(X[idx] - np.stack([np.polyval(c, t[idx]) for c in coeff], 1), axis=1)

    keep = np.ones(len(seg), bool)
    for _ in range(3):
        r = cubic_resid(seg[keep])
        bad = np.zeros(len(seg), bool)
        bad[np.nonzero(keep)[0][r > max(0.05, 4 * np.median(r))]] = True
        keep &= ~bad
    seg = seg[keep]
    start = 0
    while len(seg) - start > 8 and cubic_resid(seg[start:])[:3].max() > fit_tol:
        start += 1
    seg = seg[start:]

    flight = [track[seg[0]]]
    for a, b in zip(seg, seg[1:]):
        if np.linalg.norm(X[b] - X[a]) < 0.02 * (f[b] - f[a]):
            break  # ball stopped in the mitt
        flight.append(track[b])
    return flight


def build_track(cams, candidates, times, threshold_px=3.0):
    """Per-frame RANSAC triangulation, then the free-flight segment as (frame, t, X, inliers)."""
    flight = find_flight(triangulate_frames(cams, candidates, threshold_px), times)
    return [(i, times[i], X, inl) for i, X, inl in flight]


def run_pipeline(run_dir):
    run = Path(run_dir)
    s = scene.load(run)
    cams = scene.cameras(s)
    times = s['ball']['t']
    candidates = detect_run(run, cams)
    track = build_track(cams, candidates, times)
    obs = [(t, k, uv) for _, t, _, inl in track for k, uv in inl.items()]
    fit = reconstruct.fit_trajectory(cams, obs, init_points=([tr[1] for tr in track], [tr[2] for tr in track]))
    metrics = evaluate.compare(fit, s)

    gt_in_flight = int(np.sum(s['ball']['in_flight']))
    det_hits = 0
    gt_pos = np.array(s['ball']['pos'])
    for i, c in candidates.items():
        if not s['ball']['released'][i]:
            continue
        for k, cam in enumerate(cams):
            uv = cam.project(gt_pos[i])[0][0]
            if any(np.hypot(u - uv[0], v - uv[1]) < 3 for u, v in c[k]):
                det_hits += 1
    metrics.update({
        'frames_in_flight_gt': gt_in_flight,
        'frames_tracked': len(track),
        'detection_recall': det_hits / (len(cams) * int(np.sum(s['ball']['released']))),
        'false_candidates_per_frame': float(np.mean([sum(len(c) for c in cs) for cs in candidates.values()])) - len(cams),
    })
    out = run / 'result'
    out.mkdir(exist_ok=True)
    (out / 'metrics.json').write_text(json.dumps(metrics, indent=1))
    (out / 'fit.json').write_text(json.dumps({'t_ref': fit.t_ref, 'pos': fit.pos.tolist(), 'vel': fit.vel.tolist(),
                                              'spin': fit.spin.tolist(), 'rms_px': fit.rms_px}, indent=1))
    (out / 'track.json').write_text(json.dumps([{'frame': i, 't': t, 'X': X.tolist(),
                                                 'views': {cams[k].name: list(uv) for k, uv in inl.items()}}
                                                for i, t, X, inl in track], indent=1))
    return fit, track, candidates, metrics
