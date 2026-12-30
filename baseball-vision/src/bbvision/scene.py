"""Scene description shared by the renderer and the reconstruction pipeline (see docs/DATA_FORMAT.md)."""

import csv
import json
from pathlib import Path

import numpy as np

from . import pitcher, pitches, rig
from .camera import Camera

SCHEMA_VERSION = 1


def frame_times(fps, t_start, t_end):
    n = int(np.floor((t_end - t_start) * fps)) + 1
    return t_start + np.arange(n) / fps


def build(pitch_code='FF', fps=240, cameras=None, pre_s=0.1, post_s=0.15, target=None, with_pitcher=False,
          motion=None, character=None):
    """Ball-only scene, or with_pitcher=True: full delivery (pre_s >= 1.5 s shows the windup); the
    ball rides in the pitcher's hand until release at t = 0.

    motion: object with joints_at(times) (e.g. mocap.Motion); default is the keyframed pitcher.
    character: dict describing a skinned body for the renderer ({'blend', 'object', 'rest_joints'}).
    """
    spec = pitches.CATALOG[pitch_code]
    joints_at = motion.joints_at if motion is not None else pitcher.joints_at
    release = pitcher.hand_point(joints_at([0.0]))[0] if with_pitcher else pitches.RELEASE
    pitch = pitches.generate(spec, release=release, target=target)
    cameras = cameras or rig.default_rig()
    t_catch = float(pitch.traj.t[-1])
    times = frame_times(fps, -pre_s, t_catch + post_s)
    in_flight = (times >= 0) & (times <= t_catch)
    pos = pitch.traj.at(np.clip(times, 0, t_catch))
    desc = {
        'schema_version': SCHEMA_VERSION,
        'fps': fps,
        'frames': len(times),
        't_start': float(times[0]),
        'pitch': {**pitches.spec_dict(spec), 'summary': pitch.summary(),
                  'release': pitch.release.tolist(), 'vel0': pitch.vel0.tolist(), 'spin': pitch.spin.tolist(),
                  't_catch': t_catch},
        'cameras': [c.to_dict() for c in cameras],
        'ball': {'t': times.tolist(), 'pos': pos.tolist(), 'released': (times >= 0).tolist(),
                 'in_flight': in_flight.tolist(), 'visible': (times >= 0).tolist()},
    }
    if with_pitcher:
        joints = joints_at(times)
        held = times < 0
        pos[held] = pitcher.hand_point(joints[held])
        desc['ball']['pos'] = pos.tolist()
        desc['ball']['visible'] = [True] * len(times)
        desc['pitcher'] = {'joints': pitcher.JOINTS, 'bones': pitcher.BONES, 'pos': joints.round(5).tolist()}
        desc['catcher'] = {'mitt': pitch.traj.pos[-1].tolist()}
        if character is not None:
            desc['character'] = character
    return desc


def save(scene, run_dir):
    run_dir = Path(run_dir)
    (run_dir / 'gt').mkdir(parents=True, exist_ok=True)
    (run_dir / 'scene.json').write_text(json.dumps(scene, indent=1))
    b = scene['ball']
    with open(run_dir / 'gt' / 'ball.csv', 'w', newline='') as fp:
        w = csv.writer(fp)
        w.writerow(['frame', 't', 'x', 'y', 'z', 'released', 'in_flight'])
        for i, (t, p, r, f) in enumerate(zip(b['t'], b['pos'], b['released'], b['in_flight'])):
            w.writerow([i, f'{t:.6f}', *(f'{v:.6f}' for v in p), int(r), int(f)])
    if 'pitcher' in scene:
        names = scene['pitcher']['joints']
        with open(run_dir / 'gt' / 'pitcher.csv', 'w', newline='') as fp:
            w = csv.writer(fp)
            w.writerow(['frame', 't'] + [f'{n}_{a}' for n in names for a in 'xyz'])
            for i, (t, js) in enumerate(zip(b['t'], scene['pitcher']['pos'])):
                w.writerow([i, f'{t:.6f}'] + [f'{v:.5f}' for j in js for v in j])
    return run_dir


def load(run_dir):
    return json.loads((Path(run_dir) / 'scene.json').read_text())


def cameras(scene):
    return [Camera.from_dict(c) for c in scene['cameras']]
