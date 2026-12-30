"""Kinematic right-handed pitcher: 15-joint skeleton animated through the delivery phases.

Key poses are joint positions relative to the rubber (field axes). Between keys each bone's
*direction* is interpolated (PCHIP, then normalized) and joints are rebuilt from the pelvis with
fixed bone lengths, so the skeleton never stretches. The ball sits in the right hand until
release; the pitch is then launched from that hand position, keeping body and ball in sync.
"""

import numpy as np
from scipy.interpolate import PchipInterpolator

from . import field

JOINTS = ['pelvis', 'r_hip', 'r_knee', 'r_ankle', 'l_hip', 'l_knee', 'l_ankle',
          'neck', 'head', 'r_shoulder', 'r_elbow', 'r_wrist', 'l_shoulder', 'l_elbow', 'l_wrist']
J = {name: i for i, name in enumerate(JOINTS)}
BONES = [('pelvis', 'r_hip'), ('r_hip', 'r_knee'), ('r_knee', 'r_ankle'),
         ('pelvis', 'l_hip'), ('l_hip', 'l_knee'), ('l_knee', 'l_ankle'),
         ('pelvis', 'neck'), ('neck', 'head'),
         ('neck', 'r_shoulder'), ('r_shoulder', 'r_elbow'), ('r_elbow', 'r_wrist'),
         ('neck', 'l_shoulder'), ('l_shoulder', 'l_elbow'), ('l_elbow', 'l_wrist')]
LENGTHS = {('pelvis', 'r_hip'): 0.12, ('r_hip', 'r_knee'): 0.46, ('r_knee', 'r_ankle'): 0.45,
           ('pelvis', 'l_hip'): 0.12, ('l_hip', 'l_knee'): 0.46, ('l_knee', 'l_ankle'): 0.45,
           ('pelvis', 'neck'): 0.56, ('neck', 'head'): 0.22,
           ('neck', 'r_shoulder'): 0.20, ('r_shoulder', 'r_elbow'): 0.31, ('r_elbow', 'r_wrist'): 0.28,
           ('neck', 'l_shoulder'): 0.20, ('l_shoulder', 'l_elbow'): 0.31, ('l_elbow', 'l_wrist'): 0.28}
HAND = 0.07  # wrist to ball center along the forearm

# Origin of the key poses: center of the rubber's front edge, on top of the mound.
ORIGIN = np.array([0.0, field.RUBBER_Y + 0.05, field.RUBBER_Z])

# Key poses (time relative to release, joint offsets from ORIGIN in field axes: x = 1B side,
# y = toward 2B (negative = toward home), z = up). A RHP in the stretch faces the 3B side (-x).
KEYS = {
    -1.50: {  # set position, hands together at the chest
        'pelvis': (0.00, -0.02, 0.95), 'r_hip': (0.00, 0.10, 0.95), 'r_knee': (-0.05, 0.08, 0.52),
        'r_ankle': (0.00, 0.05, 0.08), 'l_hip': (0.00, -0.14, 0.95), 'l_knee': (-0.05, -0.27, 0.52),
        'l_ankle': (0.00, -0.35, 0.08), 'neck': (0.02, -0.02, 1.50), 'head': (0.02, -0.04, 1.72),
        'r_shoulder': (0.00, 0.18, 1.45), 'r_elbow': (-0.15, 0.20, 1.18), 'r_wrist': (-0.28, 0.02, 1.25),
        'l_shoulder': (0.00, -0.22, 1.45), 'l_elbow': (-0.15, -0.25, 1.18), 'l_wrist': (-0.28, -0.04, 1.25)},
    -0.80: {  # leg lift
        'pelvis': (0.00, 0.02, 1.00), 'r_hip': (0.00, 0.14, 1.00), 'r_knee': (-0.02, 0.08, 0.55),
        'r_ankle': (0.00, 0.06, 0.08), 'l_hip': (0.00, -0.11, 1.00), 'l_knee': (-0.28, -0.05, 1.30),
        'l_ankle': (-0.08, -0.08, 0.95), 'neck': (0.05, 0.00, 1.55), 'head': (0.05, -0.03, 1.76),
        'r_shoulder': (0.05, 0.20, 1.50), 'r_elbow': (-0.05, 0.18, 1.22), 'r_wrist': (-0.20, 0.00, 1.32),
        'l_shoulder': (0.02, -0.20, 1.50), 'l_elbow': (-0.05, -0.22, 1.22), 'l_wrist': (-0.20, -0.05, 1.32)},
    -0.40: {  # stride, hands break
        'pelvis': (0.00, -0.35, 0.92), 'r_hip': (0.00, -0.23, 0.92), 'r_knee': (-0.10, -0.15, 0.50),
        'r_ankle': (0.00, 0.02, 0.08), 'l_hip': (0.00, -0.47, 0.92), 'l_knee': (-0.15, -0.80, 0.62),
        'l_ankle': (-0.05, -1.05, 0.25), 'neck': (0.00, -0.40, 1.47), 'head': (0.00, -0.45, 1.68),
        'r_shoulder': (0.00, -0.20, 1.44), 'r_elbow': (0.05, 0.05, 1.25), 'r_wrist': (0.05, 0.25, 1.05),
        'l_shoulder': (0.00, -0.60, 1.44), 'l_elbow': (-0.05, -0.88, 1.45), 'l_wrist': (-0.05, -1.10, 1.40)},
    -0.13: {  # front foot plant, hips opening, arm cocked
        'pelvis': (-0.05, -0.85, 0.85), 'r_hip': (-0.13, -0.77, 0.86), 'r_knee': (-0.12, -0.50, 0.40),
        'r_ankle': (-0.05, -0.15, 0.10), 'l_hip': (0.03, -0.93, 0.86), 'l_knee': (0.05, -1.35, 0.42),
        'l_ankle': (0.10, -1.60, -0.02), 'neck': (0.00, -0.82, 1.42), 'head': (-0.02, -0.88, 1.63),
        'r_shoulder': (-0.03, -0.62, 1.40), 'r_elbow': (0.00, -0.35, 1.44), 'r_wrist': (0.00, -0.40, 1.72),
        'l_shoulder': (0.03, -1.02, 1.40), 'l_elbow': (-0.10, -1.25, 1.30), 'l_wrist': (-0.15, -1.15, 1.15)},
    -0.04: {  # maximum external rotation (layback)
        'pelvis': (-0.05, -1.10, 0.83), 'r_hip': (-0.16, -1.07, 0.85), 'r_knee': (-0.16, -0.75, 0.38),
        'r_ankle': (-0.08, -0.30, 0.14), 'l_hip': (0.06, -1.15, 0.85), 'l_knee': (0.07, -1.50, 0.42),
        'l_ankle': (0.10, -1.60, -0.02), 'neck': (-0.06, -1.32, 1.40), 'head': (-0.08, -1.42, 1.58),
        'r_shoulder': (-0.22, -1.25, 1.40), 'r_elbow': (-0.42, -1.22, 1.47), 'r_wrist': (-0.47, -0.98, 1.66),
        'l_shoulder': (0.12, -1.38, 1.38), 'l_elbow': (0.15, -1.62, 1.18), 'l_wrist': (0.08, -1.50, 1.05)},
    0.00: {  # release
        'pelvis': (-0.05, -1.25, 0.82), 'r_hip': (-0.17, -1.25, 0.84), 'r_knee': (-0.18, -0.95, 0.35),
        'r_ankle': (-0.10, -0.40, 0.20), 'l_hip': (0.07, -1.27, 0.84), 'l_knee': (0.08, -1.62, 0.42),
        'l_ankle': (0.10, -1.60, -0.02), 'neck': (-0.08, -1.60, 1.38), 'head': (-0.10, -1.72, 1.55),
        'r_shoulder': (-0.26, -1.55, 1.36), 'r_elbow': (-0.42, -1.80, 1.55), 'r_wrist': (-0.53, -1.98, 1.53),
        'l_shoulder': (0.12, -1.60, 1.36), 'l_elbow': (0.15, -1.75, 1.10), 'l_wrist': (0.05, -1.55, 1.00)},
    0.35: {  # follow-through
        'pelvis': (0.00, -1.45, 0.78), 'r_hip': (-0.12, -1.42, 0.80), 'r_knee': (-0.15, -1.40, 0.50),
        'r_ankle': (-0.20, -1.10, 0.55), 'l_hip': (0.12, -1.48, 0.80), 'l_knee': (0.10, -1.75, 0.38),
        'l_ankle': (0.10, -1.60, -0.02), 'neck': (0.00, -1.85, 1.15), 'head': (0.00, -1.98, 1.28),
        'r_shoulder': (-0.18, -1.80, 1.18), 'r_elbow': (0.05, -1.95, 0.85), 'r_wrist': (0.25, -1.80, 0.65),
        'l_shoulder': (0.18, -1.75, 1.18), 'l_elbow': (0.30, -1.65, 0.90), 'l_wrist': (0.20, -1.50, 0.85)},
    0.70: {  # fielding position
        'pelvis': (0.00, -1.55, 0.85), 'r_hip': (-0.12, -1.55, 0.86), 'r_knee': (-0.25, -1.75, 0.42),
        'r_ankle': (-0.25, -1.55, 0.00), 'l_hip': (0.12, -1.55, 0.86), 'l_knee': (0.20, -1.75, 0.42),
        'l_ankle': (0.20, -1.60, -0.02), 'neck': (0.00, -1.65, 1.40), 'head': (0.00, -1.70, 1.62),
        'r_shoulder': (-0.20, -1.65, 1.38), 'r_elbow': (-0.30, -1.75, 1.10), 'r_wrist': (-0.15, -1.95, 1.00),
        'l_shoulder': (0.20, -1.65, 1.38), 'l_elbow': (0.30, -1.75, 1.10), 'l_wrist': (0.15, -1.95, 1.05)},
}
KEY_TIMES = np.array(sorted(KEYS))


def _key_array():
    return np.array([[KEYS[t][j] for j in JOINTS] for t in KEY_TIMES])  # (K, 15, 3)


def joints_at(times):
    """Joint positions (N, 15, 3) in the field frame; times are clamped to the keyed range."""
    times = np.clip(np.atleast_1d(times), KEY_TIMES[0], KEY_TIMES[-1])
    keys = _key_array()
    pelvis = PchipInterpolator(KEY_TIMES, keys[:, J['pelvis']], axis=0)(times)
    out = np.zeros((len(times), len(JOINTS), 3))
    out[:, J['pelvis']] = pelvis
    for parent, child in BONES:
        d = keys[:, J[child]] - keys[:, J[parent]]
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        di = PchipInterpolator(KEY_TIMES, d, axis=0)(times)
        di /= np.linalg.norm(di, axis=1, keepdims=True)
        out[:, J[child]] = out[:, J[parent]] + LENGTHS[(parent, child)] * di
    return out + ORIGIN


def hand_point(joints):
    """Ball center in the right hand: past the wrist along the forearm."""
    fore = joints[..., J['r_wrist'], :] - joints[..., J['r_elbow'], :]
    fore /= np.linalg.norm(fore, axis=-1, keepdims=True)
    return joints[..., J['r_wrist'], :] + HAND * fore


def release_point():
    return hand_point(joints_at([0.0]))[0]
