"""Check the baseball simulator on public Statcast-derived entries at the plate."""
from __future__ import annotations

from dataclasses import replace, dataclass
from itertools import groupby
import math
import sys

import numpy as np

from common import BASEBALL, HERE, OUT, CACHE, guard, load, save, file_hash
from diamond_pitch import address, companion, CODES, measured, THROWS

BB = BASEBALL.parent/"src"/"bbvision"
sys.path.insert(0, str(BB.parent))
from bbvision import field, physics, pitches

ARMS = ("bare", "catalog", "rate", "axis")
MODS = [BB/name for name in ("__init__.py", "field.py", "pitches.py", "physics.py")]
NUMS = ("release_pos_x", "release_pos_y", "release_pos_z", "vx0", "vy0", "vz0")
BAND = field.PLATE_FRONT_Y
ORIGIN = 50 * field.FT
DU = 100


@dataclass(frozen=True)
class Observed:
    # In particular, neither accelerations nor the target in X and Z are model inputs.
    position: np.ndarray
    velocity: np.ndarray
    hand: str
    code: str
    rpm: float
    axis: float


def vectors(row):
    items = np.array([float(row[k]) for k in NUMS])*field.FT
    if (not np.all(np.isfinite(items)) or not items[1] > ORIGIN > BAND or
            items[4] >= 0 or not field.FT > 0):
        raise ValueError("unexpected Statcast axes")
    return items[:3], items[3:]


def observed(row):
    q, v = vectors(row)
    return Observed(q, v, row["p_throws"], row["pitch_type"],
                    float(row["release_spin_rate"]), float(row["spin_axis"]))


def spin_vector(obs, arm):
    if arm == "bare":
        return np.zeros(3)
    if arm not in ARMS or obs.hand not in THROWS:
        raise ValueError("unknown simulation")
    spec = pitches.CATALOG[obs.code]
    direction = spec.break_dir_deg if obs.hand == "R" else 180 - spec.break_dir_deg
    if arm == "axis":
        direction = obs.axis - 90
    spec = replace(spec, spin_rpm=spec.spin_rpm if arm == "catalog" else obs.rpm,
                   break_dir_deg=direction)
    return pitches.spin_vector(spec, obs.velocity)


def forward(obs, arm, hz=250):
    if type(hz) is not int or hz < 100:
        raise ValueError("bad integration step")
    # Arbitrary X and Z at the 50 ft plane. Only differences are used.
    times = np.arange(-int(.12*hz), math.ceil(.8*hz)+1, dtype=float)/hz
    pos = physics.positions_at([0, ORIGIN, 0], obs.velocity, spin_vector(obs, arm),
                               times, dt=1/hz)
    if not np.all(np.diff(pos[:, 1]) < 0):
        raise ValueError("forward trajectory turned")
    traj = physics.Trajectory(times, pos, None)
    t0, start = traj.crossing(obs.position[1])
    t1, end = traj.crossing(BAND)
    if not t0 < 0 < t1 or not np.all(np.isfinite(start+end)):
        raise ValueError("missing crossing")
    return (obs.position + end - start)[[0, 2]], t1 - t0


def clock(speed, acc, plane):
    # Solve 0.5*a*t^2 + speed*t + (50ft-plane) = 0 on the decreasing branch.
    if speed >= 0:
        raise ValueError("wrong direction")
    disc = speed*speed - 2*acc*(ORIGIN-plane)
    if disc <= 0:
        raise ValueError("no decreasing crossing")
    return 2*(ORIGIN-plane)/(-speed + math.sqrt(disc))


def companion_check(row):
    p, v = vectors(row)
    a = np.array([float(row[k]) for k in ("ax", "ay", "az")])*field.FT
    t0 = clock(v[1], a[1], p[1])
    t1 = clock(v[1], a[1], BAND)
    estimate = p + (t1-t0)*(v + 0.5*(t0+t1)*a)
    if not t0 < 0 < t1 or not np.isfinite(estimate).all() or abs(estimate[1]-BAND) > 1e-6:
        raise ValueError("diagnostic plane")
    return estimate[[0, 2]], float(t1-t0)


def reference(row):
    return np.array([float(row["plate_x"]), float(row["plate_z"])])*field.FT


def sample(row, seq):
    result = {}
    if measured(row):
        obs = observed(row)
        for arm in ARMS:
            point, seconds = forward(obs, arm)
            result[arm] = [point.tolist(), seconds]
            if seq % 300 == 0:
                other, time = forward(obs, arm, 2000)
                result[arm].extend([float(np.linalg.norm(other-point))*DU, abs(seconds-time)*1000])
    return dict(key=list(address(row)), results=result)



def outputs(records, digest):
    keys = []
    for game, bunch in groupby(enumerate(records), key=lambda p: address(p[1])[0]):
        throwers = list(bunch)
        dst = CACHE/"pitchsim"/(str(game)+".json")
        if not dst.is_file():
            values = [sample(r, ix) for ix, r in throwers]
            save(dst, dict(guard=digest, pitches=values))
        data = load(dst)
        if data["guard"] != digest or len(throwers) != len(data["pitches"]):
            raise ValueError("stale pitch predictions")
        for (_,r), v in zip(throwers, data["pitches"], strict=True):
            if list(address(r)) != v["key"] or set(v["results"]) != (set(ARMS) if measured(r) else set()):
                raise ValueError("prediction keyed to another pitch")
        keys.append(dict(game=game, size=len(throwers), sha256=file_hash(dst)))
        print(game, len(keys), len(throwers), flush=True)
    if len(keys) != 81 or len({d["game"] for d in keys}) != 81:
        raise ValueError("order or games")
    save(OUT/"diamond-throws.json", dict(guard=digest, files=keys))


def model_tag():
    return guard("diamond-launch", [*MODS, HERE/"diamond_pitch.py", HERE/"diamond_flight.py",
                 HERE/"DIAMOND_FLIGHT.md"])


def check(records):
    info = load(OUT/"diamond-throws.json")
    if info["guard"] != model_tag() or len(info["files"]) != 81:
        raise ValueError("missing pitch simulations")
    for (game, batch), index in zip(groupby(records, key=lambda r: address(r)[0]), info["files"], strict=True):
        source = CACHE/"pitchsim"/(str(game)+".json")
        if index["game"] != game or file_hash(source) != index["sha256"]:
            raise ValueError("prediction checksum")
        for r, out in zip(batch, load(source)["pitches"], strict=True):
            if list(address(r)) != out["key"]:
                raise ValueError("prediction key")
            yield r, out["results"]


if __name__ == "__main__":
    if set(pitches.CATALOG) != set(CODES) or abs(BAND - 17*0.0254) > 1e-12:
        raise ValueError("pitch catalog or measurement plane changed")
    outputs(companion(), model_tag())
