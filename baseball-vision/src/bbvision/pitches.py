"""Pitch catalog for a right-handed pitcher and pitch generation.

A pitch is defined like Statcast describes it: release speed, spin rate, spin efficiency
(share of spin that is transverse to the velocity and therefore produces Magnus force) and the
direction that force pushes the ball, seen from the catcher (0 deg = +x / 1B side, 90 deg = up).
"""

from dataclasses import asdict, dataclass

import numpy as np
from scipy.optimize import least_squares

from . import field, physics

KMH = 1 / 3.6
RPM = 2 * np.pi / 60


@dataclass(frozen=True)
class PitchSpec:
    name: str
    code: str              # Statcast pitch_type code
    speed_kmh: float       # release speed
    spin_rpm: float
    efficiency: float      # transverse share of total spin, 0..1
    break_dir_deg: float   # Magnus force direction in the catcher's view
    target: tuple = (0.0, 0.78)  # (x, z) where the ball should cross the front of the plate


# RHP, league-typical values. Movement checks live in tests/test_pitches.py.
CATALOG = {
    'FF': PitchSpec('4-seam fastball', 'FF', 152, 2300, 0.92, 115),
    'SI': PitchSpec('Sinker', 'SI', 150, 2150, 0.90, 150),
    'SL': PitchSpec('Slider', 'SL', 137, 2450, 0.20, 10),
    'CU': PitchSpec('Curveball', 'CU', 127, 2550, 0.55, 300),
    'CH': PitchSpec('Changeup', 'CH', 137, 1750, 0.90, 160),
    'FS': PitchSpec('Splitter', 'FS', 138, 1350, 0.70, 170),
}

# RHP release point (Statcast-like: ~1.8 ft to the 3B side, 5.9 ft high, 6.4 ft extension).
RELEASE = np.array([-0.55, field.RUBBER_Y - 1.95, 1.80])


def spin_vector(spec, vel):
    """Spin (rad/s): transverse part chosen so that spin x v points along break_dir, rest is gyro."""
    v_hat = vel / np.linalg.norm(vel)
    a = np.radians(spec.break_dir_deg)
    d = np.array([np.cos(a), 0.0, np.sin(a)])
    d = d - v_hat * (d @ v_hat)
    d /= np.linalg.norm(d)
    w = spec.spin_rpm * RPM
    transverse = np.cross(v_hat, d)  # (v x d) x v = d for d perpendicular to v
    return w * (spec.efficiency * transverse + np.sqrt(1 - spec.efficiency**2) * v_hat)


def launch_velocity(speed, yaw, elevation):
    """Velocity toward home: yaw > 0 aims to +x, elevation > 0 aims up."""
    return speed * np.array([np.sin(yaw) * np.cos(elevation), -np.cos(yaw) * np.cos(elevation), np.sin(elevation)])


@dataclass
class Pitch:
    spec: PitchSpec
    release: np.ndarray
    vel0: np.ndarray
    spin: np.ndarray
    traj: physics.Trajectory

    def plate_crossing(self):
        return self.traj.crossing(field.PLATE_FRONT_Y)

    def movement(self):
        """Induced movement at the front of the plate vs. the same launch without spin (HB, IVB) in meters."""
        spinless = physics.simulate(self.release, self.vel0, np.zeros(3))
        _, p = self.plate_crossing()
        _, q = spinless.crossing(field.PLATE_FRONT_Y)
        return p[0] - q[0], p[2] - q[2]

    def summary(self):
        t_plate, p_plate = self.plate_crossing()
        hb, ivb = self.movement()
        return {
            'pitch': self.spec.code,
            'speed_kmh': float(np.linalg.norm(self.vel0) * 3.6),
            'spin_rpm': float(np.linalg.norm(self.spin) / RPM),
            'flight_time_s': float(t_plate),
            'plate_x': float(p_plate[0]),
            'plate_z': float(p_plate[2]),
            'hb_in': float(hb / field.INCH),
            'ivb_in': float(ivb / field.INCH),
        }


def generate(spec, release=RELEASE, target=None):
    """Find the launch angles that put the pitch on `target` at the front of the plate."""
    release = np.asarray(release, float)
    target = np.asarray(spec.target if target is None else target, float)
    speed = spec.speed_kmh * KMH

    def simulate(angles):
        vel0 = launch_velocity(speed, *angles)
        spin = spin_vector(spec, vel0)
        return vel0, spin, physics.simulate(release, vel0, spin, y_end=field.PLATE_FRONT_Y - 0.05)

    def residual(angles):
        _, p = simulate(angles)[2].crossing(field.PLATE_FRONT_Y)
        return p[[0, 2]] - target

    dy = release[1] - field.PLATE_FRONT_Y
    guess = [np.arctan2(target[0] - release[0], dy), np.arctan2(target[1] - release[2], dy)]
    angles = least_squares(residual, guess, xtol=1e-10, ftol=1e-10).x
    vel0 = launch_velocity(speed, *angles)
    spin = spin_vector(spec, vel0)
    return Pitch(spec, release, vel0, spin, physics.simulate(release, vel0, spin))


def spec_dict(spec):
    return asdict(spec)
