"""Optional ground projection for a known, panning tripod on a multi-use field.

Reference images are read from the user's video. No player or event labels are
used. The lens centre is fixed in the stadium, but pan, tilt, roll and zoom
are fitted to visible background details for every sample.
"""

from __future__ import annotations

import json
import math
from contextlib import closing
from pathlib import Path

import cv2 as cv
import numpy as np

from .media import decode


def orientation(pose):
    """X to the right, Y towards the stand, Z up. Angles in radians."""
    _, yaw, tilt, roll = pose
    c, s = math.cos(yaw), math.sin(yaw)
    u, v = math.cos(tilt), math.sin(tilt)
    a, b = math.cos(roll), math.sin(roll)
    return np.array([[a, -b, 0], [b, a, 0], [0, 0, 1]]) @ np.array(
        [[c, s, 0], [-s * v, c * v, -u], [s * u, -c * u, -v]]
    )


def ground_matrix(pose, centre, camera, field, height=0.0):
    f = pose[0]
    pixel = np.array([[f, 0, centre[0]], [0, f, centre[1]], [0, 0, 1]]) @ orientation(pose)
    # Map the measured surface to the replay's common 105 x 68 grid.
    plane = np.column_stack((pixel[:, :2], pixel[:, 2] * height - pixel @ camera))
    board = np.array([[105 / field[0], 0, 52.5], [0, 68 / field[1], 34], [0, 0, 1]])
    return board @ np.linalg.inv(plane)


def directions(points, pose, centre):
    src = np.column_stack((points - centre, np.full(len(points), pose[0])))
    return (src / np.linalg.norm(src, axis=1)[:, None]) @ orientation(pose)


def fit(rays, offsets, width):
    """Robustly fit an upright camera. Never solve a free projective warp
    from landmarks that may lie on different walls and depth planes.
    """
    if len(rays) < 9:
        return None
    angles = np.column_stack((np.arctan2(rays[:, 0], -rays[:, 1]), -np.arcsin(rays[:, 2])))
    unit = width / 854
    approx, support = cv.estimateAffinePartial2D(
        angles, offsets, ransacReprojThreshold=13 * unit, maxIters=450, confidence=0.999
    )
    if approx is None or support.sum() < 9:
        return None
    f = math.hypot(approx[0, 0], approx[1, 0])
    roll = math.atan2(approx[1, 0], approx[0, 0])
    if not (0.43 * width < f < 13 * width and abs(roll) < 0.28):
        return None
    yaw, tilt = np.linalg.solve(approx[:, :2], -approx[:, 2])
    pose = np.array([f, yaw, tilt, roll])
    # Gauss-Newton on pixel reprojection errors. Drop correspondences with
    # moving athletes, score graphics or repetitive spectator seating.
    for limit in (23, 11, 6, 4, 3.8):
        f, yaw, tilt, roll = pose
        a, b = math.cos(roll), math.sin(roll)
        x, y, z = (rays @ orientation([f, yaw, tilt, 0]).T).T
        x, y = x / np.maximum(z, 1e-6), y / np.maximum(z, 1e-6)
        error = offsets @ np.array([[a, -b], [b, a]]) - np.column_stack((x, y)) * f
        distance = np.linalg.norm(error, axis=1)
        good = (z > 0.15) & (distance < limit * unit)
        if good.sum() < 9:
            return None
        x, y = x[good], y[good]
        if limit == 3.8:
            break
        u, v = math.cos(tilt), math.sin(tilt)
        jac = np.empty((len(x), 2, 4))
        jac[:, 0, :] = np.column_stack((x, -u * (1 + x * x) + v * y, -x * y, -y))
        jac[:, 1, :] = np.column_stack((y, -x * (v + u * y), -1 - y * y, x))
        delta = np.linalg.lstsq(jac.reshape(-1, 4), error[good].reshape(-1) / f, rcond=None)[0]
        if np.max(abs(delta)) > 0.38:
            return None
        delta[0] *= f
        pose += delta
    span = np.ptp(offsets[good], axis=0)
    if (
        not 0.45 * width < f < 12 * width
        or abs(roll) > 0.14
        or abs(yaw) > 1.54
        or not -0.16 < tilt < 1.05
        or span[0] < width * 0.16
        or np.linalg.norm(span) < width * 0.24
        or np.median(distance[good]) > 2.25 * unit
    ):
        return None
    return pose, good


class Tripod:
    def __init__(self, profile, references):
        self.profile = profile
        self.camera = np.array(profile["camera"])
        self.field = np.array(profile["field"])
        self.width, h = profile["size"]
        self.centre = np.array([self.width / 2, h / 2])
        self.mask = np.zeros((h, self.width), np.uint8)
        left, top, right, bottom = np.rint(
            np.array(profile["region"]) * [self.width, h, self.width, h]
        ).astype(int)
        self.mask[top:bottom, left:right] = 255
        self.sift = cv.SIFT_create(nfeatures=1000, contrastThreshold=0.023)
        pool, vectors = [], []
        for gray, pose in references:
            points, desc = self.features(gray)
            if len(points) < 12:
                continue
            pool.append(desc)
            vectors.append(directions(points, pose, self.centre))
        if not pool:
            raise ValueError("기준 장면에서 배경 특징을 찾을 수 없습니다.")
        self.rays = np.vstack(vectors)
        self.search = cv.FlannBasedMatcher({"algorithm": 1, "trees": 4}, {"checks": 48})
        self.search.add([np.vstack(pool)])
        self.search.train()
        self.reset()

    def reset(self):
        self.previous = None
        self.pose = None
        self.points = self.anchors = None
        self.last = -100.0

    def features(self, gray):
        keys, desc = self.sift.detectAndCompute(gray, self.mask)
        return np.array([p.pt for p in keys], np.float32).reshape(-1, 2), desc

    def match(self, gray):
        points, desc = self.features(gray)
        if len(points) < 9:
            return None
        pairs = self.search.knnMatch(desc, k=2)
        used, xy, rays = set(), [], []
        for p, q in pairs:
            if p.distance > 0.82 * q.distance or p.trainIdx in used:
                continue
            used.add(p.trainIdx)
            xy.append(points[p.queryIdx])
            rays.append(self.rays[p.trainIdx])
        if len(rays) < 9:
            return None
        return self.localize(np.asarray(xy), np.asarray(rays))

    def localize(self, points, rays):
        result = fit(rays, points - self.centre, self.width)
        if result is None:
            return None
        pose, good = result
        return pose, points[good], rays[good]

    def follow(self, gray):
        dst, flag, error = cv.calcOpticalFlowPyrLK(
            self.previous, gray, self.points, None, winSize=(21, 21), maxLevel=3
        )
        ok = (flag.ravel() == 1) & (error.ravel() < 22)
        if ok.sum() < 9:
            return None
        return self.localize(dst[ok], self.anchors[ok])

    def locate(self, gray, t):
        solution = None
        if self.previous is not None and t - self.last < 0.80:
            solution = self.follow(gray)
        if solution is None:
            solution = self.match(gray)
            if solution is None:
                self.reset()
                return None
            self.last = t
        self.previous = gray
        self.pose, self.points, self.anchors = solution
        return ground_matrix(self.pose, self.centre, self.camera, self.field)

    def rolling_ball(self):
        # A detector measures the centre of the ball. Even 11 cm above
        # ground gives a metre of range bias from a low stand at midfield.
        return ground_matrix(self.pose, self.centre, self.camera, self.field, height=0.11)


def load_profile(path: Path, video: Path, info):
    """Profiles are opt-in and refer to one specific recording, not a team."""
    try:
        profile = json.loads(path.read_text(encoding="utf8"))
        if (
            profile["size"] != [info["sampleWidth"], info["sampleHeight"]]
            or not abs(float(profile["duration"]) - info["duration"]) <= 0.01
            or int(profile["bytes"]) != video.stat().st_size
        ):
            raise ValueError(
                "카메라 기준점은 다른 영상에 적용할 수 없습니다. 길이, 크기, 원본 파일을 확인하세요."
            )
        w = profile["size"][0]

        def check(key, lower, upper):
            v = np.asarray(profile[key], dtype=float)
            if v.shape != (len(lower),) or not np.all((lower <= v) & (v <= upper)):
                raise ValueError("카메라 설정값을 확인하세요 · " + key)
            profile[key] = v.tolist()

        check("camera", [-100, 10, 0.5], [100, 500, 250])
        check("field", [60, 35], [145, 105])
        check("region", [0] * 4, [1] * 4)
        l, top, r, bottom = profile["region"]
        if not (l < r and top < bottom):
            raise ValueError("기준 영역 범위를 확인하세요.")
        refs = np.asarray(profile["references"], dtype=float)
        if (
            refs.ndim != 2
            or refs.shape[1] != 5
            or not 1 <= len(refs) <= 80
            or not np.all(refs >= [0, 0.45 * w, -1.54, -0.16, -0.14])
            or not np.all(refs <= [info["duration"] - 0.1, 12 * w, 1.54, 1.05, 0.14])
        ):
            raise ValueError("카메라 기준 장면을 확인하세요.")
        profile["references"] = refs.tolist()
        if not isinstance(profile["name"], str) or not profile["name"].strip():
            raise ValueError("카메라 이름을 확인하세요.")
        return profile
    except (KeyError, TypeError, OverflowError, json.JSONDecodeError) as exc:
        raise ValueError("카메라 설정 파일을 읽을 수 없습니다.") from exc


def from_file(path, video, info):
    profile = load_profile(path, video, info)

    def references():
        for t, *pose in profile["references"]:
            with closing(decode(video, info, 10, t, min(t + 0.3, info["duration"]))) as frames:
                _, img = next(frames)
            yield cv.cvtColor(img, cv.COLOR_BGR2GRAY), pose

    return Tripod(profile, references())
