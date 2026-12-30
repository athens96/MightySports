"""Rest-pose joints of the Human Base Meshes body, for rigging it with the pitcher skeleton.

RTMPose on an orthographic front render gives each joint's (x, z); the depth y is the centroid of
the body's vertices around that point. Pelvis/neck/head (no COCO keypoint) are derived.
"""

import json
from pathlib import Path

import cv2
import numpy as np

from .pitcher import JOINTS

COCO = {'nose': 0, 'l_ear': 3, 'r_ear': 4, 'l_shoulder': 5, 'r_shoulder': 6, 'l_elbow': 7, 'r_elbow': 8,
        'l_wrist': 9, 'r_wrist': 10, 'l_hip': 11, 'r_hip': 12, 'l_knee': 13, 'r_knee': 14, 'l_ankle': 15, 'r_ankle': 16}


def estimate_rest_joints(body_dir, model=None):
    body_dir = Path(body_dir)
    meta = json.loads((body_dir / 'body_front.json').read_text())
    verts = np.load(body_dir / 'body_verts.npy')
    img = cv2.imread(str(body_dir / 'body_front.png'))
    if model is None:
        from rtmlib import Body
        model = Body(mode='performance', backend='onnxruntime', device='cpu')
    people, scores = model(img)
    k = people[int(np.argmax([s.mean() for s in scores]))]

    def to_xz(uv):
        return (uv[0] - meta['u0']) / meta['px_per_m'], meta['z_center'] - (uv[1] - meta['v0']) / meta['px_per_m']

    def depth(x, z, r=0.04):
        near = np.hypot(verts[:, 0] - x, verts[:, 2] - z) < r
        return float(verts[near, 1].mean()) if near.any() else 0.0

    p = {}
    for name, idx in COCO.items():
        x, z = to_xz(k[idx])
        p[name] = np.array([x, depth(x, z), z])
    out = {n: p[n] for n in ('l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist',
                             'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle')}
    out['pelvis'] = (p['l_hip'] + p['r_hip']) / 2
    out['neck'] = (p['l_shoulder'] + p['r_shoulder']) / 2 + np.array([0, 0, 0.03])
    ears = (p['l_ear'] + p['r_ear']) / 2
    out['head'] = np.array([ears[0], depth(ears[0], ears[2], 0.06), ears[2]])
    joints = np.array([out[n] for n in JOINTS])
    (body_dir / 'rest_joints.json').write_text(json.dumps({n: out[n].round(4).tolist() for n in JOINTS}, indent=1))
    return joints


def load_rest_joints(body_dir):
    d = json.loads((Path(body_dir) / 'rest_joints.json').read_text())
    return np.array([d[n] for n in JOINTS])


def bone_lengths(rest, bones):
    J = {n: i for i, n in enumerate(JOINTS)}
    return {(a, b): float(np.linalg.norm(rest[J[b]] - rest[J[a]])) for a, b in bones}
