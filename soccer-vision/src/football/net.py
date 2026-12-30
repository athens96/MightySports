"""Model-specific decoding only. Geometry is kept in original sample pixels."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

import cv2 as cv
import numpy as np
import onnxruntime as ort

MODELS = Path(__file__).resolve().parents[2] / "models"
NAMES = {0: "ball", 1: "keeper", 2: "player", 3: "ref"}
MODES = {
    "fast": (4, "players", False, 2.0),
    "standard": (6, "football", True, 1.4),
    "detail": (10, "football", True, 0.7),
}


@dataclass
class Detection:
    box: np.ndarray  # x0, y0, x1, y1
    kind: str
    conf: float
    color: np.ndarray | None = None
    side: str = "?"
    track: int = 0

    @property
    def foot(self):
        x, _, x1, y = self.box
        return np.array([(x + x1) * 0.5, y])

    @property
    def h(self):
        return float(self.box[3] - self.box[1])


class Network:
    def __init__(self, key, folder=MODELS, cpu=False):
        path = Path(folder) / (key + ".onnx")
        if not path.is_file():
            raise RuntimeError(f"{key} 모델이 없습니다. uv run tools/weights.py 를 실행하세요.")
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = min(5, os.cpu_count() or 2)
        opts.inter_op_num_threads = 1
        opts.log_severity_level = 3
        opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.path, self.opts = path, opts
        providers = ["CPUExecutionProvider"]
        if not cpu and "CoreMLExecutionProvider" in ort.get_available_providers():
            cache = path.parent / "compiled" / key
            cache.mkdir(parents=True, exist_ok=True)
            providers.insert(
                0,
                (
                    "CoreMLExecutionProvider",
                    {
                        "ModelFormat": "MLProgram",
                        "MLComputeUnits": "CPUAndGPU",
                        "ModelCacheDirectory": str(cache),
                    },
                ),
            )
        try:
            self.model = ort.InferenceSession(str(path), opts, providers=providers)
        except Exception:
            if len(providers) == 1:
                raise
            self.cpu_only()
        inp = self.model.get_inputs()[0]
        self.name, self.size = inp.name, inp.shape[2]

    def cpu_only(self):
        self.model = ort.InferenceSession(str(self.path), self.opts, providers=["CPUExecutionProvider"])

    def __call__(self, img: np.ndarray):
        h, w = img.shape[:2]
        n = self.size
        ratio = n / max(w, h)
        nw, nh = round(w * ratio), round(h * ratio)
        dx, dy = (n - nw) // 2, (n - nh) // 2
        padded = np.full((n, n, 3), 114, np.uint8)
        cv.resize(img, (nw, nh), dst=padded[dy : dy + nh, dx : dx + nw])
        values = {self.name: cv.dnn.blobFromImage(padded, scalefactor=1 / 255, swapRB=True)}
        try:
            pred = self.model.run(None, values)[0][0]
            if not np.isfinite(pred).all():
                raise FloatingPointError("비정상 추론 결과")
        except Exception:
            if "CoreMLExecutionProvider" not in self.model.get_providers():
                raise
            self.cpu_only()
            pred = self.model.run(None, values)[0][0]
        return pred, np.array([dx, dy], dtype=float), ratio


def boxes(raw, threshold):
    # YOLOv8/9 output, xywh then independent class confidences
    p = raw[:, raw[4:].max(axis=0) >= threshold].T
    if not len(p):
        return []
    scores, classes = p[:, 4:].max(axis=1), p[:, 4:].argmax(axis=1)
    xywh = p[:, :4].copy()
    xywh[:, :2] -= xywh[:, 2:] / 2
    keep = cv.dnn.NMSBoxes(xywh.tolist(), scores.tolist(), threshold, 0.5)
    xywh[:, 2:] += xywh[:, :2]
    return [(xywh[i], float(scores[i]), int(classes[i])) for i in keep]


class Vision:
    def __init__(self, mode="standard", models=MODELS, cpu=False):
        self.fps, self.kind, use_ball, self.interval = MODES[mode]
        self.player = Network(self.kind, models, cpu)
        self.field = Network("field", models, cpu)
        self.specialist = (Path(models) / "ball11.onnx").is_file()
        self.ball = (
            Network("ball11" if self.specialist else "ball", models, cpu)
            if use_ball or self.specialist
            else None
        )
        self.detail = mode == "detail"
        self.recovery = None
        self.models, self.cpu = Path(models), cpu

    def people(self, image):
        return self._detect(image, self.player, self.kind)

    def additional_people(self, image):
        """A second trained detector can see a shirt occluded in the four-class model."""
        if not self.detail or not (self.models / "players.onnx").is_file():
            return []
        if self.recovery is None:
            self.recovery = Network("players", self.models, self.cpu)
        return self._detect(image, self.recovery, "players")[0]

    @staticmethod
    def _detect(image, network, kind):
        raw, pad, scale = network(image)
        if kind == "players":  # end-to-end YOLO26
            picks = [(x[:4], float(x[4]), 2 if int(x[5]) else 0) for x in raw if x[4] >= 0.08]
        else:
            picks = boxes(raw, 0.075)
        h, w = image.shape[:2]
        people, balls = [], []
        for rect, conf, cls in picks:
            xy = (rect.reshape(2, 2) - pad) / scale
            xy = np.clip(xy, 0, [w - 1, h - 1])
            width, height = xy[1] - xy[0]
            if cls == 0:
                if 1.5 <= max(width, height) <= h * 0.07 and min(width, height) >= 1:
                    balls.append((*xy.mean(axis=0), conf, "joint"))
            elif conf >= 0.25 and height >= h * 0.014 and width >= 2 and width / height < 1.85:
                people.append(Detection(xy.ravel(), NAMES[cls], conf))
        return people, balls

    def ball_candidates(self, image):
        if self.ball is None:
            return []
        raw, pad, scale = self.ball(image)
        h, w = image.shape[:2]
        out = []
        for box, score, _ in boxes(raw, 0.059)[:9]:
            xy = (box.reshape(2, 2) - pad) / scale
            x, y = xy.mean(axis=0)
            a, b = xy[1] - xy[0]
            if 0 < x < w and 0 < y < h and 1 < min(a, b) and max(a, b) < 0.07 * h and 0.4 < a / b < 2.2:
                out.append((x, y, score, "expert" if self.specialist else "detail"))
        return out

    def landmarks(self, image):
        raw, pad, scale = self.field(image)
        best = raw[:, raw[4].argmax()]
        key = best[5:].reshape(-1, 3).copy()
        key[:, :2] = (key[:, :2] - pad) / scale
        return float(best[4]), key
