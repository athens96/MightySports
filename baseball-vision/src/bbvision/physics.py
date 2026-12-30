"""Pitched-ball flight: gravity + drag + Magnus force, integrated with RK4.

Lift model follows Sawicki-Hubbard-Stronge / Nathan: C_L depends on the spin factor
S = r*|w_perp|/|v|. Spin is held constant during flight (decay over 0.5 s is negligible).
"""

from dataclasses import dataclass

import numpy as np

from . import field

AREA = np.pi * field.BALL_RADIUS**2
DRAG_COEFF = 0.35


def lift_coeff(spin_factor):
    s = np.asarray(spin_factor, dtype=float)
    return np.where(s < 0.1, 1.5 * s, 0.09 + 0.6 * s)


def acceleration(vel, spin, drag_coeff=DRAG_COEFF):
    """Acceleration (m/s^2) for velocity `vel` (m/s) and spin vector `spin` (rad/s)."""
    speed = np.linalg.norm(vel)
    k = 0.5 * field.AIR_DENSITY * AREA / field.BALL_MASS
    acc = np.array([0.0, 0.0, -field.GRAVITY]) - k * drag_coeff * speed * vel
    w_cross_v = np.cross(spin, vel)
    w_perp = np.linalg.norm(w_cross_v) / speed  # spin component transverse to velocity
    if w_perp > 0:
        cl = lift_coeff(field.BALL_RADIUS * w_perp / speed)
        acc = acc + k * cl * speed**2 * w_cross_v / np.linalg.norm(w_cross_v)
    return acc


@dataclass
class Trajectory:
    t: np.ndarray    # (N,) seconds since release
    pos: np.ndarray  # (N, 3) meters, field frame
    vel: np.ndarray  # (N, 3) m/s

    def at(self, times):
        """Linearly interpolated position at arbitrary times (dense RK4 steps keep this exact enough)."""
        times = np.atleast_1d(times)
        return np.stack([np.interp(times, self.t, self.pos[:, i]) for i in range(3)], axis=1)

    def crossing(self, y_plane):
        """(time, position) where the ball crosses the plane y = y_plane while moving toward home."""
        idx = np.nonzero(self.pos[:-1, 1] >= y_plane)[0]
        idx = idx[self.pos[idx + 1, 1] < y_plane]
        if len(idx) == 0:
            raise ValueError(f'trajectory never crosses y={y_plane}')
        i = idx[0]
        f = (self.pos[i, 1] - y_plane) / (self.pos[i, 1] - self.pos[i + 1, 1])
        return self.t[i] + f * (self.t[i + 1] - self.t[i]), self.pos[i] + f * (self.pos[i + 1] - self.pos[i])


def positions_at(pos0, vel0, spin, times, dt=1 / 2000, drag_coeff=DRAG_COEFF):
    """Positions at `times` (seconds after the state (pos0, vel0); may be negative) - fast scalar RK4.

    Same model as `acceleration`, written with floats because trajectory fitting calls it thousands of times.
    """
    times = np.asarray(times, float)
    k = 0.5 * field.AIR_DENSITY * AREA / field.BALL_MASS
    g, r = field.GRAVITY, field.BALL_RADIUS
    wx, wy, wz = (float(s) for s in spin)

    def acc(vx, vy, vz):
        sp = (vx * vx + vy * vy + vz * vz) ** 0.5
        ax, ay, az = -k * drag_coeff * sp * vx, -k * drag_coeff * sp * vy, -g - k * drag_coeff * sp * vz
        cx, cy, cz = wy * vz - wz * vy, wz * vx - wx * vz, wx * vy - wy * vx
        cn = (cx * cx + cy * cy + cz * cz) ** 0.5
        if cn > 0:
            s = r * cn / sp / sp
            cl = 1.5 * s if s < 0.1 else 0.09 + 0.6 * s
            f = k * cl * sp * sp / cn
            ax, ay, az = ax + f * cx, ay + f * cy, az + f * cz
        return ax, ay, az

    out = np.empty((len(times), 3))
    for sign in (1.0, -1.0):
        sel = np.nonzero(times >= 0)[0] if sign > 0 else np.nonzero(times < 0)[0]
        if len(sel) == 0:
            continue
        order = sel[np.argsort(sign * times[sel])]
        h = sign * dt
        px, py, pz = (float(c) for c in pos0)
        vx, vy, vz = (float(c) for c in vel0)
        t, j = 0.0, 0
        prev = (0.0, px, py, pz)
        while j < len(order):
            target = abs(times[order[j]])
            while abs(t) + 1e-12 < target:
                a1 = acc(vx, vy, vz)
                a2 = acc(vx + 0.5 * h * a1[0], vy + 0.5 * h * a1[1], vz + 0.5 * h * a1[2])
                a3 = acc(vx + 0.5 * h * a2[0], vy + 0.5 * h * a2[1], vz + 0.5 * h * a2[2])
                a4 = acc(vx + h * a3[0], vy + h * a3[1], vz + h * a3[2])
                prev = (abs(t), px, py, pz)
                px += h * (vx + h / 6 * (a1[0] + a2[0] + a3[0]))
                py += h * (vy + h / 6 * (a1[1] + a2[1] + a3[1]))
                pz += h * (vz + h / 6 * (a1[2] + a2[2] + a3[2]))
                vx += h / 6 * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0])
                vy += h / 6 * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1])
                vz += h / 6 * (a1[2] + 2 * a2[2] + 2 * a3[2] + a4[2])
                t += h
            # cubic-accurate enough: linear interpolation inside one 0.5 ms step
            span = abs(t) - prev[0]
            f = 1.0 if span <= 0 else (target - prev[0]) / span
            out[order[j]] = [prev[1] + f * (px - prev[1]), prev[2] + f * (py - prev[2]), prev[3] + f * (pz - prev[3])]
            j += 1
    return out


def simulate(pos0, vel0, spin, dt=1 / 2000, y_end=field.CATCH_Y, t_max=2.0, drag_coeff=DRAG_COEFF):
    """Integrate from release until the ball reaches y = y_end (catcher's mitt)."""
    p, v = np.asarray(pos0, float), np.asarray(vel0, float)
    spin = np.asarray(spin, float)
    ts, ps, vs = [0.0], [p.copy()], [v.copy()]
    t = 0.0
    f = lambda vel: acceleration(vel, spin, drag_coeff)  # noqa: E731
    while p[1] > y_end and t < t_max:
        k1v, k1p = f(v), v
        k2v, k2p = f(v + 0.5 * dt * k1v), v + 0.5 * dt * k1v
        k3v, k3p = f(v + 0.5 * dt * k2v), v + 0.5 * dt * k2v
        k4v, k4p = f(v + dt * k3v), v + dt * k3v
        p = p + dt / 6 * (k1p + 2 * k2p + 2 * k3p + k4p)
        v = v + dt / 6 * (k1v + 2 * k2v + 2 * k3v + k4v)
        t += dt
        ts.append(t)
        ps.append(p.copy())
        vs.append(v.copy())
    return Trajectory(np.array(ts), np.array(ps), np.array(vs))
