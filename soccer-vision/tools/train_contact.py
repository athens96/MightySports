"""Rebuild the soccer foot-contact model from synthetic scenes only.

uv run tools/train_contact.py -o src/football/foot-contact-v1.json
Training is independent of the example matches, their teams and goal times.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from football.contact import INPUTS, NAME, features, logit


def synthetic(seed, count, slots=4):
    """Random camera elevation, stride, occlusion and crop noise, in metres."""
    rng = np.random.default_rng(seed)
    shape = (count, slots)
    # The last class is a loose ball. Other candidates are bystanders.
    n = rng.integers(1, slots + 1, (count, 1))
    target = np.where(rng.random(count) < 0.42, slots, (rng.random(count) * n[:, 0]).astype(int))
    idx = np.arange(slots)
    kick = idx == target[:, None]
    missing = idx >= n
    angle = rng.uniform(0.10, 0.75, (count, 1))
    height = rng.uniform(1.5, 1.96, shape)
    leg = height * rng.uniform(0.18, 0.28, shape)
    stride = height * rng.uniform(0.07, 0.5, shape)
    rot = rng.uniform(-np.pi, np.pi, shape)
    # Origin is the ball. One foot can be beside or behind it. Hold
    # nearby defenders outside its physical contact radius, not its image.
    r = np.where(kick, rng.uniform(0.075, 0.31, shape), rng.uniform(0.36, 1.6, shape))
    bearing = rng.uniform(0, 2 * np.pi, shape)
    x1, z1 = r * np.cos(bearing), r * np.sin(bearing)
    x2, z2 = x1 + stride * np.cos(rot), z1 + stride * np.sin(rot)
    z2 = np.where((~kick) & (np.hypot(x2, z2) < 0.35), z2 + np.sign(z2) * 0.36, z2)
    elevation = np.where(rng.random(shape) < 0.82, 0.09, rng.uniform(0.1, 0.35, shape))
    ball_h = np.where(
        kick,
        elevation + rng.normal(0, 0.053, shape),
        np.where(rng.random(shape) < 0.8, 0.11, rng.uniform(0.12, 0.85, shape)),
    )
    unit = height * np.cos(angle) * rng.uniform(0.82, 1.13, shape)

    def point(x, z, h):
        return np.stack((x / unit, ((ball_h - h) * np.cos(angle) - z * np.sin(angle)) / unit), axis=-1)

    a = point(x1, z1, elevation)
    b = point(x2, z2, rng.uniform(0.065, 0.24, shape))
    centre = (a + b) * 0.5
    knee1 = a + 0.23 * (centre - a)
    knee2 = b + 0.23 * (centre - b)
    for k in (knee1, knee2):
        k[..., 1] -= leg / height
        k[..., 0] += rng.normal(0, 0.053, shape)
    confidence = rng.uniform(0.23, 1.0, shape)
    jitter = (0.014 + 0.082 * (1 - confidence))[..., None]
    for k in (a, b, knee1, knee2):
        k += rng.normal(0, 1, k.shape) * jitter
    use_b = (b**2).sum(axis=-1) < (a**2).sum(axis=-1)
    ankle = np.where(use_b[..., None], b, a)
    knee = np.where(use_b[..., None], knee2, knee1)
    bottom = centre + rng.normal(0, 0.051, centre.shape)
    bottom[..., 1] = np.maximum(a[..., 1], b[..., 1]) + rng.normal(0.067, 0.046, shape)
    width = np.linalg.norm(a - b, axis=-1)
    x = features(0.0, 0.0, bottom, ankle, knee, width, confidence)
    return x, missing, target


def distribution(scores, mask):
    vals = np.column_stack((np.where(mask, -100.0, scores), np.zeros(len(mask))))
    p = np.exp(vals - vals.max(axis=1, keepdims=True))
    return p / p.sum(axis=1, keepdims=True)


def fit(epochs):
    rng = np.random.default_rng(1906)
    width = 16
    params = [
        rng.normal(0, 0.5, (len(INPUTS), width)),
        np.zeros(width),
        rng.normal(0, 0.35, width),
        np.zeros(1),
    ]
    m = [np.zeros_like(a) for a in params]
    v = [np.zeros_like(a) for a in params]
    batch = 512
    for step in range(1, epochs + 1):
        x, mask, y = synthetic(20261226 + step, batch)
        w, b, out, bias = params
        layer = np.tanh(x @ w + b)
        delta = distribution(layer @ out + bias, mask)
        delta[np.arange(batch), y] -= 1
        delta = delta[:, :-1] / batch
        back = delta[..., None] * out * (1 - layer * layer)
        grads = [
            x.reshape(-1, len(INPUTS)).T @ back.reshape(-1, width),
            back.sum(axis=(0, 1)),
            (layer * delta[..., None]).sum(axis=(0, 1)),
            delta.sum(),
        ]
        for i, a in enumerate(params):
            grad = grads[i] + 0.00001 * a
            m[i] = 0.90 * m[i] + 0.10 * grad
            v[i] = 0.999 * v[i] + 0.001 * grad**2
            a -= 0.017 * (m[i] / (1 - 0.9**step)) / (np.sqrt(v[i] / (1 - 0.999**step)) + 1e-8)
    return params


def main():
    p = argparse.ArgumentParser()
    p.add_argument("-o", "--output", type=Path, required=True)
    p.add_argument("--steps", type=int, default=1800)
    args = p.parse_args()
    params = fit(args.steps)
    x, mask, y = synthetic(8503, 20000)
    scores = distribution(logit(x, params), mask)
    confident = scores[:, :-1].max(axis=1) >= 0.72
    print(
        "synthetic validation only",
        len(y),
        "selected",
        confident.sum(),
        "selected correct",
        np.sum((scores.argmax(axis=1) == y) & confident),
    )
    model = {
        "name": NAME,
        "features": INPUTS,
        "steps": args.steps,
        "training": "synthetic",
        **{k: a.round(8).tolist() for k, a in zip(("w", "b", "v", "c"), params)},
    }
    args.output.write_text(json.dumps(model, indent=2) + "\n")


if __name__ == "__main__":
    main()
