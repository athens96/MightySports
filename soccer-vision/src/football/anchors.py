"""Optional pitch landmarks marked by the operator on a local video preview."""

from __future__ import annotations

from contextlib import closing

import cv2 as cv
import numpy as np

from .media import decode
from .pitch import project


def area(points):
    return cv.contourArea(cv.convexHull(np.float32(points)))


def pitch_transform(points):
    """Normalised image coordinates to the 105 x 68 board."""
    image, field = points[:, :2], points[:, 2:]
    if area(image) < 0.008 or area(field) < 60:
        raise ValueError("경기장 기준점을 더 넓게, 한 직선 위에 모이지 않도록 선택하세요.")
    h, _ = cv.findHomography(field, image, 0)
    if h is None or not np.all(np.isfinite(h)) or np.linalg.cond(h) > 1e6:
        raise ValueError("경기장 기준점의 배치를 확인하세요.")
    back = np.linalg.inv(h)
    residual = np.linalg.norm(project(h, field) - image, axis=1)
    offset = np.linalg.norm(project(back, image) - field, axis=1)
    m = image.mean(axis=0)
    origin, right, near = project(back, [m, m + [0.02, 0], m + [0, 0.02]])
    if not (
        np.max(residual) < 0.023
        and np.max(offset) < 3.3
        and right[0] > origin[0]
        and near[1] > origin[1]
        and np.all((field @ h[2, :2] + h[2, 2]) * (field[0] @ h[2, :2] + h[2, 2]) > 0)
    ):
        raise ValueError("경기장의 좌우와 가까운 쪽, 먼 쪽을 확인하고 기준점을 다시 맞추세요.")
    return back


def validate_views(views, duration):
    if not isinstance(views, list) or not 1 <= len(views) <= 5:
        raise ValueError("경기장 기준 장면을 1~5개 선택하세요.")
    result = []
    for view in views:
        try:
            t = float(view["t"])
            points = np.asarray(view["points"], float)
        except (ValueError, KeyError, TypeError, OverflowError) as exc:
            raise ValueError("경기장 기준점 형식을 확인하세요.") from exc
        if (
            not 0 <= t < duration
            or points.ndim != 2
            or points.shape[1] != 4
            or not 4 <= len(points) <= 16
            or not np.all((points >= 0) & (points <= [1, 1, 105, 68]))
            or len(np.unique(points[:, :2], axis=0)) != len(points)
            or len(np.unique(points[:, 2:], axis=0)) != len(points)
        ):
            raise ValueError("장면마다 서로 다른 경기장 기준점 4~16개를 지정하세요.")
        pitch_transform(points)
        result.append({"t": t, "points": points.tolist()})
    return result


def register(current, original, width, height):
    """Reject a few coincident logos or a local match on a single moving person."""
    if len(current) < 12:
        return None
    warp, keep = cv.findHomography(current, original, cv.USAC_MAGSAC, 0.0042 * width, maxIters=1000)
    if warp is None or keep is None or keep.sum() < max(12, 0.25 * len(current)):
        return None
    inside = keep.ravel() != 0
    a, b = current[inside], original[inside]
    if (
        min(area(a), area(b)) < width * height * 0.025
        or np.ptp(a[:, 0]) < 0.26 * width
        or np.ptp(a[:, 1]) < 0.095 * height
    ):
        return None
    # A tripod pan or crop has nearly uniform magnification around any one
    # position. A mirror flip or horizon inside the image is not a match.
    q = np.array([[0.2, 0.2], [0.5, 0.5], [0.8, 0.8], [0.2, 0.8], [0.8, 0.2]]) * [width, height]
    p = project(warp, q)
    dx = project(warp, q + [10, 0]) - p
    dy = project(warp, q + [0, 10]) - p
    if not (
        np.all((dx[:, 0] > 4) & (dx[:, 0] < 24) & (dy[:, 1] > 4) & (dy[:, 1] < 24))
        and np.max(np.abs(dx[:, 1])) < 4
        and np.max(np.abs(dy[:, 0])) < 4
        and np.max(abs(dy[:, 1] / dx[:, 0] - 1)) < 0.35
    ):
        return None
    return warp, a, b


class MarkedViews:
    """Locate a marked camera shot, then follow its actual background between updates."""

    def __init__(self, size, references, region=None):
        self.width, self.height = size
        w, h = size
        self.mask = np.zeros((h, w), np.uint8)
        self.mask[round(h * 0.035) : round(h * 0.79), round(w * 0.025) : round(w * 0.975)] = 255
        if region:
            x, y, a, b = region
            self.mask[round(h * y) : round(h * (y + b)), round(w * x) : round(w * (x + a))] = 0
        self.sift = cv.SIFT_create(nfeatures=1300, contrastThreshold=0.023)
        self.refs = []
        for gray, points in references:
            key, desc = self.features(gray)
            if len(key) < 12:
                continue
            matrix = pitch_transform(np.asarray(points)) @ np.diag([1 / w, 1 / h, 1])
            matcher = cv.FlannBasedMatcher({"algorithm": 1, "trees": 4}, {"checks": 46})
            matcher.add([desc])
            matcher.train()
            self.refs.append((matrix, key, matcher))
        if not self.refs:
            raise ValueError("배경 구분이 더 잘 되는 장면에 경기장 기준점을 지정하세요.")
        self.reset()

    def features(self, gray):
        keys, desc = self.sift.detectAndCompute(gray, self.mask)
        return np.array([p.pt for p in keys], np.float32).reshape(-1, 2), desc

    def reset(self):
        self.active = None
        self.previous = None
        self.checked = -100

    def locate(self, gray, t):
        best = None
        if self.active is not None and t - self.checked < 0.75:
            matrix, src, ref = self.active
            dst, valid, err = cv.calcOpticalFlowPyrLK(
                self.previous, gray, src, None, winSize=(21, 21), maxLevel=3
            )
            ok = (valid.ravel() == 1) & (err.ravel() < 19)
            matched = register(dst[ok], ref[ok], self.width, self.height)
            if matched is not None:
                best = matrix, matched
        if best is None:
            if self.active is None and t - self.checked < 0.35:
                return None
            self.checked = t
            current, desc = self.features(gray)
            if len(current) >= 12:
                for matrix, key, search in self.refs:
                    pairs = search.knnMatch(desc, k=2)
                    unique = {a.trainIdx: a.queryIdx for a, b in pairs if a.distance < 0.76 * b.distance}
                    if len(unique) < 12:
                        continue
                    matched = register(
                        current[list(unique.values())], key[list(unique)], self.width, self.height
                    )
                    if matched is not None and (best is None or len(matched[1]) > len(best[1][1])):
                        best = matrix, matched
        if best is None:
            self.active = self.previous = None
            return None
        matrix, (warp, src, ref) = best
        self.active = matrix, src, ref
        self.previous = gray
        return matrix @ warp


def from_marks(path, info, views, region):
    def images():
        for view in views:
            t = view["t"]
            with closing(decode(path, info, 10, t, min(t + 0.25, info["duration"]))) as frames:
                first = next(frames, None)
            if first is None:
                raise ValueError("선택한 경기장 장면을 읽을 수 없습니다.")
            yield cv.cvtColor(first[1], cv.COLOR_BGR2GRAY), view["points"]

    return MarkedViews((info["sampleWidth"], info["sampleHeight"]), images(), region)
