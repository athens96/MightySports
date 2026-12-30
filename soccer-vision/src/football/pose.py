"""Cross-sport pose inference. Match measured joints to existing soccer tracks only."""

from __future__ import annotations

import hashlib
import math
from functools import lru_cache
from pathlib import Path

import cv2 as cv
import numpy as np
import onnxruntime as ort
from scipy.optimize import linear_sum_assignment

ROOT = Path(__file__).resolve().parents[2]
SHARED = ROOT.parent / "baseball-vision" / "out" / "broadcast" / "models"
# Same two weight files as baseball-vision/broadcast/prepare-vision.mjs.
WEIGHTS = {
    "rtmo": ("rtmo-s.onnx", "d0703d40d19f3921da51ae725402d5fdae4d2478c7442072d3101bd396f370d8"),
    "movenet": ("movenet-multipose.onnx", "60f724a56f0119d22d2afcf530019db307c77d4ea598eb5bd53bb65afe93930d"),
}


@lru_cache(maxsize=8)
def verified(path, expected, size, modified):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected


def available(folders=None):
    result = {}
    for key, (name, digest) in WEIGHTS.items():
        for folder in folders if folders is not None else (SHARED, ROOT / "models"):
            path = Path(folder) / name
            try:
                stat = path.stat()
                if path.is_file() and verified(path, digest, stat.st_size, stat.st_mtime_ns):
                    result[key] = path
                    break
            except OSError:
                continue
    return result


def window(frame, width, height):
    """Zoom on contested play. A full view is useful when the ball is not visible."""
    b = frame["b"]
    if not b or not frame["p"]:
        return (0, 0, width, height)
    x, y = b[:2]
    nearest = sorted(frame["p"], key=lambda p: math.hypot((p[3] + p[5]) * 0.5 - x, p[6] - y))
    spans = [p[6] - p[4] for p in nearest[:3]]
    m = max(spans[0], float(np.median(spans)))
    w = min(width, max(round(5 * m), min(280, width)))
    h = min(height, round(w * 0.75))
    left = max(0, min(width - w, round(x - w * 0.5)))
    top = max(0, min(height - h, round(y - m * 0.38 - h * 0.5)))
    return (left, top, w, h)


def associate(players, detections):
    """One-to-one box matching avoids assigning a visible ankle to two players."""
    if not players or not detections:
        return {}
    box = np.array([p[3:7] for p in players], dtype=float)[:, None, :]
    pred = np.stack([d[0] for d in detections])[None, :, :]
    w = np.minimum(box[:, :, 2:], pred[:, :, 2:]) - np.maximum(box[:, :, :2], pred[:, :, :2])
    common = np.maximum(w, 0).prod(axis=-1)
    a = (box[:, :, 2:] - box[:, :, :2]).prod(axis=-1)
    b = (pred[:, :, 2:] - pred[:, :, :2]).prod(axis=-1)
    overlap = common / np.maximum(a + b - common, 1)
    ratio = (pred[:, :, 3] - pred[:, :, 1]) / np.maximum(1, box[:, :, 3] - box[:, :, 1])
    valid = (overlap > 0.32) & (ratio > 0.60) & (ratio < 1.55)
    ii, jj = linear_sum_assignment(np.where(valid, overlap, 0), maximize=True)
    return {players[i][0]: detections[j][1] for i, j in zip(ii, jj) if valid[i, j]}


class PoseNetwork:
    def __init__(self, kind, path):
        self.kind = kind
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.log_severity_level = 3
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    def __call__(self, image, region):
        left, top, w, h = region
        view = image[top : top + h, left : left + w]
        if self.kind == "rtmo":
            scale = 640 / max(w, h)
            nw, nh = round(w * scale), round(h * scale)
            # RTMO-s expects unnormalised BGR anchored at the top left.
            padded = np.full((640, 640, 3), 114, np.uint8)
            cv.resize(view, (nw, nh), dst=padded[:nh, :nw])
            inputs = cv.dnn.blobFromImage(padded)
            boxes, kpts = self.session.run(["dets", "keypoints"], {"input": inputs})
            boxes = boxes[0]
            joints = kpts[0]
            boxes[:, :4] /= scale
            joints[:, :, :2] /= scale
            threshold = 0.30
        else:
            pixels = cv.resize(view, (320, 192))[:, :, ::-1].astype(np.int32)
            rows = self.session.run(["output_0"], {"input": pixels[None, ...]})[0][0]
            # MoveNet predicts normalised y,x rather than x,y.
            boxes = rows[:, [52, 51, 54, 53, 55]].copy()
            boxes[:, :4] *= [w, h, w, h]
            joints = rows[:, :51].reshape(-1, 17, 3)[:, :, [1, 0, 2]].copy()
            joints[:, :, :2] *= [w, h]
            threshold = 0.135
        output = []
        for i in np.argsort(-boxes[:, 4]):
            rect = boxes[i, :4]
            if boxes[i, 4] < threshold or not np.isfinite(boxes[i]).all():
                continue
            rect = np.clip(rect, 0, [w - 1, h - 1, w - 1, h - 1])
            if rect[3] - rect[1] < 15 or rect[2] - rect[0] < 5:
                continue
            q = joints[i, 5:17].copy()
            if not np.isfinite(q).all():
                continue
            outside = ((q[:, :2] < 0) | (q[:, :2] >= [w, h])).any(axis=1)
            q[:, 2] = np.where(outside, 0, np.clip(q[:, 2], 0, 1))
            if np.count_nonzero(q[:, 2] >= 0.18) < 5:
                continue
            q[:, :2] = np.clip(q[:, :2], 0, [w - 1, h - 1]) + [left, top]
            xy = rect + [left, top, left, top]
            output.append((xy, q))
        # Some exports have several boxes for the same person.
        if len(output) < 2:
            return output
        area = [(float(a), float(b), float(c - a), float(d - b)) for (a, b, c, d), _ in output]
        keep = cv.dnn.NMSBoxes(area, [float(1 - i / (len(output) + 1)) for i in range(len(output))], 0, 0.55)
        return [output[i] for i in keep[:32]]


def encoded(joints):
    """Only 12 body joints. No face, image crop or persistent person identifier."""
    rows = []
    for track, q in joints.items():
        visible = np.array(q, copy=True)
        visible[:, 2] *= 100
        visible[visible[:, 2] < 15] = 0
        rows.append([track, *np.rint(visible).astype(int).ravel().tolist()])
    return rows


class PoseReview:
    """RTMO where available. MoveNet is a second look on contested touches."""

    def __init__(self, mode, paths=None, loader=PoseNetwork):
        from .contact import NAME, load

        load()
        self.mode = mode
        self.loader = loader
        self.paths = available() if paths is None else paths
        self.sessions = {}
        self.failed = set()
        self.models = {
            "requested": mode,
            "contact": NAME,
            "weights": list(self.paths),
            "calls": {"rtmo": 0, "movenet": 0},
            "matched": 0,
            "double": 0,
            "duels": 0,
            "contacts": 0,
            "resolved": 0,
            "withheld": 0,
        }
        if mode != "auto" and mode not in self.paths:
            raise ValueError("선택한 자세 모델이 없습니다. 모델 준비 상태를 확인하세요.")
        self.reset()

    def reset(self):
        self.previous = None
        self.scene = None
        self.last_wide = -100.0

    def predict(self, key, img, crop, players):
        if key not in self.paths or key in self.failed:
            return None
        try:
            if key not in self.sessions:
                self.sessions[key] = self.loader(key, self.paths[key])
            found = self.sessions[key](img, crop)
            self.models["calls"][key] += 1
            return associate(players, found)
        except (
            RuntimeError,
            ValueError,
            OSError,
            cv.error,
            ort.capi.onnxruntime_pybind11_state.Fail,
            ort.capi.onnxruntime_pybind11_state.RuntimeException,
            ort.capi.onnxruntime_pybind11_state.InvalidArgument,
            ort.capi.onnxruntime_pybind11_state.InvalidGraph,
            ort.capi.onnxruntime_pybind11_state.NotImplemented,
        ):
            if self.mode != "auto":
                raise RuntimeError(
                    "자세 모델을 실행하지 못했습니다. 자동 선택이나 기본 분석을 사용하세요."
                ) from None
            self.failed.add(key)
            self.models["unavailable"] = sorted(self.failed)
            return None

    def step(self, frame, img):
        from .contact import evaluate

        if frame["state"] != "play" or self.scene != frame["scene"]:
            self.reset()
            self.scene = frame["scene"]
        if frame["state"] != "play" or not frame["p"] or not self.paths:
            return
        # No support for touch when the ball is missing or in the air.
        b = frame["b"]
        t = frame["t"]
        if b and b[3] == "air":
            self.previous = None
        if not b:
            if t - self.last_wide < 0.48:
                return
            self.last_wide = t
        region = window(frame, *img.shape[1::-1])
        primary = "rtmo" if self.mode == "auto" else self.mode
        poses = self.predict(primary, img, region, frame["p"])
        other = None
        contact = evaluate(frame, poses) if poses else None
        if self.mode == "auto" and (
            not poses
            or (
                b
                and b[3] not in ("flow", "air")
                and (contact or (frame["owner"] and frame["owner"] not in poses))
            )
        ):
            extra = self.predict("movenet", img, region, frame["p"])
            if extra:
                other = evaluate(frame, extra)
                if not poses or (not contact and other and other["track"] not in poses):
                    primary, poses, contact, other = "movenet", extra, other, None
        if not poses:
            return
        self.models["matched"] += 1
        frame["pose"] = primary
        frame["joints"] = encoded(poses)
        if contact:
            self.resolve(frame, contact, other)

    def resolve(self, frame, contact, other=None):
        t = frame["t"]
        who = contact["track"]
        team = next(p[1] for p in frame["p"] if p[0] == who)
        # Same-frame agreement is a cross-check, never an extra time sample.
        if other and other["state"] == "touch" and contact["state"] == "touch" and other["track"] != who:
            contact.update(state="duel", rival=other["track"])
        elif other and other["track"] == who and "duel" not in (other["state"], contact["state"]):
            contact["second"] = "movenet"
            self.models["double"] += 1
        owner = frame["owner"]
        if contact["state"] == "duel":
            self.previous = None
            self.models["duels"] += 1
            if owner is not None:
                frame["owner"] = None
                self.models["withheld"] += 1
        elif contact["state"] == "touch":
            repeated = self.previous and self.previous[0] == who and 0.001 < t - self.previous[1] <= 0.36
            if not repeated:
                contact["state"] = "single"
            else:
                contact["prior"] = self.previous[1]
                self.models["contacts"] += 1
                if owner is None and team in ("H", "A") and contact["gap"] < 0.19:
                    frame["owner"] = who
                    self.models["resolved"] += 1
                elif owner and owner != who:
                    frame["owner"] = None
                    self.models["withheld"] += 1
            self.previous = (who, t)
        if frame["owner"] != owner:
            contact["before"] = owner
        frame["contact"] = contact

    @staticmethod
    def link(event, frames):
        """Attach the measured anchor, never change a score from pose alone."""
        who = event.get("track")
        if not who:
            return
        at = event.get("from", event["t"]) if event["type"] == "pass" else event["t"]
        group = [
            f
            for f in frames
            if f.get("contact", {}).get("track") == who
            and f["contact"]["state"] == "touch"
            and f["scene"] == event["scene"]
            and at - 0.6 <= f["t"] <= min(at + 0.25, event["known"])
        ]
        if group:
            best = min(group, key=lambda f: (abs(f["t"] - at), -f["contact"]["weight"]))
            event["contactAt"] = best["t"]
            event["note"] += " · 발목과 공 근접 반복 관측"
