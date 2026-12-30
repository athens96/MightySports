"""Score visible feet jointly against a 'no supported contact' alternative.

This never manufactures a ball, a name, a pass or a shot. A high score means
the observed configuration resembles a player playing the ball, not that a
touch was observed in 3-D. The small model is trained in tools/train_contact.py.
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

import numpy as np

NAME = "foot-contact-v1"
FILE = Path(__file__).with_name(NAME + ".json")
INPUTS = ("gap", "vertical", "horizontal", "box_dx", "above_foot", "ankle_gap", "knee_gap", "reliability")


def features(x, y, box, ankle, knee, width, confidence):
    # Offsets and lengths in units of the player's apparent height.
    return np.stack(
        (
            np.hypot(x - ankle[..., 0], y - ankle[..., 1]),
            np.abs(y - ankle[..., 1]),
            np.abs(x - ankle[..., 0]),
            np.abs(x - box[..., 0]),
            box[..., 1] - y,
            width,
            np.hypot(x - knee[..., 0], y - knee[..., 1]),
            confidence,
        ),
        axis=-1,
    )


@lru_cache(maxsize=1)
def load():
    model = json.loads(FILE.read_text())
    if model.get("name") != NAME or tuple(model["features"]) != INPUTS:
        raise RuntimeError("발과 공의 접촉 모델 버전을 확인하세요.")
    return tuple(np.asarray(model[k], dtype=float) for k in ("w", "b", "v", "c"))


def logit(features, weights):
    w, b, v, c = weights
    return np.tanh(features @ w + b) @ v + c


def probabilities(values):
    # The fixed null logit also permits a frame with zero players.
    logits = np.append(values, 0.0)
    weights = np.exp(logits - logits.max())
    return weights / weights.sum()


def candidates(frame, joints):
    ball = frame["b"]
    if not ball or ball[3] in ("air", "flow"):
        return []
    x, y = ball[:2]
    choices = []
    for track, team, kind, left, top, right, bottom, *_ in frame["p"]:
        if kind != "player" or track not in joints:
            continue
        h = bottom - top
        cx = (left + right) / 2
        if h < 24 or abs(y - bottom) > 0.49 * h or abs(x - cx) > 0.95 * h:
            continue
        legs = joints[track][8:]
        ankles = legs[2:]
        valid = [
            j
            for j, p in enumerate(ankles)
            if p[2] >= 0.22
            and left - 0.32 * h <= p[0] <= right + 0.32 * h
            and bottom - 0.45 * h <= p[1] <= bottom + 0.18 * h
        ]
        if not valid:
            continue
        j = min(valid, key=lambda v: math.hypot(ankles[v, 0] - x, ankles[v, 1] - y))
        ankle = ankles[j]
        width = math.dist(ankles[0, :2], ankles[1, :2]) / h if len(valid) > 1 else 0.25
        knee = legs[j, :2] if legs[j, 2] >= 0.2 else ankle[:2] - [0, 0.22 * h]
        if width > 0.99 or math.dist(knee, ankle[:2]) > 0.58 * h:
            continue
        features_row = features(
            x / h, y / h, np.array([cx, bottom]) / h, ankle[:2] / h, knee / h, width, ankle[2]
        )
        if features_row[0] < 0.9:
            choices.append((track, team, j, features_row))
    return choices


def evaluate(frame, joints):
    rows = candidates(frame, joints)
    if not rows:
        return None
    probs = probabilities(logit(np.stack([r[3] for r in rows]), load()))
    order = probs[:-1].argsort()[::-1]
    best = order[0]
    other = probs[order[1]] if len(order) > 1 else 0
    track, _team, foot, row = rows[best]
    score = probs[best]
    if row[0] > 0.40 or score < 0.24:
        return None
    reason = "near"
    if other >= 0.18 and score - other < 0.37:
        reason = "duel"
    elif score >= 0.72 and row[0] <= 0.28 and row[1] <= 0.21:
        reason = "touch"
    return {
        "track": track,
        "foot": ("L", "R")[foot],
        "state": reason,
        "weight": round(float(score), 3),
        "gap": round(float(row[0]), 3),
        **({"rival": rows[order[1]][0]} if reason == "duel" else {}),
    }
