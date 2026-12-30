"""Compare a reconstructed trajectory with simulator ground truth (metrics listed in PLAN.md)."""

import numpy as np

from . import field, physics


def state_at(pos0, vel0, spin, t, h=1e-4):
    p = physics.positions_at(pos0, vel0, spin, [t - h, t, t + h])
    return p[1], (p[2] - p[0]) / (2 * h)


def pitch_metrics(pos, vel, spin):
    """Speed, transverse spin, plate crossing and induced movement for a state (pos, vel) + spin."""
    v_hat = vel / np.linalg.norm(vel)
    spin_t = spin - v_hat * (spin @ v_hat)
    with_spin = physics.simulate(pos, vel, spin, y_end=field.PLATE_FRONT_Y - 0.05)
    no_spin = physics.simulate(pos, vel, np.zeros(3), y_end=field.PLATE_FRONT_Y - 0.05)
    _, p = with_spin.crossing(field.PLATE_FRONT_Y)
    _, q = no_spin.crossing(field.PLATE_FRONT_Y)
    return {
        'speed_kmh': float(np.linalg.norm(vel) * 3.6),
        'spin_t_rpm': float(np.linalg.norm(spin_t) * 60 / (2 * np.pi)),
        'plate_x_m': float(p[0]),
        'plate_z_m': float(p[2]),
        'hb_in': float((p[0] - q[0]) / field.INCH),
        'ivb_in': float((p[2] - q[2]) / field.INCH),
    }


def compare(fit, scene_desc):
    """Metrics of the fit vs ground truth, both taken at the fit's reference time."""
    pitch = scene_desc['pitch']
    release, vel0, spin = (np.array(pitch[k]) for k in ('release', 'vel0', 'spin'))
    b = scene_desc['ball']
    t = np.array(b['t'])
    flight = np.array(b['in_flight'])
    gt_pos = np.array(b['pos'])[flight]
    est_pos = fit.positions(t[flight])
    err = np.linalg.norm(est_pos - gt_pos, axis=1)

    gt_p, gt_v = state_at(release, vel0, spin, fit.t_ref)
    gt = pitch_metrics(gt_p, gt_v, spin)
    est = pitch_metrics(fit.pos, fit.vel, fit.spin)
    out = {
        'pos_rmse_cm': float(np.sqrt((err**2).mean()) * 100),
        'pos_max_cm': float(err.max() * 100),
        'reproj_rms_px': fit.rms_px,
        'n_obs': fit.n_obs,
    }
    for k in gt:
        out[f'gt_{k}'] = gt[k]
        out[f'est_{k}'] = est[k]
        scale = 100 if k.endswith('_m') else 1
        out[f'err_{k.removesuffix("_m") + ("_cm" if k.endswith("_m") else "")}'] = (est[k] - gt[k]) * scale
    return out
