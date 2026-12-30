"""Temporal rules based only on sampled positions; every event retains its evidence."""

from __future__ import annotations

import itertools
from collections import deque
from math import dist, hypot

from .posts import relative_to_goal

FLYBY = "수신 전후 공의 속력과 방향이 유사한 고속 통과"
DISTANT_RECEIVER = "공이 수신자 발에서 떨어진 채 같은 방향으로 통과"


def rolling_through(a, b, c, limit=0.55, cosine=0.95):
    """Three independent positions support a continuous roll, not a full stop or turn."""
    u, v = a
    t, p = b
    w, q = c
    if not (0.04 - 1e-6 <= t - u <= 0.25 and 0.04 - 1e-6 <= w - t <= 0.25):
        return False
    incoming = [(x - y) / (t - u) for x, y in zip(p, v)]
    outgoing = [(x - y) / (w - t) for x, y in zip(q, p)]
    v0, v1 = hypot(*incoming), hypot(*outgoing)
    return (
        min(v0, v1) >= 4
        and min(v0, v1) >= limit * max(v0, v1)
        and sum(x * y for x, y in zip(incoming, outgoing)) >= cosine * v0 * v1
    )


def point_of(row):
    return row[7:9] if row and len(row) >= 9 else []


def subject(frame):
    return next((p for p in frame["p"] if p[0] == frame.get("owner")), None)


def separated(players, first, second):
    a = next((p for p in players if p[0] == first), None)
    b = next((p for p in players if p[0] == second), None)
    if not a or not b:
        return False
    height = max(a[6] - a[4], b[6] - b[4], 1)
    dx = (a[3] + a[5] - b[3] - b[5]) * 0.5
    return hypot(dx, a[6] - b[6]) >= 0.6 * height


def transfer_issue(frames, first, second, start, arrival, same_side):
    """Test an apparent change in control using only evidence already observed."""
    previous = initial = None
    flight = []
    after = None
    before = None
    release_gaps = []
    receive_gaps = []
    period = None
    distinct = False
    for frame in frames:
        t = frame["t"]
        if t < start - 0.30:
            continue
        # A player detector can split a shirt and legs into two tracks in a
        # single image. Require spatial separation, not just distinct IDs.
        if not distinct:
            distinct = separated(frame["p"], first, second)
        b = frame["b"]
        direct = len(b) >= 6 and b[3] not in ("air", "flow")
        if direct and (t <= start or t >= arrival):
            actor = first if t <= start else second
            if frame.get("owner") == actor:
                pos = point_of(subject(frame))
                if pos:
                    arm = release_gaps if t <= start else receive_gaps
                    touch = frame.get("contact") or {}
                    firm = touch.get("track") == actor and touch.get("state") == "touch"
                    arm.append(0 if firm else dist(pos, b[4:6]))
        if t < start:
            before = (t, b[4:6]) if direct else None
            continue
        if frame.get("state") != "play" or not frame.get("map", True):
            return "경기장 좌표 관측이 중단됨"
        if period and frame.get("period") and frame["period"] != period:
            return "경기 구간이 바뀜"
        period = frame.get("period") or period
        if len(frame["b"]) < 6 or frame["b"][3] in ("air", "flow"):
            continue
        position = frame["b"][4:6]
        if t > arrival:
            if after is None and 0.055 <= t - arrival <= 0.24:
                after = (t, position)
            continue
        if previous:
            at, last = previous
            # On this projected plane a rapid jump can be a spare ball, a
            # different player or a lift into the air. Do not bridge it.
            if dist(position, last) > 3.0 + 40 * (t - at):
                return "공의 추정 위치가 연속되지 않음"
        else:
            initial = (t, position)
        previous = (t, position)
        flight.append(previous)
    if len(flight) < 3 or initial[0] != start or previous[0] != arrival:
        return "공의 출발·도착 위치 근거 부족"
    dt = arrival - start
    if same_side and not distinct and dist(initial[1], previous[1]) <= 3.0 + 10 * dt:
        return "한 선수의 드리블과 구분할 근거 부족"
    if (
        distinct
        and before
        and after
        and len(release_gaps) >= 2
        and len(receive_gaps) >= 2
        and min(release_gaps) > 1.5
        and min(receive_gaps) > 1.5
        and rolling_through(before, initial, flight[1], limit=0.75)
        and rolling_through(flight[-3], previous, after, cosine=0.8)
    ):
        return "출발 전후 공이 두 선수의 발에서 떨어진 채 그대로 통과"
    if after and len(flight) >= 3:
        if (
            distinct
            and len(receive_gaps) >= 2
            and min(receive_gaps) > 2.25
            and rolling_through(flight[-3], previous, after)
        ):
            return DISTANT_RECEIVER
        # A fast rolling pass can put a nearby defender or a bystander
        # closest to the ball for two consecutive ticks. Compare pre/post
        # velocity vectors, not just the distance to the projected foot.
        at, old = flight[-3]
        if 0.07 <= arrival - at <= 0.45:
            incoming = [(p - q) / (arrival - at) for p, q in zip(previous[1], old)]
            outgoing = [(p - q) / (after[0] - arrival) for p, q in zip(after[1], previous[1])]
            speed = hypot(*incoming)
            if speed >= 10 and hypot(*outgoing) >= 9 and dist(incoming, outgoing) < speed * 0.25:
                return FLYBY
    return None


class PlayLog:
    def __init__(self):
        self.events = []
        self.reset()

    def reset(self):
        self.touch = None
        self.last = None
        self.flight = deque()
        self.approach = deque()
        self.clipped = deque()
        self.controls = deque(maxlen=24)
        self.recent = deque(maxlen=40)
        self.last_shot = -100
        self.scene = None
        self.period = None
        self.mapped = None

    def step(self, frame):
        t = frame["t"]
        period = frame.get("period")
        if (
            self.scene != frame["scene"]
            or frame["state"] != "play"
            or (period and self.period and period != self.period)
            or (self.recent and not 0 < t - self.recent[-1]["t"] <= 0.5)
        ):
            self.reset()
            self.scene = frame["scene"]
        if frame["state"] != "play":
            return
        self.period = period or self.period
        # Goal posts can still support a shot in screen space. A change
        # of coordinate system must, however, end a ground transfer.
        mapped = frame.get("map", True)
        if self.mapped is not None and mapped != self.mapped:
            self.flight.clear()
            self.recent.clear()
            self.touch = self.last = None
        self.mapped = mapped
        self.recent.append(frame)
        b = frame["b"]
        if not b:
            if self.flight and t - self.flight[-1][0] > 0.40:
                self.flight.clear()
                self.touch = self.last = None
            return
        self.clipped_shot(frame)
        self.image_shot(frame)
        if b[3] == "air":
            # The visible goal frame remains a valid screen reference while a
            # lofted ball is too high to infer a pass or a change of control.
            self.flight.clear()
            self.touch = self.last = None
            return
        if self.flight and t - self.flight[-1][0] > 0.48:
            self.flight.clear()
            self.touch = self.last = None
        self.flight.append((t, b))
        while self.flight and t - self.flight[0][0] > 2.7:
            self.flight.popleft()
        self.shot(frame)
        player = subject(frame)
        if player is None or b[3] == "flow":
            return
        idx, side = player[:2]
        if side not in ("H", "A"):
            return
        foot = point_of(player)
        if mapped and foot and len(b) >= 6 and dist(foot, b[4:6]) > 3.3:
            return
        if (
            not self.touch
            or self.touch["id"] != idx
            or self.touch["side"] != side
            or t - self.touch["end"] > 0.44
        ):
            self.touch = {"id": idx, "t": t, "end": t, "n": 1, "side": side, "foot": foot, "arrival": foot}
            return
        self.touch["n"] += 1

        self.touch["end"] = t
        self.touch["foot"] = foot
        if mapped and self.touch["n"] == 2 and self.last and self.last["id"] != idx:
            prev = self.last
            span = self.touch["t"] - prev["end"]
            # Confirmation is a separate observation after reception. It
            # cannot stand in for a missing sample during the delivery.
            tail = [
                (at, item[4:6])
                for at, item in self.flight
                if prev["end"] <= at <= self.touch["t"] and len(item) >= 6 and item[3] != "flow"
            ]
            target = self.touch["arrival"]
            length = dist(prev["foot"], target) if prev["foot"] and target else 0.0
            if (
                0.08 - 1e-6 <= span <= 2.6
                and len(tail) >= 3
                and tail[0][0] == prev["end"]
                and tail[-1][0] == self.touch["t"]
                and all(b[0] - a[0] <= 0.5 for a, b in itertools.pairwise(tail))
                and 2.1 <= length < 51
                and length / (span + 0.24) < 38
                and dist(tail[0][1], tail[-1][1]) > (1.55 if prev["side"] == side else 2.5)
                and self.last_shot < prev["end"]
            ):
                passed = prev["side"] == side
                why = transfer_issue(self.recent, prev["id"], idx, prev["end"], self.touch["t"], passed)
                if why in (FLYBY, DISTANT_RECEIVER):
                    # An approach can be seen before the boot actually meets
                    # the ball. Keep the last sender intact until a measured
                    # change in velocity supports this or a later receiver.
                    self.touch.update(t=t, n=1, arrival=foot)
                    return
                if not why:
                    self.events.append(
                        {
                            "type": "pass" if passed else "turnover",
                            "t": self.touch["t"],
                            "from": prev["end"],
                            "known": t,
                            "side": side,
                            "track": prev["id"] if passed else idx,
                            "other": idx if passed else prev["id"],
                            "source": "motion",
                            "scene": self.scene,
                            "note": f"추적 T{prev['id']} → T{idx} · 공 관측 {len(tail)}장 · 발 위치 차이 약 {length:.1f}m",
                        }
                    )
        self.controls.append((t, idx, side, self.touch["t"]))
        self.last = self.touch.copy()

    def record_approach(self, start, t, n, evidence):
        # Credit a team only when a stable, undisputed touch preceded the flight.
        # The ball can already be sampled at the kicker's feet on the first
        # frame of the approach. Require the touch to have started by then,
        # allowing the next sample to supply the second observation.
        prior = [c for c in self.controls if start - 0.85 <= c[0] <= start + 0.18 and c[3] <= start + 0.04]
        actor = prior[-1] if prior and len({a[2] for a in prior}) == 1 else None
        self.last_shot = t
        self.events.append(
            {
                "type": "shot",
                "t": start,
                "known": t,
                "side": actor[2] if actor else "?",
                "track": actor[1] if actor else None,
                "source": "motion",
                "scene": self.scene,
                "note": f"{evidence} · 공 관측 {n}장 · 슈팅 여부 확인",
            }
        )

    def clipped_shot(self, frame):
        """Observe the near post being crossed, without inventing a far post."""
        corner = frame.get("corner")
        b = frame["b"]
        if not corner or b[3] == "flow":
            return
        post, top, base, side = corner
        height = base - top
        t = frame["t"]
        if height < 1:
            return
        x = (b[0] - post) / height * (1 if not side else -1)
        y = (base - b[1]) / height
        q = self.clipped
        if q and (t - q[-1][0] > 0.28 or q[-1][4] != side or x > q[-1][1] + 0.12):
            q.clear()
        q.append((t, x, y, b[2], side))
        while q and t - q[0][0] > 0.76:
            q.popleft()
        if t - self.last_shot < 2.2 or not (-2.4 < x < 0.04 and -0.24 < y < 1.05) or len(q) < 4:
            return
        start, first, low, _, _ = q[0]
        rate = (first - x) / (t - start)
        if not (first > 1.05 and first - x > 1.75 and 2.5 < rate < 13 and -0.4 < y - low < 2.6):
            return
        if sum(p[3] > 0.2 for p in q) < 3 or any(abs(a[1] - z[1]) > 1.85 for a, z in itertools.pairwise(q)):
            return
        self.record_approach(start, t, len(q), "화면에 보이는 골대 기둥과 크로스바 쪽으로 공 이동")

    def across_goal(self, t, u, v):
        """A rising shot from a tight angle may travel across the goal mouth."""
        if len(self.approach) < 4 or not (0.06 < u < 0.94 and 0.15 < v < 1.05):
            return False
        for direction in (-1, 1):
            selected = []
            for point in reversed(self.approach):
                at, x, up, _, _ = point
                if t - at > 0.72:
                    break
                if selected:
                    dt = selected[-1][0] - at
                    du = (selected[-1][1] - x) * direction
                    if dt > 0.26 or not -0.03 <= du <= 0.12 + 4.2 * dt or up > selected[-1][2] + 0.06:
                        break
                selected.append(point)
            if len(selected) < 4 or sum(p[3] > 0.2 for p in selected) < 2:
                continue
            at, x, up, _, _ = selected[-1]
            span = t - at
            travel = (u - x) * direction
            if not (
                0.2 <= span <= 0.72 and (x < -0.27 or x > 1.27) and travel > 0.62 and 0.65 < v - up < 2.8
            ):
                continue
            if not 1.3 < hypot(travel, (v - up) * 0.4) / span < 8:
                continue
            self.record_approach(
                at, t, len(selected), "골대 바깥에서 골문 안쪽으로 공이 상승 · 크로스 여부 확인"
            )
            return True
        return False

    def image_shot(self, frame):
        """Follow observed flight relative to the actual posts on screen.

        The ball can be several metres above the pitch. A ground homography
        is then unreliable, particularly as the ball reaches the crossbar.
        """
        posts, t, b = frame.get("posts"), frame["t"], frame["b"]
        if not posts or b[3] == "flow":
            return
        coords = relative_to_goal(posts, b[:2])
        if coords is None:
            return
        u, v = coords
        endpoint = posts[5]
        while self.approach and t - self.approach[0][0] > 1.46:
            self.approach.popleft()
        if self.approach and (self.approach[-1][4] != endpoint or t - self.approach[-1][0] > 0.86):
            self.approach.clear()
        self.approach.append((t, u, v, b[2], endpoint))
        if t - self.last_shot < 2.2 or not (-0.12 < u < 1.12 and -0.24 < v < 1.25) or len(self.approach) < 3:
            return
        if self.across_goal(t, u, v):
            return
        # Find the start of a continuous approach, ignoring earlier dribbles
        # and allowing a short occlusion in front of the goalkeeper.
        tail = []
        for point in reversed(self.approach):
            at, x, _, _, _ = point
            if tail:
                nt, nx, _, _, _ = tail[-1]
                if abs(nx - x) > 0.55 + 6.5 * (nt - at) or (x - nx) * (1 if not endpoint else -1) < -0.28:
                    break
            tail.append(point)
        if len(tail) < 3 or sum(pt[3] > 0.23 for pt in tail) < 2:
            return
        controls = [z for z in self.controls if tail[-1][0] - 0.20 <= z[0] <= t - 0.15]
        actor = controls[-1] if controls else None
        if actor:
            tail = [pt for pt in tail if pt[0] >= actor[0] - 0.15]
        if len(tail) < 3:
            return
        at, x, y, _, _ = tail[-1]
        span = t - at
        du = (x - u) * (1 if not endpoint else -1)
        speed = hypot(du, (y - v) * 0.4) / max(span, 0.01)
        if not (du > 0.78 and 1.3 < speed < 9 and abs(x - 0.5) > 1.1 and -0.9 < v - y < 8.5):
            return
        if not actor and (len(tail) < 4 or du < 1.35 or not 0.01 < u < 0.99):
            return
        disputed = actor and any(a[2] != actor[2] and 0 <= actor[0] - a[0] < 1.1 for a in self.controls)
        self.last_shot = t
        self.events.append(
            {
                "type": "shot",
                "t": at,
                "known": t,
                "side": actor[2] if actor and not disputed else "?",
                "track": actor[1] if actor and not disputed else None,
                "source": "motion",
                "scene": self.scene,
                "note": f"양쪽 골대와 크로스바 기준 공의 접근 · 관측 {len(tail)}장"
                + (" · 슈팅한 선수 확인 필요" if not actor or disputed else ""),
            }
        )

    def shot(self, frame):
        t = frame["t"]
        b = frame["b"]
        if (
            len(b) < 6
            or b[3] == "flow"
            or t - self.last_shot < 2.2
            or not self.last
            or t - self.last["end"] > 1.55
            or len(self.flight) < 3
        ):
            return
        pts = [p for p in self.flight if len(p[1]) >= 6 and t - p[0] <= 0.72]
        if len(pts) < 3:
            return
        at, first = pts[0]
        x, y = first[4:6]
        u, v = b[4:6]
        speed = dist((x, y), (u, v)) / max(t - at, 0.01)
        if not (11 <= speed <= 43 and 4 < abs(u - x) < 29 and min(u, 105 - u) < 17):
            return
        net = 105 if x < u else 0
        projected = v + (net - u) * (v - y) / (u - x)
        if abs(projected - 34) > 8 or abs(net - x) > 36 or abs(net - u) > abs(net - x):
            return
        for (_, a), (_, b) in itertools.pairwise(pts):
            if (b[4] - a[4]) * (u - x) < -5:
                return
        self.last_shot = t
        self.events.append(
            {
                "type": "shot",
                "t": at,
                "known": t,
                "side": self.last["side"],
                "track": self.last["id"],
                "source": "motion",
                "scene": self.scene,
                "note": f"골문 방향으로 공 이동 · 관측 {len(pts)}장 · 크로스 여부 확인",
            }
        )


def indexed(log, reader):
    rows = []
    for source, events in (("v", log.events), ("c", reader.events)):
        rows.extend({**event, "id": f"{source}{i}"} for i, event in enumerate(events))
    return sorted(rows, key=lambda r: r["t"])


def counts(frames, fps):
    total = len(frames)
    play = [f for f in frames if f["state"] == "play"]
    s = {"H": 0, "A": 0}
    for frame in play:
        owner = subject(frame)
        if owner and owner[1] in s:
            s[owner[1]] += 1
    return {
        "frames": total,
        "play": len(play),
        "map": sum(1 for f in play if f["map"]),
        "ball": sum(1 for f in play if f["b"]),
        "players": sum(len(f["p"]) for f in play),
        "possessionSeconds": {k: round(v / fps, 2) for k, v in s.items()},
        "cuts": max(0, len({f["scene"] for f in frames}) - 1),
    }
