"""Streaming soccer analysis. Does not depend on a match database or a browser."""

from __future__ import annotations

import math
import re
import time
from pathlib import Path

import cv2 as cv
import numpy as np

from .air import Flight
from .anchors import from_marks, validate_views
from .broadcast_wipe import DiagonalWipe
from .camera import Camera, texture
from .captions import ScoreReader, banner_box
from .game import PlayLog, counts, indexed
from .highview import Overhead, assign_sides
from .jerseys import ShirtNumbers
from .media import decode, probe
from .net import MODES, Vision
from .pitch import field_xy, plausible_scale
from .pose import PoseReview
from .posts import near_goal
from .tracks import Ball, KitDisplay, Kits, People, control, doubtful_kits, join_fragments, shirt


def settings(data, duration):
    mode = data.get("mode", "standard")
    if mode not in MODES:
        raise ValueError("분석 모드를 선택하세요.")
    cfg = {"mode": mode, "ocr": bool(data.get("ocr", True)), "shirts": bool(data.get("shirts", False))}
    pose = data.get("pose", "off")
    if pose not in ("off", "auto", "rtmo", "movenet"):
        raise ValueError("자세 판독 모델을 선택하세요.")
    if pose != "off":
        cfg["pose"] = pose
    for key, default in (("home", "홈"), ("away", "원정")):
        cfg[key] = str(data.get(key, "")).strip()[:45] or default
    if cfg["home"] == cfg["away"]:
        raise ValueError("서로 다른 팀명을 입력하세요.")
    colors = data.get("colors")
    if colors:
        if (
            not isinstance(colors, list)
            or len(colors) != 2
            or colors[0] == colors[1]
            or not all(re.fullmatch("#[a-fA-F0-9]{6}", str(c)) for c in colors)
        ):
            raise ValueError("두 팀의 유니폼 색을 다르게 지정하세요.")
        cfg["colors"] = colors
    region = data.get("region")
    if region:
        x, y, w, h = map(float, region)
        if not (0 <= x and 0 <= y and w > 0.025 and h > 0.012 and x + w <= 1.00001 and y + h <= 1.00001):
            raise ValueError("점수판 영역이 영상 밖에 있습니다.")
        cfg["region"] = [x, y, w, h]
    start = float(data.get("start", 0))
    end = duration if data.get("end") is None else float(data["end"])
    if not 0 <= start <= end - 0.4 or not math.isfinite(end) or end > duration + 0.1:
        raise ValueError("분석 시작과 끝 시각을 확인하세요.")
    cfg.update(start=start, end=min(duration, end))
    intervals = []
    for a, b in data.get("skip", []):
        a, b = float(a), float(b)
        if not 0 <= a < b <= duration + 0.1 or len(intervals) > 1000:
            raise ValueError("제외 구간의 시각을 확인하세요.")
        intervals.append([a, b])
    cfg["skip"] = intervals
    if data.get("views") is not None:
        cfg["views"] = validate_views(data["views"], duration)
    return cfg


class Repeat:
    """Only nearly identical, temporally consistent replays. Alternate angles are not guessed."""

    def __init__(self):
        self.db = {}
        self.previous = None
        self.agree = 0

    def match(self, gray, t):
        h, w = gray.shape
        thumb = cv.resize(
            gray[h // 6 : h * 4 // 5, w // 10 : w * 9 // 10], (16, 9), interpolation=cv.INTER_AREA
        )
        d = cv.dct(thumb.astype(np.float32)[:8])[:5, :6].ravel()[1:]
        key = np.packbits(d[:20] > 0).tobytes()
        rows = self.db.setdefault(key, [])
        delay = None
        # Large pitch markings can dominate the 16x9 fingerprint. Keep
        # a small edge map to distinguish different plays on the same grass.
        field = gray[h // 6 : h * 4 // 5, w // 10 : w * 9 // 10]
        contrast = cv.absdiff(field, cv.blur(field, (7, 7)))
        density = cv.resize(
            cv.threshold(contrast, 26, 255, cv.THRESH_BINARY)[1], (64, 32), interpolation=cv.INTER_AREA
        )
        detail = np.packbits(density >= 4)
        for before, small, edges in reversed(rows):
            if (
                t - before >= 4
                and cv.absdiff(thumb, small).mean() < 0.62
                and cv.norm(detail, edges, cv.NORM_HAMMING) <= 7
            ):
                delay = t - before
                break
        rows.append((t, thumb, detail))
        if len(rows) > 16:
            rows.pop(0)
        self.agree = (
            self.agree + 1 if delay is not None and self.previous and abs(self.previous - delay) < 0.38 else 0
        )
        self.previous = delay
        return self.agree >= 1


class WideBallGround:
    """Reject discontinuities on a foreshortened plane without changing the detector track."""

    def __init__(self):
        self.last = None
        self.pending = False
        self.candidate = None

    def hold(self, frame):
        t, ball = frame["t"], frame["b"]
        if len(ball) < 6:
            self.candidate = None
            if ball and ball[3] == "air":
                self.pending = True
            return self.pending

        point = ball[4:6]
        direct = ball[3] not in ("flow", "air")
        if self.last is not None:
            at, previous = self.last
            # Allow two metres of projection jitter on top of a fast ground
            # delivery. A missed sample still counts towards elapsed time.
            if 0 < t - at <= 1 and math.dist(previous, point) > 2 + 34 * (t - at):
                self.pending = True

        if self.pending:
            # A single plausible location (even at a boot) could still be a
            # ball in flight. Seek two fresh, slow observations, with either
            # foot support or very little motion away from the players.
            current = (t, point) if direct and ball[2] >= 0.20 else None
            before, self.candidate = self.candidate, current
            if before is None or current is None:
                return True
            dt = t - before[0]
            speed = 9 if frame["owner"] is not None else 3
            if not 0 < dt <= 0.28 or math.dist(point, before[1]) > 0.65 + speed * dt:
                return True
            self.pending = False
            self.candidate = None

        if direct:
            self.last = t, point
        return False


class Pipeline:
    def __init__(self, cfg, vision, reader=None, tripod=None, marked=None):
        self.cfg = cfg
        self.net = vision
        self.read = reader or ScoreReader(cfg.get("region"), cfg["ocr"])
        self.kits = Kits(cfg.get("colors"))
        self.people = People()
        self.ball = Ball()
        self.air = Flight()
        self.camera = Camera()
        self.tripod = tripod
        self.marked = marked
        self.scene = 0
        self.game = PlayLog()
        self.wide_ground = None
        self.pose = PoseReview(cfg["pose"]) if cfg.get("pose", "off") != "off" else None
        self.shirts = ShirtNumbers() if cfg.get("shirts") else None
        self.overhead = Overhead()
        self.repeat = Repeat()
        self.wipe = DiagonalWipe()
        self.last_play = None
        self.in_gap = False
        self.pressure = 0

    def gap(self, t):
        if not self.in_gap:
            self.wide_ground = None
            self.camera = Camera()
            self.overhead = Overhead()
            self.scene += 1
            self.people.reset()
            self.ball = Ball()
            self.air = Flight()
            self.read.gap(t, hard=True)
            if self.pose:
                self.pose.reset()
            self.repeat.agree = 0
            self.repeat.previous = None
            self.wipe.reset()
            self.last_play = None
            self.in_gap = True
        frame = {"t": t, "scene": self.scene, "state": "gap", "map": False, "p": [], "b": [], "owner": None}
        self.game.step(frame)
        return frame

    def observe(self, t, img, *, pressure=0):
        self.in_gap = False
        self.pressure = pressure
        camera = self.camera
        cut = camera.step(img, t)
        if cut:
            self.overhead = Overhead()
            self.scene += 1
            if self.tripod:
                self.tripod.reset()
            if self.marked:
                self.marked.reset()
            self.people.reset()
            self.ball = Ball()
            self.air = Flight()
        frame = {"t": t, "scene": self.scene, "state": "play", "map": False, "p": [], "b": [], "owner": None}
        turf, dark = texture(img)
        if any(a <= t < b for a, b in self.cfg.get("skip", ())):
            frame["state"] = "skip"
        elif dark:
            frame["state"] = "black"
        elif camera.still >= 0.8:
            frame["state"] = "frozen"
        elif self.repeat.match(camera.gray, t):
            frame["state"] = "repeat"
        elif turf < 0.092:
            frame["state"] = "off"
        # This signal can be the start OR the end of a replay. Leave all
        # recorded observations intact and let the viewer check its context.
        if frame["state"] in {"skip", "black"}:
            self.wipe.reset()
        elif self.wipe.observe(img, t):
            frame["broadcastWipe"] = True
        if frame["state"] == "play":
            top = None if self.tripod or self.marked else self.overhead.locate(t, img, turf)
            high = top is not None
            if high != self.overhead.active:
                if not cut:
                    self.scene += 1
                    frame["scene"] = self.scene
                    self.people.reset()
                    self.ball = Ball()
                    self.air = Flight()
                    camera.reset()
                    if self.pose:
                        self.pose.reset()
                self.overhead.active = high
            if high:
                self.from_above(t, frame, *top)
            else:
                self.on_field(t, img, frame)
        held = self.hold_wide_ball(frame, cut)
        reduce = pressure and frame["state"] == "play" and not frame.get("overhead") and frame["p"]
        if self.pose and not frame.get("overhead"):
            ball = frame["b"]
            if held:
                self.pose.reset()
            elif reduce and (pressure == 2 or not ball or ball[3] in {"air", "flow"}):
                frame.setdefault("limited", []).append("pose")
                self.pose.reset()
            else:
                self.pose.step(frame, img)
        if self.shirts and not frame.get("overhead"):
            if reduce:
                frame.setdefault("limited", []).append("shirts")
            else:
                self.shirts.step(img, frame)
        if frame["state"] != "play":
            if self.tripod:
                self.tripod.reset()
            if self.marked:
                self.marked.reset()
            self.people.reset()
            self.ball = Ball()
            self.air = Flight()
            self.read.gap(t, hard=frame["state"] in {"skip", "repeat"})
            if frame["state"] != "close":
                camera.reset()
        # The same confirmed score strip can stay visible behind an
        # obstruction. Keep this a tracking break even for a celebration.
        if frame["state"] == "play":
            self.last_play = (self.scene, t)
        elif (
            frame["state"] in {"close", "off"}
            and self.last_play
            and self.scene == self.last_play[0]
            and 0 < t - self.last_play[1] <= 3.8
            and self.read.same_board(img, t)
        ):
            frame.update(state="close", sameBoard=True)
        else:
            self.last_play = None
        if self.cfg["end"] - t <= min(52, (self.cfg["end"] - self.cfg["start"]) * 0.22) and frame[
            "state"
        ] not in {"skip", "black", "repeat"}:
            self.read.ending(img, t)
        before = len(self.game.events)
        self.game.step(frame)
        if self.pose:
            for event in self.game.events[before:]:
                self.pose.link(event, self.game.recent)
        # A fast shot can fall between low-rate samples. A measured ball
        # beside a visible goal is enough to watch the clock more closely,
        # even when the evidence for a shot is insufficient.
        ball = frame["b"]
        nearby = (
            ball
            and ball[3] not in {"flow", "air"}
            and ball[2] >= 0.20
            and (near_goal(camera.posts, ball[:2]) or (camera.corner and camera.corner.near(*ball[:2])))
        )
        if any(e["type"] == "shot" for e in self.game.events[before:]) or (
            nearby and t >= self.read.alert_until - 4
        ):
            self.read.watch_score(t)
        if frame.get("clock"):
            for event in self.game.events[before:]:
                event.update(minute=frame["clock"], period=frame.get("period", ""), clockAt=frame["clockAt"])
        return frame

    def hold_wide_ball(self, frame, cut):
        # A missing plane cannot confirm a landing. Retain a pending check
        # across that gap, but never carry it into another camera model.
        view = self.camera.end_view
        if cut or frame["state"] != "play" or frame.get("overhead"):
            self.wide_ground = None
        if view is not None and view[3] and frame["state"] == "play":
            if self.wide_ground is None:
                self.wide_ground = WideBallGround()
        elif view is not None or frame["map"] or not (self.wide_ground and self.wide_ground.pending):
            self.wide_ground = None

        if self.wide_ground is None or not self.wide_ground.hold(frame):
            return False
        del frame["b"][4:]
        frame["owner"] = None
        # Never bridge a delivery through the rejected projection.
        self.game.reset()
        return True

    def from_above(self, t, frame, matrix, players):
        # The observed centre is more stable than an inferred foot for this view.
        assign_sides(players, self.kits)
        self.people.update(players, self.camera.motion, t)
        frame.update(map=True, overhead=True)
        frame["p"] = [
            [
                p.track,
                p.side,
                p.kind,
                *p.box.round().astype(int).tolist(),
                *field_xy(matrix, (p.box[:2] + p.box[2:]) / 2),
            ]
            for p in players
        ]

    def on_field(self, t, img, frame):
        h, w = img.shape[:2]
        players, choices = self.net.people(img)
        players = [p for p in players if p.h >= 0.021 * h or p.conf > 0.53]
        detailed = self.cfg.get("mode") == "detail" and h <= 540 and players
        if detailed and self.pressure == 2:
            frame.setdefault("limited", []).append("extraPeople")
        elif detailed:
            extra = self.net.additional_people(img)
            join_fragments(players, extra)
            if self.camera.penalty and (self.camera.corner is not None or self.camera.posts is not None):
                self.people.supplement(players, extra, self.camera.motion, t, h)
        height = np.median([p.h for p in players]) / h if players else 1
        # A pan may leave just two outfield players briefly in an otherwise
        # continuous wide shot. A hard cut has already reset the ball track.
        recent_view = self.camera.matrix is not None and t - self.ball.last <= 0.26
        wide_pan = (
            t - self.ball.last <= 0.45 and height <= (0.24 if recent_view else 0.18) and len(players) >= 2
        )
        if (len(players) < 3 and not wide_pan) or height > 0.33:
            frame["state"] = "close" if players else "off"
            return
        band = banner_box(img)
        auto = None if self.tripod or self.marked else players
        matrix = self.camera.register(self.net, img, t, auto)
        if (
            matrix is None
            and self.camera.posts is None
            and self.camera.corner is None
            and not wide_pan
            and (len(players) < 5 or height > 0.22)
        ):
            frame["state"] = "close"
            return
        if self.tripod:
            matrix = self.tripod.locate(self.camera.gray, t)
        elif self.marked:
            adjusted = self.marked.locate(self.camera.gray, t)
            if plausible_scale(adjusted, players):
                matrix = adjusted
                frame["calibrated"] = True
        if plausible_scale(matrix, players):
            frame["map"] = True
            if auto is not None and self.camera.pose is not None:
                frame["fieldLines"] = True
        else:
            # The screen-space detectors can still track the ball and posts.
            matrix = None
        if self.camera.posts is not None:
            base, high, side = self.camera.posts
            frame["posts"] = [*base.ravel().round(1).tolist(), round(float(high), 1), side]
        if self.camera.corner is not None:
            frame["corner"] = self.camera.corner.coordinates()
        if self.read.step(img, t, band, pressure=self.pressure):
            frame.setdefault("limited", []).append("banner")
        if self.read.shot_caption:
            frame["shotCaption"] = self.read.shot_caption
        if self.read.latest_clock and t - self.read.latest_clock[0] < 4:
            frame["clockAt"], frame["clock"], frame["period"] = self.read.latest_clock
        for p in players:
            p.color = shirt(img, p.box)
        self.kits.observe(players)
        if self.net.detail and h <= 540:
            self.kits.goal_kit(players, matrix)
        self.people.update(players, self.camera.motion, t, hold_keepers=self.net.detail and h <= 540)
        if doubts := doubtful_kits(players, img):
            frame["kitDoubts"] = doubts
        if self.net.specialist:
            choices = [(x, y, score * 0.46, k) for x, y, score, k in choices if score > 0.38]
        if self.net.specialist or self.net.detail or not any(c[2] > 0.42 for c in choices):
            choices.extend(self.net.ball_candidates(img))
        if self.net.specialist and h <= 540:
            if self.pressure == 2:
                frame.setdefault("limited", []).append("zoom")
            else:
                choices.extend(self.ball.zoom(img, self.net.ball_candidates, choices, self.camera, t))
        hidden = [band] if band else []
        if self.cfg.get("region"):
            x, y, a, b = self.cfg["region"]
            hidden.append((x * w, y * h, (x + a) * w, (y + b) * h))
        pos = self.ball.update(choices, players, self.camera, t, hidden)
        if self.net.detail and self.net.specialist and h <= 540:
            high = self.air.update(self.camera, players, hidden, choices, pos, t)
            if high is not None:
                # A ground track on the kicker's boot must not keep winning
                # while the real ball is passing high above the players.
                self.ball.high_position(high[0], self.air.velocity, t)
                pos = high
        ball_plane = self.tripod.rolling_ball() if self.tripod and matrix is not None and pos else matrix
        frame["owner"] = control(players, pos, matrix, ball_plane)
        if pos is not None:
            xy, conf, method = pos
            frame["b"] = [
                round(float(xy[0]), 1),
                round(float(xy[1]), 1),
                round(conf, 3),
                method,
                *(field_xy(ball_plane, xy) if method != "air" else []),
            ]
        frame["p"] = [
            [p.track, p.side, p.kind, *p.box.round().astype(int).tolist(), *field_xy(matrix, p.foot)]
            for p in players
        ]


def run(
    path: Path | None,
    options,
    *,
    info=None,
    vision=None,
    progress=None,
    proceed=None,
    cpu=False,
    profile=None,
    live=None,
):
    info = info or probe(path)
    cfg = settings(options, info["duration"])
    start, end = cfg["start"], cfg["end"]
    began = time.monotonic()
    cv.setNumThreads(2)
    vision = vision or Vision(cfg["mode"], cpu=cpu)
    tripod = None
    if profile:
        from .venue import from_file

        tripod = from_file(profile, path, info)
    marked = None
    if cfg.get("views"):
        if tripod:
            raise ValueError("카메라 보정은 장면 지정과 고정 카메라 설정 중 하나를 사용하세요.")
        marked = from_marks(path, info, cfg["views"], cfg.get("region"))
    app = Pipeline(cfg, vision, tripod=tripod, marked=marked)
    fps = vision.fps
    result = {
        "version": 1,
        "models": {
            "people": getattr(vision, "kind", ""),
            "ball": "ball11" if getattr(vision, "specialist", False) else "base",
            "pitch": "field",
            "captions": cfg["ocr"],
            "numbers": cfg["shirts"],
        },
        "info": info,
        "settings": cfg,
        "fps": fps,
        "colors": None,
        "frames": [],
        "events": [],
        "shirts": [],
        "marks": [],
        "complete": False,
    }
    if tripod:
        result["projection"] = {
            "method": "tripod",
            "name": tripod.profile["name"],
            "references": len(tripod.profile["references"]),
            "field": tripod.profile["field"],
        }
    elif marked:
        result["projection"] = {"method": "landmarks", "references": len(marked.refs)}

    display = KitDisplay() if live is not None and not cfg.get("colors") else None

    def snapshot():
        if display is not None:
            result["kitHistory"] = list(display.history)
        names = app.read.teams
        if app.pose:
            result["models"]["pose"] = app.pose.models
        if getattr(vision, "recovery", None) is not None:
            result["models"]["additionalPeople"] = "players"
        adjusted = dict(cfg)
        if live is not None:
            # Only expose the interval that has actually been sampled.
            duration = max(0.4, round(len(frames) / fps, 4))
            result["info"] = {**info, "duration": duration}
            result["stream"] = live.stats()
            if limited:
                result["stream"]["limited"] = limited
            adjusted["end"] = duration
        if names:
            home = names[0] if cfg["home"] == "홈" else cfg["home"]
            away = names[1] if cfg["away"] == "원정" else cfg["away"]
            if home != away:
                adjusted.update(home=home, away=away)
        result.update(
            settings=adjusted,
            detectedTeams=names,
            colors=app.kits.colors(),
            events=indexed(app.game, app.read),
            shirts=app.shirts.hints if app.shirts else [],
            marks=app.read.captures,
            finish=app.read.full_time,
            endHint=app.read.end_hint,
        )

    frames = result["frames"]
    last = -100
    limited = 0
    pressure = getattr(live, "pressure", None)
    samples = live if live is not None else decode(path, info, fps, start, end)
    for t, img in samples:
        if proceed and not proceed():
            break
        if img is None:
            frame = app.gap(t)
        elif pressure:
            frame = app.observe(t, img, pressure=pressure())
            limited += bool(frame.get("limited"))
        else:
            frame = app.observe(t, img)
        if display is not None and display.window and frame["state"] == "play":
            display.observe(frame["t"], app.kits.colors())
        frames.append(frame)
        if progress and (time.monotonic() - last > (0.20 if live is not None else 0.8) or len(frames) == 1):
            snapshot()
            progress(result)
            last = time.monotonic()
    else:
        result["complete"] = live is None or (not live.expired and len(frames) / fps >= 0.4)
    snapshot()
    result.update(
        summary=counts(frames, fps),
        elapsed=round(time.monotonic() - began, 2),
    )
    if progress:
        progress(result)
    return result
