"""Court calibration and cut-aware camera motion. No default pitch mapping."""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

import cv2 as cv
import numpy as np

from .autocourt import AutoCourt
from .pan import calibrate


@lru_cache
def court_shapes():
    file = Path(__file__).resolve().parents[1] / "web" / "court-geometry.json"
    return json.loads(file.read_text(encoding="utf-8"))


def finite(n):
    return type(n) in (int, float) and -1e9 < n < 1e9


def _option(data, key, allowed):
    value = data.get(key, allowed[0])
    if value not in allowed:
        raise ValueError(f"{key} 설정을 확인해 주세요.")
    return value


@dataclass(frozen=True)
class Settings:
    sport: str
    view: str
    camera: str
    mode: str
    fps: float
    anchors: tuple
    colors: tuple
    match: str
    attack: int = 0
    autoCourt: bool = False

    @classmethod
    def from_dict(cls, data):
        if not isinstance(data, dict):
            raise TypeError("코트 설정이 필요합니다.")
        sport = data.get("sport")
        if sport not in ("basketball", "tennis"):
            raise ValueError("지원하는 종목을 선택해 주세요.")
        camera = _option(data, "camera", ("follow", "fixed", "pan"))
        mode = _option(data, "mode", ("auto", "detail", "fast"))
        match = _option(data, "match", ("singles", "doubles"))
        fps = data.get("fps", 10 if sport == "basketball" else 15)
        if not finite(fps) or not 2 <= fps <= 60:
            raise ValueError("표본 속도는 2~60 범위입니다.")
        view = _option(data, "view", tuple(court_shapes()[sport]["regions"]))
        points = data.get("anchors", [])
        if not isinstance(points, (tuple, list)) or len(points) not in (0, 4):
            raise ValueError("코트 기준점 4개가 필요합니다.")
        auto = data.get("autoCourt", False)
        if type(auto) is not bool or (auto and (points or camera == "pan")):
            raise ValueError("코트 자동 탐색 설정을 확인해 주세요.")
        anchors = ()
        if points:
            if any(
                not isinstance(p, (list, tuple))
                or len(p) != 2
                or not all(finite(v) and 0 <= v <= 1 for v in p)
                for p in points
            ):
                raise ValueError("영상 안쪽의 기준점을 선택해 주세요.")
            p = np.array(points, np.float32)
            if (
                not cv.isContourConvex(p)
                or cv.contourArea(p) < 0.006
                or min(np.linalg.norm(p - np.roll(p, 1, axis=0), axis=1)) < 0.022
            ):
                raise ValueError(
                    "기준점이 너무 가깝거나 순서가 다릅니다. 안내 순서대로 네 모서리를 선택해 주세요."
                )
            anchors = tuple(map(tuple, points))
        colors = data.get("colors", [])
        if (
            not isinstance(colors, (list, tuple))
            or len(colors) not in (0, 2)
            or any(
                not isinstance(x, str) or not re.fullmatch(r"#[a-fA-F0-9]{6}", x)
                for x in colors
            )
        ):
            raise ValueError("두 팀 유니폼 색을 지정해 주세요.")
        colors = tuple(x.lower() for x in colors)
        if colors and colors[0] == colors[1]:
            raise ValueError("두 팀 색이 동일합니다.")
        attack = data.get("attack", 0)
        if type(attack) is not int or attack not in (-1, 0, 1):
            raise ValueError("공격 방향은 -1, 0, 1 중 하나입니다.")
        if sport == "basketball" and match != "singles":
            raise ValueError("농구에는 복식 설정을 사용할 수 없습니다.")
        return cls(
            sport, view, camera, mode, float(fps), anchors, colors, match, attack, auto
        )

    @property
    def size(self):
        return court_shapes()[self.sport]["size"]

    @property
    def region(self):
        _, x, y, a, b = court_shapes()[self.sport]["regions"][self.view]
        return ((x, y), (a, y), (a, b), (x, b))


def _point(m, xy):
    x, y = xy
    z = m[2, 0] * x + m[2, 1] * y + m[2, 2]
    if abs(z) < 1e-8:
        return None
    p = (
        (m[0, 0] * x + m[0, 1] * y + m[0, 2]) / z,
        (m[1, 0] * x + m[1, 1] * y + m[1, 2]) / z,
    )
    return tuple(map(float, p)) if all(abs(v) < 1e7 for v in p) else None


class Geometry:
    def __init__(self, cfg, width, height, warp=None, *, rays=None, matrix=None):
        self.cfg = cfg
        self.width, self.height = width, height
        self.lens = None
        if matrix is not None:
            self.matrix = matrix
            self.inverse = np.linalg.inv(matrix)
            return
        if rays is not None:
            self.lens, self.matrix = rays
            self.inverse = np.linalg.inv(self.matrix)
            return
        src = np.array(cfg.anchors, np.float32) * np.array([width, height], np.float32)
        world = np.array(cfg.region, np.float32)
        mat = cv.getPerspectiveTransform(world, src)
        if warp is not None:
            mat = warp @ mat
        self.matrix = mat
        self.inverse = np.linalg.inv(mat)

    def field(self, pixel):
        if self.lens:
            pixel = self.lens.unproject(pixel)
        return _point(self.inverse, pixel) if pixel is not None else None

    def pixel(self, field):
        if self.lens:
            row = self.matrix[2]
            if row[0] * field[0] + row[1] * field[1] + row[2] <= 0.01:
                return None
        point = _point(self.matrix, field)
        return self.lens.project(point) if self.lens and point else point

    def playable(self, xy):
        if xy is None:
            return False
        w, h = self.cfg.size
        a, b = (7.5, 4) if self.cfg.sport == "tennis" else (1.25, 1.15)
        return -a <= xy[0] <= w + a and -b <= xy[1] <= h + b

    def scale(self, xy):
        """Pixels per metre across a player's body, estimated on the floor."""
        x, y = xy
        c = self.pixel((x, y))
        u = self.pixel((x + 1, y))
        v = self.pixel((x, y + 1))
        if c is None or u is None or v is None:
            return 0
        return math.hypot(u[0] - c[0], v[0] - c[0])

    def airborne(self, center, diameter, blur=False):
        """Plausible viewing ray, without assuming the ball touched the floor."""
        if self.cfg.sport != "tennis":
            return True
        u, v = center
        if not 2 < u < self.width - 2 or v < 3:
            return False
        # An airborne ball may project beyond the far baseline. Sample points
        # beneath its centre. This assumes the camera's vertical is near upright.
        w, h = self.cfg.size
        for offset in (0, 0.014, 0.033, 0.066, 0.105, 0.165, 0.24, 0.34, 0.48, 0.65):
            drop = offset * self.height
            xy = self.field((u, v + drop))
            if xy is None:
                continue
            x, y = xy
            if not (-6.6 < x < w + 6.6 and -2.7 < y < h + 2.7):
                continue
            scale = self.scale(xy)
            if (
                0.012 * scale <= diameter <= (0.245 if blur else 0.158) * scale
                and drop < 5.2 * scale
            ):
                return True
        return False

    def distant_end(self):
        """Extra end-on crop when perspective compresses the distant receiver."""
        w, h = self.cfg.size
        a, b = self.scale((0, h * 0.5)), self.scale((w, h * 0.5))
        if min(a, b) < 9 or max(a, b) < min(a, b) * 1.3:
            return None
        scale = min(a, b)
        key = 1 if a > b else -1
        baseline = w if key == 1 else 0
        center = self.pixel((baseline, h * 0.5))
        if center is None:
            return None
        u, v = center
        left = max(0, round(u - scale * 7.4))
        right = min(self.width, round(u + scale * 7.4))
        top = max(0, round(v - scale * 4.1))
        bottom = min(self.height, round(v + scale * 2.6))
        if right - left < 178 or bottom - top < 100 or right - left > self.width * 0.82:
            return None
        return left, top, right, bottom, key

    def tennis_view(self):
        """Visible portion of the play envelope, including space behind baselines."""
        w, h = self.cfg.size
        pixels = []
        for x in np.linspace(-4.8, w + 4.8, 19):
            for y in np.linspace(-1.8, h + 1.8, 9):
                p = self.pixel((x, y))
                if not p:
                    continue
                u, v = p
                if (
                    not -0.12 * self.width < u < 1.12 * self.width
                    or not 0 < v < self.height * 1.2
                ):
                    continue
                scale = self.scale((x, y))
                if 6 < scale < self.height * 0.55:
                    pixels.append((u, v, scale))
        if not pixels:
            return None
        a = np.array(pixels)
        pad = max(16, float(np.median(a[:, 2])))
        l = max(0, int(min(a[:, 0]) - 2 * pad))
        r = min(self.width, int(max(a[:, 0]) + 2 * pad))
        top = max(0, int(min(a[:, 1] - a[:, 2] * 2.45) - pad * 0.4))
        bottom = min(self.height, int(max(a[:, 1]) + pad * 0.3))
        if r - l < 144 or bottom - top < 90:
            return None
        return l, top, r, bottom, pad


@dataclass
class Shot:
    status: str
    scene: int
    plane: Geometry | None
    step: np.ndarray | None = None
    quality: float = 0.0
    reason: str = ""


def _mat(M):
    return np.vstack((M, [0, 0, 1.0])) if M.shape == (2, 3) else M


def _pixels(frame):
    h, w = frame.shape[:2]
    r = min(1, 880 / w, 540 / h)
    gray = cv.cvtColor(
        cv.resize(
            frame,
            (max(1, round(w * r)), max(1, round(h * r))),
            interpolation=cv.INTER_AREA,
        ),
        cv.COLOR_BGR2GRAY,
    )
    return gray, np.diag([gray.shape[1] / w, gray.shape[0] / h, 1.0])


def _landmarks(gray):
    h, w = gray.shape
    mask = np.zeros_like(gray)
    mask[int(h * 0.09) : int(h * 0.96), int(w * 0.035) : int(w * 0.965)] = 255
    pts = cv.goodFeaturesToTrack(gray, 300, 0.009, 7, mask=mask, blockSize=5)
    return pts


def _motion(before, after, matches=None, shift=None):
    """Require bidirectional flow, spatial coverage and geometric agreement."""
    if before.shape != after.shape:
        return None, 0.0
    if cv.mean(cv.absdiff(before, after))[0] < 1.1:
        return np.eye(3), 1.0
    h, w = before.shape
    a = _landmarks(before)
    if a is None or len(a) < 10:
        return None, 0.0
    opts = {
        "winSize": (21, 21),
        "maxLevel": 3,
        "criteria": (cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 20, 0.02),
    }
    initial = backward = None
    if shift is not None:
        # A repeated frame can put the next displacement outside the optical
        # flow pyramid. Seed *both* directions. Still require round-trip fit.
        opts.update(flags=cv.OPTFLOW_USE_INITIAL_FLOW, maxLevel=2)
        initial = a + np.asarray(shift, np.float32)
        backward = a.copy()
    b, ok, err = cv.calcOpticalFlowPyrLK(before, after, a, initial, **opts)
    rev, back, _ = cv.calcOpticalFlowPyrLK(after, before, b, backward, **opts)
    good = (
        (ok.ravel() > 0)
        & (back.ravel() > 0)
        & (err.ravel() < 23)
        & (np.linalg.norm(a - rev, axis=2).ravel() < 1.45)
    )
    if good.sum() < max(9, len(a) * 0.22):
        return None, 0.0
    first = a[good, 0]
    second = b[good, 0]
    M, inliers = cv.estimateAffinePartial2D(
        first, second, method=cv.RANSAC, ransacReprojThreshold=2.6
    )
    if M is None:
        return None, 0.0
    M = _mat(M)
    filt = inliers.ravel() > 0
    if shift is not None and matches is not None and len(first) > 32:
        # A long pan changes perspective across the image. A similarity
        # alone can reject matches on one side of an otherwise rigid turn.
        H, inliers = cv.findHomography(first, second, cv.RANSAC, 2.1)
        if (
            H is not None
            and inliers.mean() > 0.65
            and abs(H[2, 0]) * w + abs(H[2, 1]) * h < 0.28
            and 0.6 < np.linalg.det(H[:2, :2]) < 1.6
        ):
            M = H
            filt = inliers.ravel() > 0
    if filt.sum() < 8 or filt.mean() < 0.39:
        return None, 0.0
    spread = np.ptp(first[filt], axis=0)
    if spread[0] < w * 0.22 or spread[1] < h * 0.15:
        return None, 0.0
    if (
        abs(M[0, 1]) > 0.14
        or not 0.8 < M[0, 0] < 1.23
        or abs(M[0, 2]) > w * 0.32
        or abs(M[1, 2]) > h * 0.32
    ):
        return None, 0.0
    # Perspective variation across wide pans can exceed a similarity transform.
    # Use the higher degree model only when it improves distributed evidence.
    if len(first) > 35 and filt.mean() < 0.84:
        H, ok = cv.findHomography(first, second, cv.RANSAC, 2.1)
        if (
            H is not None
            and ok.sum() > filt.sum() * 1.13
            and abs(H[2, 0]) * w + abs(H[2, 1]) * h < 0.12
        ):
            bounds = np.array([[[0, 0], [w, 0], [w, h], [0, h]]], np.float32)
            dev = cv.perspectiveTransform(bounds, M) - cv.perspectiveTransform(
                bounds, H
            )
            if np.linalg.norm(dev, axis=2).max() < 0.08 * w:
                M = H
                filt = ok.ravel() > 0
    if (
        abs(M[0, 2]) < 0.38
        and abs(M[1, 2]) < 0.38
        and abs(M[0, 0] - 1) < 0.0009
        and abs(M[0, 1]) < 0.0009
    ):
        M = np.eye(3)
    if matches is not None:
        matches.append((first, second))
    return M, float(filt.sum() / len(a))


def _pan_hint(before, after):
    """Seed a second flow attempt when the camera outruns its search window."""
    h, w = before.shape
    orb = cv.ORB_create(nfeatures=950, fastThreshold=13, edgeThreshold=17)
    # Avoid a stationary score strip across the bottom of the broadcast.
    a, u = orb.detectAndCompute(before[: int(h * 0.82)], None)
    b, v = orb.detectAndCompute(after[: int(h * 0.82)], None)
    if u is None or v is None or min(len(u), len(v)) < 25:
        return None
    pairs = cv.BFMatcher(cv.NORM_HAMMING).knnMatch(u, v, k=2)
    good = [
        (a[m.queryIdx].pt, b[m.trainIdx].pt)
        for m, n in pairs
        if m.distance < min(64, 0.765 * n.distance)
    ]
    if len(good) < 11:
        return None
    src, dst = np.float32(good).transpose(1, 0, 2)
    _, inside = cv.findHomography(src, dst, cv.RANSAC, 3.15)
    if inside is None or inside.sum() < 11 or inside.mean() < 0.4:
        return None
    keep = inside.ravel() != 0
    width, height = np.ptp(src[keep], axis=0)
    if width < 0.26 * w or height < 0.14 * h:
        return None
    # A hint never accepts a transform. The ordinary forward/backward check
    # still needs to find a distributed, consistent set of inliers.
    return np.median(dst[keep] - src[keep], axis=0)


def _similar(gray, other):
    if other is None or gray.shape != other.shape:
        return False
    diff = cv.absdiff(gray, other)
    return (
        cv.mean(diff)[0] < 20
        and cv.countNonZero((diff > 28).astype(np.uint8)) < 0.23 * diff.size
    )


def _blank(frame, gray):
    return (
        max(frame.shape[:2]) < 128
        or gray.std() < 4.5
        or gray.mean() < 7
        or gray.mean() > 250
    )


@lru_cache(maxsize=1)
def _tennis_marks():
    """Sample baselines, sidelines and service markings in court metres."""
    lines = [((x, 0), (x, 10.97)) for x in (0, 23.77)]
    lines += [((0, y), (23.77, y)) for y in (0, 1.37, 9.6, 10.97)]
    lines += [((x, 1.37), (x, 9.6)) for x in (5.485, 18.285)]
    lines.append(((5.485, 5.485), (18.285, 5.485)))
    start, end = np.array(lines).transpose(1, 0, 2)
    points = np.linspace(start, end, 32, axis=1).reshape(-1, 2)
    return np.column_stack((points, np.ones(len(points))))


def _side_support(plane, gray):
    """Best fraction of a painted line still visible, or None off screen."""
    h, w = gray.shape
    rays = _tennis_marks() @ plane.matrix.T
    front = rays[:, 2] > 0.01
    uv = plane.lens.model.project(rays[front, :2] / rays[front, 2:])
    x, y = np.rint(uv * w + (w / 2, h / 2)).astype(int).T
    inside = (x >= 0) & (x < w) & (y >= 0) & (y < h)
    if not inside.any():
        return None
    paint = cv.morphologyEx(gray, cv.MORPH_TOPHAT, np.ones((9, 9), np.uint8))
    bright = (paint > 15) & (gray > 102)
    near = cv.dilate(bright.astype(np.uint8), np.ones((13, 13), np.uint8))
    hits = np.zeros(len(rays), bool)
    hits[np.flatnonzero(front)[inside]] = near[y[inside], x[inside]]
    return hits.reshape(-1, 32).mean(axis=1).max()


class CourtCamera:
    """Hold a reference for relocking. Gaps invalidate continuity even after relock."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.scene = 0
        self.t = None
        self.prev = None
        self.reference = None
        self.warp = None
        self.size = None
        self.last_lock = -1.0
        self.last_marks = -1.0
        self.pan = None
        self.side_cfg = None
        self.auto = AutoCourt(cfg.sport) if cfg.autoCourt else None

    def _start_side(self, fit, gray, w, h, t):
        """Use the observed rectangle as a rigid pan reference for this shot only."""
        cfg = replace(self.cfg, autoCourt=False, camera="pan", view=fit.kind)
        corners = [_point(fit.matrix, p) for p in cfg.region]
        if any(p is None for p in corners):
            return False
        points = np.array(corners) / gray.shape[::-1]
        # A short crop can hide the near baseline corner. Require the other
        # three intersections and strong line evidence including the T.
        cropped = (points[:, 0] < 0) | (points[:, 0] > 1)
        if not ((points[:, 1] >= 0) & (points[:, 1] <= 1)).all():
            return False
        if fit.partial:
            if (
                cropped.sum() > 1
                or points[:, 0].min() < -0.10
                or points[:, 0].max() > 1.10
            ):
                return False
        elif cropped.any() and (
            fit.quality < 0.9
            or cropped.sum() != 1
            or not cropped[3 if fit.kind == "leftBack" else 2]
            or points[:, 0].min() < -0.05
            or points[:, 0].max() > 1.05
        ):
            return False
        cfg = replace(cfg, anchors=tuple(map(tuple, points)))
        try:
            self.pan = calibrate(cfg, w, h)
        except ValueError:
            return False
        self.side_cfg = cfg
        self.last_marks = t
        self.reference, self.last_lock = gray, t
        return True

    def _drop_auto(self):
        self.auto.fit = self.auto.pending = None
        self.side_cfg = self.pan = self.warp = None

    def reject_auto_fit(self):
        """Keep the picture when the court mapping loses support."""
        self._drop_auto()
        self.scene += 1
        return Shot("unmapped", self.scene, None, reason="anchors")

    def calibrate(self, frame):
        if self.t is not None or self.reference is not None:
            raise ValueError("보정 화면은 경기 분석 전 한 번만 지정할 수 있습니다.")
        gray, _ = _pixels(frame)
        if _blank(frame, gray):
            raise ValueError("코트가 보이는 화면으로 보정해 주세요.")
        self.reference = gray

    def _pan_view(self, gray, t, w, h, scale, step, quality, spin, transition):
        # The inter-frame image transform is still used by the motion detector.
        # Only the 3-D rotation accumulates in the camera's court calibration.
        if self.pan is None:
            self.pan = calibrate(self.cfg, w, h)
        lens, base = self.pan
        rotation = None
        if not transition and self.warp is not None and spin is not None:
            rotation = spin @ self.warp
        reason = ""
        if self.reference is gray:
            rotation = np.eye(3)
            quality = 1.0
        elif rotation is None or t - self.last_lock > 1.15:
            reference = []
            matrix, q = _motion(self.reference, gray, reference)
            rigid = lens.align(reference, gray.shape) if matrix is not None else None
            if rigid is None and rotation is None:
                found = lens.sweep(self.reference, gray)
                if found is not None:
                    rigid, _, q = found
            if rigid is not None:
                # An abrupt change in viewing direction invalidates track IDs.
                if rotation is not None and np.linalg.norm(rigid - rotation) > 0.085:
                    self.scene += 1
                    step = None
                rotation = rigid
                quality = q
                self.last_lock = t
                reason = "relock"
        if rotation is None or t - self.last_lock > 25:
            if self.warp is not None and not transition:
                self.scene += 1
            self.warp = None
            return Shot("cut", self.scene, None, reason="camera")
        if self.warp is None and not transition:
            self.scene += 1
        self.warp = rotation
        plane = Geometry(
            self.side_cfg or self.cfg, w, h, rays=(lens.at(w, h), rotation @ base)
        )
        if self.side_cfg is not None:
            reason = "auto-" + self.side_cfg.view
        transform = None if step is None else np.linalg.inv(scale) @ step @ scale
        return Shot("play", self.scene, plane, transform, quality, reason)

    def update(self, frame, t):
        if not finite(t) or t < 0 or (self.t is not None and t <= self.t):
            raise ValueError("분석 시각은 초 단위로 증가해야 합니다.")
        gray, S = _pixels(frame)
        h, w = frame.shape[:2]
        gap = self.t is not None and (
            t - self.t > max(0.55, 1.6 / self.cfg.fps) or (w, h) != self.size
        )
        self.size = w, h
        self.t = t
        prev = self.prev if not gap else None
        transition = prev is None
        if _blank(frame, gray):
            if self.auto is not None:
                self._drop_auto()
            if self.prev is not None:
                self.scene += 1
            self.prev = self.warp = None
            return Shot("off", self.scene, None, reason="blank")
        if self.reference is None:
            self.reference = gray
            self.last_lock = t
        fixed = self.cfg.camera == "fixed"
        spin = None
        matches = [] if self.cfg.camera == "pan" or self.side_cfg is not None else None
        step = None
        quality = 0.0
        if prev is not None:
            if fixed and _similar(gray, prev):
                step, quality = np.eye(3), 1.0
            else:
                step, quality = _motion(prev, gray, matches)
                if (
                    step is None
                    and self.auto is not None
                    and matches is None
                    and prev.shape == gray.shape
                ):
                    hint = _pan_hint(prev, gray)
                    if hint is not None:
                        step, quality = _motion(prev, gray, [], hint)
                if step is None and matches is not None and prev.shape == gray.shape:
                    shift, score = cv.phaseCorrelate(
                        prev.astype(np.float32), gray.astype(np.float32)
                    )
                    if score > 0.12 and 5 < math.hypot(*shift) < gray.shape[1] * 0.35:
                        step, quality = _motion(prev, gray, matches, shift)
            if matches is not None and self.pan is not None and self.warp is not None:
                lens, _ = self.pan
                if step is not None:
                    spin = lens.align(matches, gray.shape)
                if spin is None:
                    found = lens.sweep(prev, gray)
                    if found is not None:
                        spin, step, quality = found
                    else:
                        step = None
            if step is None:
                transition = True
        self.prev = gray
        if transition:
            self.scene += 1
        if self.auto is not None:
            if self.side_cfg is not None:
                if not transition:
                    shot = self._pan_view(gray, t, w, h, S, step, quality, spin, False)
                    if shot.plane is not None:
                        # Background motion stays rigid even past the baseline.
                        # Allow brief occlusion only while marks project in frame.
                        support = _side_support(shot.plane, gray)
                        if support is None:
                            return self.reject_auto_fit()
                        if support >= 0.25:
                            self.last_marks = t
                        elif t - self.last_marks > 0.25:
                            return self.reject_auto_fit()
                        return shot
                # A cut or an expired reference must be solved from new lines.
                self._drop_auto()
                step = None
            fit, changed = self.auto.update(frame, gray.shape, t, step)
            if changed and not transition:
                self.scene += 1
                step = None
            if fit is not None:
                if fit.kind in ("leftBack", "rightBack") and not fixed:
                    if not self._start_side(fit, gray, w, h, t):
                        return self.reject_auto_fit()
                    return self._pan_view(
                        gray, t, w, h, S, None, fit.quality, None, True
                    )
                plane = Geometry(self.cfg, w, h, matrix=np.linalg.inv(S) @ fit.matrix)
                transform = None if step is None else np.linalg.inv(S) @ step @ S
                return Shot(
                    "play",
                    self.scene,
                    plane,
                    transform,
                    fit.quality,
                    "auto-" + fit.kind,
                )
        if not self.cfg.anchors:
            return Shot(
                "unmapped",
                self.scene,
                None,
                None if step is None else np.linalg.inv(S) @ step @ S,
                reason="anchors",
            )
        if matches is not None:
            return self._pan_view(gray, t, w, h, S, step, quality, spin, transition)
        reference = self.reference
        reason = "gap" if gap else ""
        warp = None
        if fixed:
            if _similar(reference, gray):
                warp, quality = np.eye(3), 1.0
            else:
                m, quality = _motion(reference, gray)
                if (
                    m is not None
                    and np.max(np.abs(m - np.eye(3))) < 1.5
                    and abs(m[0, 0] - 1) < 0.008
                ):
                    warp = np.eye(3)
        else:
            if not transition and self.warp is not None:
                warp = step @ self.warp
            if warp is None or t - self.last_lock > 1.15:
                m, conf = _motion(reference, gray)
                if m is not None and conf > 0.30:
                    if warp is not None:
                        center = (gray.shape[1] * 0.5, gray.shape[0] * 0.5)
                        a = _point(warp, center)
                        b = _point(m, center)
                        if not a or not b or math.dist(a, b) > gray.shape[1] * 0.065:
                            self.scene += 1
                            reason = "relock"
                    warp = m
                    quality = conf
                    self.last_lock = t
            if t - self.last_lock > 25:
                warp = None
                reason = "drift"
        if warp is not None:
            area = abs(np.linalg.det(warp[:2, :2]))
            if not 0.16 < area < 7 or not np.isfinite(warp).all():
                warp = None
        if warp is None:
            if self.warp is not None and not transition:
                self.scene += 1
            self.warp = None
            return Shot("cut", self.scene, None, reason=reason or "camera")
        if self.warp is None and not transition:
            self.scene += 1
            reason = "relock"
        self.warp = warp
        original = np.linalg.inv(S) @ warp @ S
        trans = None if step is None else np.linalg.inv(S) @ step @ S
        return Shot(
            "play",
            self.scene,
            Geometry(self.cfg, w, h, original),
            trans,
            quality,
            reason,
        )
