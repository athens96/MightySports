"""Contact evidence from a synchronized pitch-plane tracking feed.

Video detections have perspective and camera motion errors, so thresholds here
apply to measured coordinate samples only. Nothing looks past the current tick.
"""

from __future__ import annotations

from dataclasses import dataclass
from math import dist, hypot

from .game import subject


def contact_radius(fps):
    # Sampling uncertainty contributes one tick at a moderate ball speed.
    return min(1.55, max(0.55, 8.5 / fps))


@dataclass(frozen=True)
class Control:
    time: float
    tag: int
    side: str
    foot: tuple
    ball: tuple
    sample: int


class CoordinateLog:
    def __init__(self, fps):
        self.fps = fps
        self.radius = contact_radius(fps)
        self.events = []
        self.reset()

    def reset(self):
        self.prior = self.velocity = self.contact = None
        self.period = None
        self.tick = 0

    def step(self, frame):
        ball = frame["b"]
        if (
            frame["state"] != "play"
            or not frame.get("map")
            or len(ball) != 6
            or ball[3] in {"flow", "air"}
            or not (0 <= ball[4] <= 105 and 0 <= ball[5] <= 68)
        ):
            self.reset()
            return
        t = frame["t"]
        old = self.prior
        period = frame.get("period")
        if old is not None:
            dt = t - old["t"]
            if (
                old["scene"] != frame["scene"]
                or not 0 < dt <= 1.55 / self.fps
                or (period and self.period and self.period != period)
                or dist(ball[4:], old["b"][4:]) > 0.6 + 48 * dt
            ):
                self.reset()
            else:
                v = tuple((ball[j] - old["b"][j]) / dt for j in (4, 5))
                self.review(old, v, t)
                self.velocity = v
        self.period = period or self.period
        self.prior = frame
        self.tick += 1

    def review(self, row, velocity, known):
        person = subject(row)
        if not person or person[1] not in ("H", "A") or len(person) != 9 or person[2] == "ref":
            return
        foot, ball = tuple(person[7:]), tuple(row["b"][4:])
        if dist(foot, ball) > self.radius:
            return
        # A ball passing at unchanged speed and direction is insufficient
        # even when the closest foot is directly under the flight path.
        speed = hypot(*velocity)
        before = hypot(*self.velocity) if self.velocity is not None else speed
        delta = dist(self.velocity, velocity) if self.velocity is not None else 0
        if max(before, speed) > 55 or (min(before, speed) > 3 and delta < max(3, 0.4 * max(before, speed))):
            return

        first = self.contact
        last = Control(row["t"], person[0], person[1], foot, ball, self.tick)
        self.contact = last
        if first is None or first.tag == last.tag:
            return
        span = last.time - first.time
        count = last.sample - first.sample + 1
        metres = dist(first.foot, last.foot)
        same = first.side == last.side
        travel = dist(first.ball, last.ball)
        if span > 3.5 or metres >= 51 or metres / (span + 0.15) >= 40:
            return
        if same:
            if span < 0.18 - 1e-6 or count < 3 or metres < 2.1 or travel <= 1.55:
                return
        else:
            # A tackle can be shorter than a pass. At close range require
            # separate contact points and a distinct change of velocity.
            if span < 0.04 - 1e-6 or count < 2 or metres < 0.65 or travel <= 0.35:
                return
            if (count < 3 or metres < 2.1) and delta < 2.5:
                return
        self.events.append(
            {
                "type": "pass" if same else "turnover",
                "t": last.time,
                "from": first.time,
                "known": known,
                "side": last.side,
                "track": first.tag if same else last.tag,
                "other": last.tag if same else first.tag,
                "scene": row["scene"],
                "source": "motion",
                "note": (
                    f"좌표 T{first.tag} → T{last.tag} · {metres:.1f}m · {count}장 · "
                    f"수신 전후 공 속력 {before:.1f} → {speed:.1f}m/s"
                ),
            }
        )
