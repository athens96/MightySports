"""CMU motion capture (ASF skeleton + AMC motion) -> pitcher joints in the field frame.

CMU data is "free for all uses" and may be included in commercial products (not resold as data):
http://mocap.cs.cmu.edu/  Subject 124 trials 1 and 2 are baseball pitches (120 fps).
"""

from pathlib import Path

import numpy as np

from . import field
from .pitcher import JOINTS, ORIGIN

ASF_UNIT_M = 0.0254 / 0.45  # ':units length 0.45' -> inches


def _euler_xyz(deg):
    """Rotation for angles about X, Y, Z (degrees), applied X first: Rz @ Ry @ Rx."""
    x, y, z = np.radians(deg)
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def parse_asf(path):
    """Bones: name -> dict(direction, length, axis, dof, parent)."""
    lines = Path(path).read_text().splitlines()
    bones, cur, section = {}, None, None
    hierarchy = []
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith(':'):
            section = line.split()[0]
            continue
        if section == ':bonedata':
            if line == 'begin':
                cur = {'dof': []}
            elif line == 'end':
                bones[cur['name']] = cur
            else:
                key, *vals = line.split()
                if key == 'name':
                    cur['name'] = vals[0]
                elif key == 'direction':
                    cur['direction'] = np.array(vals, float)
                elif key == 'length':
                    cur['length'] = float(vals[0])
                elif key == 'axis':
                    cur['axis'] = np.array(vals[:3], float)
                elif key == 'dof':
                    cur['dof'] = vals
        elif section == ':hierarchy' and line not in ('begin', 'end'):
            parent, *children = line.split()
            hierarchy += [(parent, c) for c in children]
    for parent, child in hierarchy:
        bones[child]['parent'] = parent
    return bones


def parse_amc(path):
    """List of frames: bone name -> list of dof values."""
    frames, cur = [], None
    for raw in Path(path).read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or line.startswith(':'):
            continue
        if line.isdigit():
            cur = {}
            frames.append(cur)
        else:
            name, *vals = line.split()
            cur[name] = [float(v) for v in vals]
    return frames


def forward_kinematics(bones, frame):
    """Bone end positions (ASF units, CMU axes: Y up) for one AMC frame; 'root' is the root position."""
    root = frame['root']
    pos = {'root': np.array(root[:3])}
    rot = {'root': _euler_xyz(root[3:6])}
    order = []

    def visit(name):
        for child, b in bones.items():
            if b.get('parent') == name:
                order.append(child)
                visit(child)
    visit('root')
    for name in order:
        b = bones[name]
        C = _euler_xyz(b['axis'])
        angles = {'rx': 0.0, 'ry': 0.0, 'rz': 0.0}
        for d, v in zip(b['dof'], frame.get(name, [])):
            angles[d] = v
        M = _euler_xyz([angles['rx'], angles['ry'], angles['rz']])
        R = rot[b['parent']] @ C @ M @ C.T
        rot[name] = R
        pos[name] = pos[b['parent']] + b['length'] * (R @ b['direction'])
    return pos


# Our joint -> CMU bone whose END is that joint ('root' = root position).
CMU_JOINT = {'pelvis': 'root', 'r_hip': 'rhipjoint', 'r_knee': 'rfemur', 'r_ankle': 'rtibia',
             'l_hip': 'lhipjoint', 'l_knee': 'lfemur', 'l_ankle': 'ltibia', 'neck': 'thorax', 'head': 'upperneck',
             'r_shoulder': 'rclavicle', 'r_elbow': 'rhumerus', 'r_wrist': 'rradius',
             'l_shoulder': 'lclavicle', 'l_elbow': 'lhumerus', 'l_wrist': 'lradius'}


def load_cmu(asf, amc, fps=120.0):
    """(times, joints (N, 15, 3) in meters, CMU axes converted to z-up)."""
    bones = parse_asf(asf)
    frames = parse_amc(amc)
    out = np.zeros((len(frames), len(JOINTS), 3))
    for i, fr in enumerate(frames):
        p = forward_kinematics(bones, fr)
        for j, name in enumerate(JOINTS):
            x, y, z = p[CMU_JOINT[name]]
            out[i, j] = (x, -z, y)  # CMU Y-up -> Z-up (right-handed)
    return np.arange(len(frames)) / fps, out * ASF_UNIT_M


def throwing_side(joints, fps):
    """'r' or 'l': the wrist that reaches the higher peak speed."""
    sp = {s: np.linalg.norm(np.diff(joints[:, JOINTS.index(f'{s}_wrist')], axis=0), axis=1).max() * fps for s in 'rl'}
    return max(sp, key=sp.get)


def mirror(joints):
    """Left-right mirror (x -> -x in a frame where the throw goes along y) with labels swapped."""
    out = joints.copy()
    out[..., 0] *= -1
    swap = [JOINTS.index(n.replace('l_', 'X').replace('r_', 'l_').replace('X', 'r_')) for n in JOINTS]
    return out[:, swap]


def to_field(times, joints, fps, release_lead=0.0):
    """Place a pitch on the mound as a right-handed pitcher; t = 0 at release.

    Release = peak throwing-wrist speed (+ release_lead). The throw direction (horizontal wrist
    velocity at release) becomes -y; the pivot foot at the start of the clip is put on the rubber.
    """
    side = throwing_side(joints, fps)
    w = joints[:, JOINTS.index(f'{side}_wrist')]
    speed = np.linalg.norm(np.diff(w, axis=0), axis=1) * fps
    i_rel = int(np.argmax(speed)) + 1
    t = times - times[i_rel] - release_lead

    d = w[i_rel] - w[i_rel - 2]
    d[2] = 0
    d /= np.linalg.norm(d)
    yaw = np.arctan2(d[0], d[1])  # rotate travel direction onto -y
    a = np.pi - yaw
    Rz = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
    j = joints @ Rz.T
    if side == 'l':
        j = mirror(j)
    pivot = j[0, JOINTS.index('r_ankle')]
    ground = min(j[:, JOINTS.index('r_ankle'), 2].min(), j[:, JOINTS.index('l_ankle'), 2].min())
    shift = ORIGIN - np.array([pivot[0], pivot[1], ground - 0.08])
    return t, j + shift, side


def summary(t, joints):
    J = {n: i for i, n in enumerate(JOINTS)}
    height = np.linalg.norm(joints[:, J['head']] - (joints[:, J['l_ankle']] + joints[:, J['r_ankle']]) / 2, axis=1).max()
    stride = joints[np.argmin(np.abs(t)), J['l_ankle'], 1]
    return {'duration_s': float(t[-1] - t[0]), 't_start': float(t[0]), 'approx_height_m': float(height + 0.12),
            'stride_foot_y_at_release': float(stride), 'rubber_y': field.RUBBER_Y}


class Motion:
    """A captured delivery retargeted onto a character: bone directions from the mocap, bone lengths
    from the character (so the rendered skeleton is exactly the ground truth). t = 0 at release."""

    def __init__(self, t, joints, lengths):
        J = {n: i for i, n in enumerate(JOINTS)}
        from .pitcher import BONES
        self.t, self.bones, self.lengths = t, BONES, lengths
        mocap_leg = np.mean([np.linalg.norm(joints[:, J[f'{s}_hip']] - joints[:, J[f'{s}_knee']], axis=1).mean()
                             + np.linalg.norm(joints[:, J[f'{s}_knee']] - joints[:, J[f'{s}_ankle']], axis=1).mean()
                             for s in 'lr'])
        char_leg = np.mean([lengths[(f'{s}_hip', f'{s}_knee')] + lengths[(f'{s}_knee', f'{s}_ankle')] for s in 'lr'])
        self.scale = char_leg / mocap_leg
        self.pelvis = ORIGIN + (joints[:, J['pelvis']] - ORIGIN) * self.scale
        self.dirs = {}
        for a, b in BONES:
            d = joints[:, J[b]] - joints[:, J[a]]
            self.dirs[(a, b)] = d / np.linalg.norm(d, axis=1, keepdims=True)
        # Put the lowest ankle of the clip at ankle height above the mound top.
        lowest = self._fk(np.arange(len(t)))[:, [J['l_ankle'], J['r_ankle']], 2].min()
        self.pelvis[:, 2] += ORIGIN[2] + 0.10 - lowest

    def _fk(self, idx_or_times, interp=False):
        J = {n: i for i, n in enumerate(JOINTS)}
        if interp:
            times = np.clip(idx_or_times, self.t[0], self.t[-1])
            pelvis = np.stack([np.interp(times, self.t, self.pelvis[:, k]) for k in range(3)], 1)
            dirs = {k: np.stack([np.interp(times, self.t, v[:, c]) for c in range(3)], 1) for k, v in self.dirs.items()}
            dirs = {k: v / np.linalg.norm(v, axis=1, keepdims=True) for k, v in dirs.items()}
        else:
            pelvis, dirs = self.pelvis[idx_or_times], {k: v[idx_or_times] for k, v in self.dirs.items()}
        out = np.zeros((len(pelvis), len(JOINTS), 3))
        out[:, J['pelvis']] = pelvis
        for a, b in self.bones:
            out[:, J[b]] = out[:, J[a]] + self.lengths[(a, b)] * dirs[(a, b)]
        return out

    def joints_at(self, times):
        return self._fk(np.atleast_1d(np.asarray(times, float)), interp=True)


def load_motion(asf, amc, lengths, fps=120.0):
    t, j = load_cmu(asf, amc, fps)
    tf, jf, _ = to_field(t, j, fps)
    return Motion(tf, jf, lengths)
