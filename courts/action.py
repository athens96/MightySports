"""How much a player looks like striking or releasing the ball right now.

The rules in the browser follow the small ball. These networks look at the
players instead. Three neighbouring grey pictures become one code, and fifteen
codes in a row give a score. Tennis sees the whole court and scores each end.
Basketball sees the part of the court around the ball. The two kinds of
evidence are combined in web/court-tennis.mjs and web/court-hoops.mjs. Weights
are shared. Pictures and codes belong to one session.
"""

from __future__ import annotations

import hashlib
import math
from pathlib import Path

import cv2 as cv
import numpy as np

from . import choice

SIZE = 256, 144
CODES, PAST, NEXT = 96, 10, 4


def installed(sport):
    row = choice.chosen(sport)
    if row is None:
        return None
    path = Path(__file__).resolve().parents[1] / row["file"]
    if (
        path.is_file()
        and not path.is_symlink()
        and hashlib.sha256(path.read_bytes()).hexdigest() == row["sha256"]
    ):
        return path
    return None


def small(image):
    grey = cv.cvtColor(image, cv.COLOR_BGR2GRAY) if image.ndim == 3 else image
    return cv.resize(grey, SIZE, interpolation=cv.INTER_AREA)


def ends(plane):
    """Court half nearest to the camera, or None away from a baseline view."""
    if plane is None:
        return None
    w, h = plane.cfg.size
    a, b = plane.pixel((0, h / 2)), plane.pixel((w, h / 2))
    if a is None or b is None or abs(a[1] - b[1]) < max(1, abs(a[0] - b[0])):
        return None
    return ("left", "right") if a[1] > b[1] else ("right", "left")


class Watch:
    """One uninterrupted camera shot of one match.

    `update` answers None while the view cannot be read or the pictures come
    too slowly, an empty dict when a new score is on its way, and otherwise the
    score of a moment a little earlier.
    """

    name = ""
    statuses = ("play",)
    # Shortest and longest step between two pictures, as in the training. A
    # faster video is thinned. A slower one keeps the older rule.
    pace = 0.0, 0.0

    def __init__(self):
        self.clear()

    def clear(self):
        self.scene = None
        self.readable = False
        self.restart()

    def restart(self):
        self.last = self.codes = None
        self.frames, self.times = [], []

    def look(self, image, t, shot, people, ball):
        """Part of the image to read, or None for an unknown kind of view."""
        raise NotImplementedError

    def named(self, q):
        raise NotImplementedError

    def take(self, t):
        if self.last is None:
            return True
        elapsed = t - self.last
        if not 0 < elapsed <= self.pace[1]:
            self.restart()
            return True
        return elapsed >= self.pace[0]

    def update(self, image, t, shot, people, ball, run):
        h, w = image.shape[:2]
        if shot.status not in self.statuses or not 1.5 <= w / h <= 2:
            self.clear()
            return None
        if self.scene != shot.scene:
            self.clear()
        self.scene = shot.scene
        part = self.look(image, t, shot, people, ball)
        if part is None:
            self.restart()
            return None
        if not self.take(t):
            return {} if self.readable else None
        paced = self.last is not None
        self.last = t
        picture = small(part)
        self.frames = [*(self.frames[1:] or [picture, picture]), picture]
        code, logits = run(np.stack(self.frames), self.codes)
        if self.codes is None:
            # Before a shot starts there is only its first picture, as in training.
            self.codes = np.repeat(code[:, None], PAST + NEXT, 1)
        self.codes = np.concatenate((self.codes[:, 1:], code[:, None]), 1)
        self.times = [*self.times[-NEXT:], t]
        if not self.readable or not paced:
            return None
        if len(self.times) <= NEXT:
            return {}
        q = self.named((1 / (1 + np.exp(-logits))).tolist())
        return {"t": round(self.times[0], 4), **{k: round(v, 3) for k, v in q.items()}}


class Swing(Watch):
    """The whole tennis court from behind a baseline."""

    name = "swing"
    statuses = ("play", "unmapped")
    pace = 0.057, 0.0935  # The broadcasts ran at 12.5 to 15 pictures a second.
    period = 1 / 15

    def restart(self):
        super().restart()
        self.received = []
        self.due = None

    def take(self, t):
        # Check continuity on every input, including pictures we skipped.
        # Rounding a file seek to a real frame can stretch one interval even
        # when the recent stream is fast enough. Never bridge a long pause.
        if self.received and (
            not 0 < t - self.received[-1] <= 1 / 6
            or t - self.received[0] > self.pace[1] * len(self.received)
        ):
            self.restart()
        # Eight input intervals cover about half a second at the target rate.
        self.received = [*self.received[-7:], t]
        if self.last is None:
            return True
        elapsed = t - self.last
        if self.due is None:
            if elapsed <= self.pace[1]:
                return elapsed >= self.pace[0]
            # No integer stride fits (e.g. 20 fps gives 50 or 100 ms).
            # Follow a 15 Hz clock without changing the input timestamps.
            self.due = self.last + self.period
        if t < self.due - 1e-6 or elapsed < self.period / 2 - 1e-6:
            return False
        self.due = max(t, self.due + self.period)
        return True

    def look(self, image, t, shot, people, ball):
        # The court can be lost for a moment. The pictures still follow on.
        self.side = ends(shot.plane)
        self.readable = self.side is not None
        return image

    def named(self, q):
        near, far = self.side
        return {near: max(q[:2]), far: max(q[2:4]), "bounce": max(q[4:])}


class Release(Watch):
    """The surroundings of a basketball, seen from the side of the whole court."""

    name = "release"
    pace = 0.07, 0.17  # Trained at 8.5 to 13 pictures a second with uneven steps.
    # Usual player height in the picture. Only such wide views were measured.
    tall = 0.06, 0.115
    share, settle = 4, 0.2

    def clear(self):
        super().clear()
        self.size = self.center = self.moved = None

    def look(self, image, t, shot, people, ball):
        h, w = image.shape[:2]
        if people:
            size = float(np.median([p.box.height for p in people])) / h
            self.size = size if self.size is None else 0.8 * self.size + 0.2 * size
        self.readable = (
            self.size is not None and self.tall[0] <= self.size <= self.tall[1]
        )
        if not self.readable:
            return None
        if ball is not None:
            seen = np.array(ball.center) / (w, h)
            if self.center is None:
                self.center = seen
            else:
                # Follow with a short delay. A pass leaves the hand in view.
                part = 1 - math.exp(-(t - self.moved) / self.settle)
                self.center = self.center + part * (seen - self.center)
        self.moved = t
        at = self.center
        if at is None:
            at = (
                np.median([p.box.center for p in people], 0) / (w, h) if people else 0.5
            )
        cw, ch = w // self.share, h // self.share
        x, y = np.clip(at * np.array((w, h)) - (cw / 2, ch / 2), 0, (w - cw, h - ch))
        return image[int(y) : int(y) + ch, int(x) : int(x) + cw]

    def named(self, q):
        return {"q": q[0]}


WATCHES = {"tennis": Swing, "basketball": Release}


def infer(net, frames, codes):
    if codes is None:
        # The first code depends only on the picture. Its scores are not used.
        codes = np.zeros((CODES, PAST + NEXT), np.float32)
    code, logits = net.run(
        ["code", "logits"],
        {"frames": frames[None].astype(np.float32), "past": codes[None]},
    )
    return code[0], logits[0]
