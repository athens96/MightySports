"""Decode sport-specific observations in source image coordinates."""

from __future__ import annotations

import math
import sys
import threading
from dataclasses import dataclass

import cv2 as cv
import numpy as np
import onnxruntime as ort
from paths import SOCCER

from . import action, hoop, overhead, racket
from .weights import installed

if str(SOCCER / "src") not in sys.path:
    sys.path.insert(0, str(SOCCER / "src"))


@dataclass
class Box:
    kind: str
    bounds: tuple[float, float, float, float]
    score: float
    source: str
    joints: np.ndarray | None = None
    action: str = ""

    @property
    def center(self):
        a, b, c, d = self.bounds
        return ((a + c) / 2, (b + d) / 2)

    @property
    def foot(self):
        return (self.center[0], self.bounds[3])

    @property
    def height(self):
        return self.bounds[3] - self.bounds[1]

    @property
    def width(self):
        return self.bounds[2] - self.bounds[0]

    def translate(self, x, y):
        a, b, c, d = self.bounds
        self.bounds = (a + x, b + y, c + x, d + y)
        if self.joints is not None:
            self.joints[:, :2] += (x, y)
        return self


def prepare_image(image, sport):
    h, w = image.shape[:2]
    if sport == "basketball":
        ratio = 640 / max(w, h)
        iw = ih = 640
        x = y = 0
    else:
        ratio = min(1280 / max(w, h), 2.0)
        iw = math.ceil(w * ratio / 32) * 32
        ih = math.ceil(h * ratio / 32) * 32
        x = (iw - round(w * ratio)) // 2
        y = (ih - round(h * ratio)) // 2
    cw, ch = max(1, round(w * ratio)), max(1, round(h * ratio))
    data = np.full((ih, iw, 3), 114, np.uint8)
    cv.resize(image, (cw, ch), dst=data[y : y + ch, x : x + cw])
    tensor = cv.dnn.blobFromImage(
        data, scalefactor=1 / 255 if sport == "tennis" else 1, swapRB=sport == "tennis"
    )
    return tensor, ratio, (x, y)


def nms(items, threshold=0.5):
    out = []
    for kind in ("person", "referee", "rim", "ball"):
        rows = [q for q in items if q.kind == kind]
        if not rows:
            continue
        boxes = [(q.bounds[0], q.bounds[1], q.width, q.height) for q in rows]
        keep = cv.dnn.NMSBoxes(boxes, [q.score for q in rows], 0, threshold)
        out.extend(rows[int(k)] for k in keep[:40])
    return out


def _decode(values, ratio, offset, size, tennis=False):
    result = []
    w, h = size
    for row in values:
        if not np.isfinite(row).all():
            continue
        x, y, bx, by = map(float, row[:4])
        x = (x - offset[0]) / ratio
        y = (y - offset[1]) / ratio
        bx /= ratio
        by /= ratio
        if not (0 <= x < w and 0 <= y < h and 1 < bx < w and 1 < by < h):
            continue
        action = ""
        if tennis:
            kind = "ball"
            score = float(row[4])
        else:
            label = int(row[5:].argmax())
            score = float(row[4] * row[5 + label])
            if label in (0, 1):
                kind = "ball"
            elif label == 8:
                kind = "referee"
            elif label == 9:
                kind = "rim"
            elif 3 <= label <= 7:
                kind = "person"
                action = {4: "handle", 5: "shot", 6: "layup", 7: "block"}.get(label, "")
            else:
                continue
        if not 0 < score <= 1:
            continue
        if kind == "ball":
            if score < (0.045 if tennis else 0.035):
                continue
            if max(bx, by) > max(w, h) * (0.041 if tennis else 0.09) or max(
                bx, by
            ) > 2.0 * min(bx, by):
                continue
        elif kind in ("person", "referee"):
            if score < 0.23 or by < 12 or bx > 1.5 * by:
                continue
        elif score < 0.25:
            continue
        bounds = (
            max(0, x - bx / 2),
            max(0, y - by / 2),
            min(w - 1, x + bx / 2),
            min(h - 1, y + by / 2),
        )
        result.append(
            Box(kind, bounds, score, "tennis" if tennis else "yolox", action=action)
        )
    return nms(result, 0.48)


def decode_basketball(raw, ratio, offset, size):
    return _decode(raw[raw[:, 4] > 0.03], ratio, offset, size)


def decode_tennis(raw, ratio, offset, size):
    return _decode(raw[:, raw[4] > 0.04].T, ratio, offset, size, True)


class Networks:
    """Only immutable model weights are shared between matches."""

    def __init__(self):
        self.cache = {}
        self.lock = threading.Lock()

    def _get(self, key):
        if key not in self.cache:
            if key in ("rtmo", "movenet"):
                from football.pose import PoseNetwork, available

                path = available().get(key)
                if not path:
                    return None
                net = PoseNetwork(key, path)
            else:
                plugin = {"hoop": hoop, "overhead": overhead, "racket": racket}.get(key)
                if key.startswith("action-"):
                    path = action.installed(key.removeprefix("action-"))
                else:
                    path = plugin.installed() if plugin else installed(key)
                if not path:
                    return None
                opts = ort.SessionOptions()
                opts.intra_op_num_threads = 4
                opts.inter_op_num_threads = 1
                opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
                opts.log_severity_level = 3
                net = ort.InferenceSession(
                    str(path), opts, providers=["CPUExecutionProvider"]
                )
            self.cache[key] = net
        return self.cache[key]

    def overhead(self, image, mode):
        with self.lock:
            net = self._get("overhead")
            if net is None:
                return None
            limit = {"fast": 960, "auto": 1216, "detail": 1280}[mode]
            return nms(
                [
                    Box(kind, bounds, score, "overhead")
                    for kind, bounds, score in overhead.peaks(net, image, limit)
                    if score >= (0.32 if kind == "person" else 0.21)
                ],
                0.4,
            )

    def watcher(self, sport):
        """Action reader for one match, or None to keep the ball rule alone."""
        with self.lock:
            net = self._get(f"action-{sport}")
        if net is None:
            return None

        def run(frames, codes):
            with self.lock:
                return action.infer(net, frames, codes)

        return action.WATCHES[sport](), run

    def racket_candidates(self, window, size):
        with self.lock:
            net = self._get("racket")
            if net is None:
                return None
            rows = racket.peaks(net, window, size)
            w, h = size
            # The heat map predicts a centre. This is the marking radius,
            # not a measurement of the ball's distance to the camera.
            r = max(1.5, max(w, h) * 0.00225)
            return [
                Box("ball", (x - r, y - r, x + r, y + r), q, "racket")
                for x, y, q in rows
                if r < x < w - r and r < y < h - r
            ]

    def basketball_candidates(self, image, people, rims, mode):
        with self.lock:
            net = self._get("hoop")
            if net is None:
                return None
            rows = hoop.peaks(net, *hoop.search(image, people, rims, mode))
            return [Box("ball", bounds, score, "hoop") for bounds, score in rows]

    def basketball_focus(self, image, center, diameter):
        with self.lock:
            net = self._get("hoop")
            if net is None:
                return []
            return [
                Box("ball", bounds, score, "hoop")
                for bounds, score in hoop.focus(net, image, center, diameter)
            ]

    def predict(self, key, image):
        h, w = image.shape[:2]
        with self.lock:
            net = self._get(key)
            if not net:
                return []
            if key in ("rtmo", "movenet"):
                poses = net(image, (0, 0, w, h))
                return [
                    Box("person", tuple(map(float, b)), float(q[:, 2].mean()), key, q)
                    for b, q in poses
                ]
            data, scale, offset = prepare_image(image, key)
            raw = net.run(None, {"images": data})[0][0]
            decode = decode_basketball if key == "basketball" else decode_tennis
            return decode(raw, scale, offset, (w, h))
