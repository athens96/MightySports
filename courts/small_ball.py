"""Measure local colour, texture and isolation around small basketball proposals.

A classifier may pick one of these measured positions, but it does not see any
clock, pixel coordinates, player identity, team, game, or result.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.special import expit

from .detector import Box, nms

_GRID = np.linspace(-1.2, 1.2, 13, dtype=np.float32)
_DISTANCE = np.hypot(_GRID[None, :], _GRID[:, None])
_ZONES = (
    _DISTANCE <= 0.33,
    (_DISTANCE > 0.33) & (_DISTANCE <= 0.63),
    (_DISTANCE > 0.63) & (_DISTANCE <= 1.0),
    (_DISTANCE > 1.0),
)
_SECTORS = np.arctan2(_GRID[:, None], _GRID[None, :])
_AROUND = np.floor((_SECTORS + np.pi) * 4 / np.pi).astype(np.int32) % 8
_WIDTH = 71


def _summarise(points, channels, body):
    """Centre, boundary, in-plane texture and continuity around each ring."""
    n = len(points)
    x, y, d = points.T
    h, w = channels[0].shape
    xx = np.clip(np.rint(x[:, None] + d[:, None] * _GRID), 0, w - 1).astype(np.int32)
    yy = np.clip(np.rint(y[:, None] + d[:, None] * _GRID), 0, h - 1).astype(np.int32)
    features = []
    for channel in channels:
        patch = channel[yy[:, :, None], xx[:, None, :]]
        for m in _ZONES:
            selected = patch[:, m]
            features.extend([selected.mean(axis=1), selected.std(axis=1)])
        interior = patch[:, _DISTANCE < 0.51]
        features.append(interior.max(axis=1))
        features.append(interior.min(axis=1))
        feature = []
        for i in range(8):
            near = patch[:, (_AROUND == i) & (_DISTANCE > 0.11) & (_DISTANCE <= 0.55)]
            far = patch[:, (_AROUND == i) & (_DISTANCE > 0.71) & (_DISTANCE <= 1.15)]
            feature.append(near.mean(axis=1) - far.mean(axis=1))
        feature = np.stack(feature)
        features.extend(
            [
                feature.mean(axis=0),
                feature.std(axis=0),
                feature.min(axis=0),
                feature.max(axis=0),
            ]
        )
    return (
        np.column_stack([d / max(float(body), 1), *features])
        .astype(np.float32, copy=False)
        .reshape(n, -1)
    )


def probes(frame, delta, body, limit=44):
    h, w = frame.shape[:2]
    b, g, r = cv.split(frame.astype(np.float32))
    # Suppress tan hardwood while keeping red seams on darker balls.
    amber = np.minimum((r - g) - np.maximum((g - b) * 0.74, 0), 0.81 * (r - b))
    signal = np.clip(amber - 5, 0, 38)
    points = []
    for diameter in sorted(
        {max(3, min(39, int(body * factor))) | 1 for factor in (0.092, 0.143, 0.205)}
    ):
        size = diameter * 2 + 1
        mean = cv.blur(signal, (diameter, diameter))
        isolation = mean - 1.09 * cv.blur(signal, (size, size))
        peaks = cv.dilate(
            isolation, cv.getStructuringElement(cv.MORPH_RECT, (size, size))
        )
        y, x = np.where((peaks == isolation) & (isolation > 1.78) & (mean > 2.7))
        if not len(x):
            continue
        idx = np.argsort(-isolation[y, x])[:limit]
        points.extend((int(x[j]), int(y[j]), diameter) for j in idx)
    if not points:
        return np.empty((0, 3), np.float32), np.empty((0, _WIDTH), np.float32)
    xyz = np.array(points, np.float32)
    channels = (
        signal,
        g,
        r - b,
        g - b,
        delta if delta is not None else np.zeros((h, w), np.uint8),
    )
    return xyz, _summarise(xyz, channels, body)


def decode_model(data):
    if data.get("version") != 1:
        raise ValueError("지원하지 않는 농구공 모델입니다.")
    out = tuple(np.asarray(data[k], np.float32) for k in ("center", "scale", "a", "b"))
    center, scale, a, b = out
    if not (
        center.shape == scale.shape == (_WIDTH,)
        and 3 <= b.size <= 65
        and a.shape == (_WIDTH + 1, b.size - 1)
        and b.ndim == 1
        and all(np.isfinite(q).all() for q in out)
        and np.all(scale > 0)
    ):
        raise ValueError("농구공 모델의 계수를 확인하세요.")
    return out


@lru_cache(maxsize=1)
def model():
    path = Path(__file__).with_name("small-ball-v1.json")
    return decode_model(json.loads(path.read_text(encoding="utf-8")))


def score(features, weights=None):
    center, scale, a, b = weights or model()
    x = np.clip((features - center) / scale, -6, 6)
    return expit(np.tanh(x @ a[:-1] + a[-1]) @ b[:-1] + b[-1])


def classify(frame, delta, body):
    points, features = probes(frame, delta, body)
    if not len(points):
        return []
    scores = score(features)
    candidates = []
    for i in np.argsort(-scores)[:15]:
        prob = float(scores[i])
        if prob < 0.24:
            break
        u, v, d = map(float, points[i])
        r = d / 2
        candidates.append(
            Box("ball", (u - r, v - r, u + r, v + r), 0.12 + 0.46 * prob, "appearance")
        )
    return nms(candidates, 0.20)[:5]
