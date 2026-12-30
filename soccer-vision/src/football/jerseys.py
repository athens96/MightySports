"""Local, track-specific jersey number suggestions. No names or automatic identity links."""

from __future__ import annotations

import re
from collections import Counter, defaultdict

import cv2 as cv
import numpy as np


def strips(player):
    """Two overlapping shirt crops. Multiple crops still count as just one frame."""
    h, w = player.shape[:2]
    result = []
    for margin, top, bottom in ((0.19, 0.19, 0.415), (0.20, 0.21, 0.424)):
        x = round(w * margin)
        patch = player[round(h * top) : round(h * bottom), x : w - x]
        if patch.shape[0] < 12 or patch.shape[1] < 9:
            return []
        gray = cv.cvtColor(patch, cv.COLOR_BGR2GRAY)
        if np.ptp(gray) < 38:
            return []
        scaled = cv.normalize(gray, None, 0, 255, cv.NORM_MINMAX)
        scaled = cv.resize(scaled, None, fx=4, fy=4, interpolation=cv.INTER_CUBIC)
        result.append(cv.cvtColor(scaled, cv.COLOR_GRAY2BGR))
    return result


def one_vote(values):
    votes = [(s, float(prob)) for s, prob in values if re.fullmatch(r"[1-9][0-9]?", s) and prob >= 0.75]
    if not votes or len({n for n, p in votes if p >= 0.83}) != 1:
        return
    no, best = max(votes, key=lambda a: a[1])
    if best >= 0.90 or sum(n == no for n, _ in votes) >= 2:
        return no, best


class ShirtNumbers:
    """Require three distinct observations from a continuous player track."""

    def __init__(self, reader=None):
        self.reader = reader
        self.scene = None
        self.pending = defaultdict(list)
        self.checked = {}
        self.confirmed = set()
        self.hints = []

    def vote(self, t, track, side, no, confidence):
        if track in self.confirmed:
            return
        items = self.pending[track]
        if items and t - items[-1][0] < 0.18:
            return
        items[:] = [entry for entry in items if t - entry[0] <= 6]
        items.append((t, no, confidence, side))
        n = Counter(v for _, v, _, _ in items)
        if n[no] < 3 or n[no] < 0.8 * len(items):
            return
        same = [(at, q, team) for at, value, q, team in items if value == no]
        if sum(q >= 0.93 for _, q, _ in same) < 2:
            return
        sides = {team for _, _, team in same if team in ("H", "A")}
        if len(sides) > 1:
            return
        self.hints.append(
            {
                "track": track,
                "side": next(iter(sides), "?"),
                "scene": self.scene,
                "no": no,
                "times": [at for at, _, _ in same],
                "confidence": round(sum(q for _, q, _ in same) / len(same), 3),
            }
        )
        self.confirmed.add(track)
        self.pending.pop(track, None)

    def step(self, image, frame):
        if frame["state"] != "play" or frame["scene"] != self.scene:
            self.scene = frame["scene"]
            self.checked.clear()
            self.pending.clear()
            self.confirmed.clear()
        if frame["state"] != "play":
            return
        t = frame["t"]
        h, w = image.shape[:2]
        candidates = []
        for player in frame["p"]:
            track, side, kind, x, y, u, v = player[:7]
            height = v - y
            pending = self.pending.get(track)
            recent = pending and t - pending[-1][0] <= 6
            if (
                kind != "player"
                or track in self.confirmed
                or (not recent and t - self.checked.get(track, -1) < 0.19)
                or (recent and t - pending[-1][0] < 0.18)
                or height < 70
                or not 0.22 <= (u - x) / height <= 0.72
                or min(x, y, w - u, h - v) <= 1
            ):
                continue
            # An overlapping shirt may belong to a different player.
            cx, cy = (x + u) / 2, y + height * 0.30
            if any(
                other[0] != track and other[3] < cx < other[5] and other[4] < cy < other[6]
                for other in frame["p"]
            ):
                continue
            priority = height + (75 if recent else 0)
            candidates.append((priority, player))
        group = []
        images = []
        for _, p in sorted(candidates, key=lambda item: -item[0]):
            track, side, _, x, y, u, v = p[:7]
            self.checked[track] = t
            patches = strips(image[y:v, x:u])
            if not patches:
                continue
            images.extend(patches)
            group.append((track, side))
            if len(group) == 3:
                break
        if not group:
            return
        if self.reader is None:
            from rapidocr_onnxruntime import RapidOCR

            self.reader = RapidOCR(
                rec_img_shape=[3, 48, 112], intra_op_num_threads=2, inter_op_num_threads=1
            ).text_rec
        reads, _ = self.reader(images)
        for i, (track, side) in enumerate(group):
            vote = one_vote(reads[2 * i : 2 * i + 2])
            if vote:
                self.vote(t, track, side, *vote)
