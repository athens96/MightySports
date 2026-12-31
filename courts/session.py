"""Sequential court observations shared by the video reader and studio."""

from __future__ import annotations

import io
import math
import secrets
import threading
import time
from dataclasses import asdict
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, UnidentifiedImageError

from . import overhead, racket
from .detector import Networks, nms
from .features import Motion
from .flight import sightline
from .geometry import CourtCamera, finite
from .tracking import BallTracker, People, _conf, _unit, ball_contact, ground

MAX_BYTES = 4 * 1024 * 1024
MAX_FRAMES = 220000


def decode_frame(data, *, gray=False):
    if not 0 < len(data) <= MAX_BYTES:
        raise ValueError("JPEG 용량을 확인해 주세요.")
    try:
        with Image.open(io.BytesIO(data), formats=["JPEG"]) as img:
            w, h = img.size
            if (
                img.format != "JPEG"
                or min(w, h) < 90
                or max(w, h) > 3840
                or w * h > 4608000
            ):
                raise ValueError("영상 크기를 확인해 주세요.")
            img.verify()
        frame = cv.imdecode(
            np.frombuffer(data, dtype=np.uint8),
            (cv.IMREAD_GRAYSCALE if gray else cv.IMREAD_COLOR)
            | cv.IMREAD_IGNORE_ORIENTATION,
        )
        if frame is None or frame.shape[:2] != (h, w):
            raise ValueError("표본이 손상되었습니다.")
        return frame
    except (
        OSError,
        Image.DecompressionBombError,
        UnidentifiedImageError,
        cv.error,
    ) as exc:
        raise ValueError("분석에 사용할 JPEG 영상 표본이 필요합니다.") from exc


def _motion_images(data, frame):
    """Two reduced grayscale exposures from the same crop, newer first."""
    strip = decode_frame(data, gray=True)
    height, width = strip.shape
    h, w = frame.shape[:2]
    half = height // 2
    if (
        height % 2
        or not 90 <= half <= 720
        or width > 1280
        or abs(half * w - width * h) > 2 * max(w, h)
    ):
        raise ValueError("보조 영상의 비율과 크기를 확인하세요.")
    return strip[:half], strip[half:]


def resize(image, mode):
    h, w = image.shape[:2]
    ratio = min(1, {"fast": 1280, "auto": 2048, "detail": 2880}[mode] / max(w, h))
    if ratio == 1:
        return image
    return cv.resize(
        image, (round(w * ratio), round(h * ratio)), interpolation=cv.INTER_AREA
    )


def _tiles(nets, key, frame, n):
    if n == 1:
        return nets.predict(key, frame)
    w = frame.shape[1]
    result = []
    for i in range(n):
        x = max(0, int((i - 0.13) * w / n))
        end = min(w, int((i + 1.13) * w / n))
        for b in nets.predict(key, frame[:, x:end]):
            if (x > 0 and b.bounds[0] < 2) or (end < w and b.bounds[2] >= end - x - 3):
                continue
            result.append(b.translate(x, 0))
    return nms(result, 0.45)


def _add_poses(boxes, poses, supplement):
    candidates = [q for q in boxes if q.kind == "person"]
    claimed = set()
    for pose in poses:
        nearest, slot = min(
            (
                (math.dist(q.center, pose.center) / q.height, i)
                for i, q in enumerate(candidates)
                if i not in claimed
            ),
            default=(1.0, -1),
        )
        if nearest < 0.36:
            candidates[slot].joints = pose.joints
            claimed.add(slot)
        elif (
            supplement
            and pose.score > 0.49
            and all(
                math.dist(q.center, pose.center) > q.height * 0.31
                for q in boxes
                if q.kind in ("referee", "person")
            )
        ):
            pose.score *= 0.79
            boxes.append(pose)


def get_observations(nets, frame, cfg, plane=None, *, tennis_ball=True):
    h, w = frame.shape[:2]
    panoramic = w / h > 3.05
    if cfg.sport == "basketball":
        n = (
            {"fast": 2, "auto": 3, "detail": 5}[cfg.mode]
            if panoramic
            else 2
            if cfg.mode == "detail" and w / h > 1.32
            else 1
        )
        boxes = _tiles(nets, "basketball", frame, n)
        if cfg.mode == "detail" or (cfg.mode == "auto" and not panoramic):
            poses = _tiles(nets, "rtmo", frame, 3 if panoramic else 1)
            _add_poses(boxes, poses, cfg.mode == "detail" and not panoramic)
        return boxes
    area = plane.tennis_view() if plane and w > 800 and cfg.mode != "fast" else None
    if area:
        left, top, right, bottom, scale = area
        span = right - left
        n = min(
            3 if cfg.mode == "detail" else 2,
            max(1, math.ceil(span / (scale * (16 if cfg.mode == "detail" else 21)))),
        )
        if cfg.camera == "pan" and cfg.mode == "detail" and span > 800:
            n = max(2, n)
        region = frame[top:bottom, left:right]
        poses = [b.translate(left, top) for b in _tiles(nets, "rtmo", region, n)]
        end = plane.distant_end()
        if end is not None:
            l, top, r, bot, sign = end
            players = [
                p
                for p in poses
                if (xy := plane.field(p.foot))
                and plane.playable(xy)
                and (xy[0] - 11.885) * sign > 0.2
                and -0.5 < xy[1] < 11.47
                and -5.8 < xy[0] < 29.57
            ]
            if len(players) < (1 if cfg.match == "singles" else 2):
                poses.extend(
                    p.translate(l, top)
                    for p in nets.predict("rtmo", frame[top:bot, l:r])
                    if p.bounds[3] < bot - top - 3
                )
    else:
        poses = _tiles(
            nets, "rtmo", frame, 2 if cfg.mode == "detail" and w > h * 1.35 else 1
        )
    poses = nms(poses, 0.4)
    if not poses:
        poses = nets.predict("movenet", frame)
    if not tennis_ball:
        return poses
    balls = nets.predict("tennis", frame)
    if cfg.mode == "detail" and w >= 1200:
        balls = nms(balls + _tiles(nets, "tennis", frame, 2), 0.33)
    return [*poses, *balls]


def _marker(b, w, h):
    u, v = b.center
    return {
        "u": _unit(u / w),
        "v": _unit(v / h),
        "w": _unit(b.width / w),
        "h": _unit(b.height / h),
        "q": _conf(b.score),
    }


def _ball(b, plane, w, h):
    if not b:
        return None
    xy = plane.field(b.center) if plane else None
    if xy and max(abs(xy[0]), abs(xy[1])) > 65:
        xy = None
    x, y = ground(xy)
    ray = sightline(plane, b.center)
    return {
        **_marker(b, w, h),
        **({"ray": ray} if ray else {}),
        "source": b.source,
        "projection": "floor-ray" if xy else None,
        "x": x,
        "y": y,
    }


class Session:
    def __init__(self, cfg, nets=None):
        self.cfg = cfg
        self.nets = nets or Networks()
        self.camera = CourtCamera(cfg)
        self.people = People(cfg)
        self.balls = BallTracker(cfg)
        self.aerial = overhead.Ball()
        self.window = (
            racket.Window()
            if cfg.sport == "tennis" and hasattr(self.nets, "racket_candidates")
            else None
        )
        self.rally = racket.Rally() if self.window else None
        self.color = Motion(cfg)
        self.watcher = (
            self.nets.watcher(cfg.sport) if hasattr(self.nets, "watcher") else None
        )
        self.count = 0

    def _track_view(self):
        # The rigid view belongs to one scene. Keep the original configuration
        # for export and the session-wide counter for player identities.
        tracking = self.camera.side_cfg or self.cfg
        if self.people.cfg != tracking:
            self.people.cfg = tracking
            self.balls = BallTracker(tracking)
        return tracking

    def step(self, image, t, *, history=None):
        if self.count >= MAX_FRAMES:
            raise ValueError(
                "한 회차의 기록 한도에 도달했습니다. 다음 구간을 시작하세요."
            )
        if not finite(t) or t > 86400:
            raise ValueError("표본 시각을 확인해 주세요.")
        image = resize(image, self.cfg.mode)
        h, w = image.shape[:2]
        shot = self.camera.update(image, t)
        tracking = self._track_view()
        self.count += 1
        active = shot.status in ("play", "unmapped")
        from_above = (
            self.nets.overhead(image, self.cfg.mode)
            if active and hasattr(self.nets, "overhead") and overhead.view(shot.plane)
            else None
        )
        temporal = capture = None
        if self.window is not None:
            window = self.window.update(image, t, shot, self.cfg.mode, history=history)
            if window:
                temporal = self.nets.racket_candidates(window, (w, h))
                if self.window.using_capture:
                    capture = window
            else:
                self.rally.update(t, shot, [], (w, h))
        use_legacy = (
            temporal is None or self.cfg.mode == "detail" or self.balls.pan is not None
        )
        boxes = (
            from_above
            if from_above is not None
            else (
                get_observations(
                    self.nets, image, tracking, shot.plane, tennis_ball=use_legacy
                )
                if active
                else []
            )
        )
        seen = self.people.update(image, t, shot, boxes)
        if (
            self.camera.auto is not None
            and shot.plane is not None
            and from_above is None
            and not seen
            # During a continuous pan only a line judge may remain in view
            # for a few frames. Never carry this exception over a camera cut.
            and not (
                self.camera.side_cfg is not None
                and shot.step is not None
                and any(t - track.time <= 0.35 for track in self.people.tracks)
            )
            and any(
                b.kind == "person" and b.score >= 0.55 and b.height >= max(12, 0.04 * h)
                for b in boxes
            )
        ):
            # A highlight can cut to a bench or a close-up while court
            # markings are still in the background. Preserve the detections.
            shot = self.camera.reject_auto_fit()
            self._track_view()
            seen = self.people.update(image, t, shot, boxes)
        extra = None
        if (
            active
            and from_above is None
            and self.cfg.sport == "basketball"
            and w / h <= 3.05
            and hasattr(self.nets, "basketball_candidates")
        ):
            rims = [q for q in boxes if q.kind == "rim"]
            extra = self.nets.basketball_candidates(image, seen, rims, self.cfg.mode)
        if extra is not None:
            # An empty heat map is a negative observation. A coloured line
            # under moving feet must not replace it as the ball.
            boxes = [q for q in boxes if q.kind != "ball" or q.score >= 0.25]
            boxes.extend(extra)
            if hasattr(self.nets, "basketball_focus"):
                focus = self.balls.basket_window(t, shot, boxes)
                if focus is not None:
                    boxes.extend(self.nets.basketball_focus(image, *focus))
        elif (
            self.cfg.mode != "fast"
            and from_above is None
            and (temporal is None or self.balls.pan is not None)
        ):
            boxes.extend(self.color.observe(image, t, shot, seen))
        if temporal is not None:
            boxes.extend(temporal)
        if temporal is not None and self.balls.pan is None:
            obj = self.rally.update(t, shot, boxes, (w, h), capture=capture)
        elif from_above is None:
            self.aerial.clear()
            obj = self.balls.update(image, t, shot, boxes, seen)
        else:
            obj = self.aerial.update(t, shot, boxes)
        contact = ball_contact(seen, obj, self.cfg)
        action = {}
        if self.watcher and from_above is None:
            watch, run = self.watcher
            score = watch.update(image, t, shot, seen, obj, run)
            # Present while the players are being read, even between two scores.
            # Without it the ball rule decides alone.
            if shot.status == "play" and score is not None:
                action = {watch.name: score or None}
        return {
            "t": round(t, 4),
            "scene": shot.scene,
            "status": shot.status,
            "reason": shot.reason,
            "align": _conf(shot.quality),
            "players": [p.packet(w, h) for p in seen],
            "ball": _ball(obj, shot.plane, w, h),
            "rims": [_marker(b, w, h) for b in boxes if b.kind == "rim"][:2],
            "contact": contact,
            **action,
        }


class Registry:
    """Bounded local sessions. Each stream owns its motion and short frame history."""

    def __init__(self, nets=None, limit=4, ttl=240, clock=time.monotonic):
        self.lock = threading.Lock()
        self.nets = nets or Networks()
        self.limit = limit
        self.ttl = ttl
        self.clock = clock
        self.items = {}

    def _prune(self):
        now = self.clock()
        for key, (_, t, gate) in list(self.items.items()):
            if now - t > self.ttl and not gate.locked():
                del self.items[key]

    def start(self, cfg):
        with self.lock:
            self._prune()
            if len(self.items) >= self.limit:
                raise RuntimeError("열려 있는 분석을 하나 종료해 주세요.")
            key = secrets.token_hex(12)
            self.items[key] = (Session(cfg, self.nets), self.clock(), threading.Lock())
            return key

    def sample(self, key, t, data, *, history=None):
        return self._submit(key, t, data, False, history)

    def reference(self, key, data):
        return self._submit(key, None, data, True)

    def _submit(self, key, t, data, reference, history=None):
        with self.lock:
            self._prune()
            session, _, gate = self.items[key]
            if not gate.acquire(blocking=False):
                raise RuntimeError("이전 표본 처리 중입니다.")
            self.items[key] = (session, self.clock(), gate)
        try:
            if history is not None and (
                session.cfg.sport != "tennis" or len(data) + len(history) > MAX_BYTES
            ):
                raise ValueError("테니스 보조 영상 표본을 확인하세요.")
            pic = decode_frame(data)
            if reference:
                session.camera.calibrate(resize(pic, session.cfg.mode))
                return {"ready": True}
            if history is not None:
                return session.step(pic, t, history=_motion_images(history, pic))
            return session.step(pic, t)
        finally:
            gate.release()

    def end(self, key):
        with self.lock:
            self.items.pop(key, None)


def _timed_frames(source, start, fps):
    """Read presentation times. Some backends seek using the mean frame rate."""
    back = 1.0
    idx = max(0, math.floor((start - back) * fps))
    seeking = idx > 0
    prev = None
    while True:
        if seeking and not source.set(cv.CAP_PROP_POS_FRAMES, idx):
            raise ValueError("영상의 시작 지점을 찾을 수 없습니다.")
        if not source.grab():
            return
        measured = source.get(cv.CAP_PROP_POS_MSEC) / 1000
        # A backend without media timestamps reports 0 on every frame.
        t = measured if finite(measured) and measured > 0 else idx / fps
        if seeking and idx > 0 and t > start + 1e-6:
            back = max(back * 2, back + (t - start) * 1.25)
            idx = max(0, math.floor((start - back) * fps))
            continue
        seeking = False
        idx += 1
        if prev is not None and t < prev - 0.001:
            raise ValueError(
                "파일에 기록된 영상 시각이 역행합니다. 구간을 다시 확인하세요."
            )
        if prev is None or t > prev + 0.00005:
            yield t
            prev = t


def analyse_clip(path, cfg, start=0.0, end=None, nets=None, teams=None, progress=None):
    path = Path(path)
    if not path.is_file():
        raise ValueError("영상을 찾을 수 없습니다.")
    if (
        not finite(start)
        or not 0 <= start < 86400
        or (end is not None and (not finite(end) or not start < end <= 86400))
    ):
        raise ValueError("분석할 구간을 확인해 주세요.")
    source = cv.VideoCapture(str(path))
    try:
        fps = source.get(cv.CAP_PROP_FPS)
        if not source.isOpened() or not 0.01 < fps <= 1000:
            raise ValueError("영상 속도를 읽을 수 없습니다.")
        n = source.get(cv.CAP_PROP_FRAME_COUNT)
        frames = []
        session = Session(cfg, nets)
        expected = start
        period = 1 / min(fps, cfg.fps)
        for t in _timed_frames(source, start, fps):
            if t >= 86400 or end is not None and t >= end - 1e-6:
                break
            if t < expected - 1e-6:
                continue
            ok, im = source.retrieve()
            if not ok:
                continue
            frames.append(session.step(im, t))
            expected = start + (math.floor((t - start + 1e-6) * cfg.fps) + 1) / cfg.fps
            if progress:
                progress(frames[-1], min(end or 86400, n / fps if n > 0 else t))
        if not frames:
            raise ValueError("이 구간에서 영상 표본을 얻지 못했습니다.")
        return {
            "format": "sports-vision.court",
            "version": 1,
            "sport": cfg.sport,
            "config": asdict(cfg),
            "teams": teams or ["A", "B"],
            "source": "file",
            "fps": round(fps, 4),
            "frames": frames,
            "edits": [],
            "notes": [],
            "duration": round(
                max(
                    frames[-1]["t"],
                    min(
                        end or 86400,
                        n / fps if n > 0 else 86400,
                        frames[-1]["t"] + period,
                    ),
                ),
                4,
            ),
        }
    finally:
        source.release()
