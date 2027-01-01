"""Camera registration, pan, zoom, cuts and visible goal frames."""

from __future__ import annotations

import cv2 as cv
import numpy as np

from .captions import banner_box
from .endview import end_view
from .fieldlines import locate
from .pitch import calibrate, project
from .posts import Corner, align, find_goal, image_goal


def consistent(matrix, posts):
    """Cross-check the pitch estimate against the measured goal, in metres."""
    bases, _, side = posts
    ground = project(matrix, bases)
    return ground is not None and (
        np.max(np.abs(ground[:, 0] - side)) < 8
        and abs(ground[:, 1].mean() - 34) < 10
        and 3.9 < abs(ground[0, 1] - ground[1, 1]) < 11.3
    )


def same_goal(previous, measured):
    base, height, side = previous
    points, high, end = measured
    return (
        end == side
        and 0.8 * height < high < 1.25 * height
        and np.max(np.linalg.norm(points - base, axis=1)) < 0.4 * height
    )


def texture(bgr):
    small = cv.resize(bgr, (192, 108), interpolation=cv.INTER_AREA)
    hsv = cv.cvtColor(small, cv.COLOR_BGR2HSV)
    # Includes olive and washed-out turf under stadium lights.
    grass = cv.inRange(hsv, (22, 15, 34), (92, 255, 253))
    fraction = float(np.count_nonzero(grass)) / grass.size
    black = np.quantile(hsv[..., 2], 0.97) < 24
    return fraction, black


def scattered_motion(delta):
    """The crowd and the score can move while the picture on the pitch is frozen."""
    h, w = delta.shape
    middle = delta[h // 8 : h * 7 // 8, w // 10 : w * 9 // 10]
    strong = cv.blur(middle, (3, 3)) > 10
    tiles = cv.resize(strong.astype(np.float32), (12, 8), interpolation=cv.INTER_AREA)
    return np.count_nonzero(tiles * middle.size / tiles.size >= 3) >= 4


class Camera:
    def __init__(self):
        self.prev = None
        self.end_time = -100
        self.end_view = None
        self.matrix = None
        self.pose = None
        self.refined = -100
        self.posts = None
        self.corner = None
        self.penalty = False
        self.corner_time = -100
        self.checked = self.measured = self.post_time = -100
        self.motion = np.eye(3)
        self.gray = self.before = None
        self.image = None
        self.still = 0.0
        self.last_t = 0

    def step(self, image, t):
        height, width = image.shape[:2]
        gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
        self.image = image if height <= 540 else None
        self.before, self.gray = self.gray, gray
        scale = 640 / width
        now = cv.resize(gray, (640, round(height * scale)))
        old, self.prev = self.prev, now
        self.motion = np.eye(3)
        if self.end_view is not None and (self.end_time != self.last_t or t - self.last_t > 0.4):
            self.end_view = None
        elapsed, self.last_t = t - self.last_t, t
        if old is None:
            self.still = 0.0
            return True
        delta = cv.absdiff(now, old)
        change = float(delta.mean())
        if change < 0.6:
            self.still = 0.0 if scattered_motion(delta) else self.still + elapsed
            return False
        self.still = 0.0
        # Fixed scorer text can outvote the moving stands and goal during a pan.
        mask = None
        if self.posts is not None and self.pose is not None:
            band = banner_box(image)
            if band is not None:
                mask = np.full_like(old, 255)
                mask[round(band[1] * scale) - 5 : round(band[3] * scale) + 6] = 0
        src = cv.goodFeaturesToTrack(old, 220, 0.01, 9, blockSize=5, mask=mask)
        motion = None
        n = 0
        if src is not None and len(src) >= 10:
            dst, flag, error = cv.calcOpticalFlowPyrLK(old, now, src, None, winSize=(19, 19), maxLevel=3)
            good = (flag.ravel() == 1) & (error.ravel() < 24)
            if good.sum() >= 9:
                motion, support = cv.estimateAffinePartial2D(
                    src[good] / scale, dst[good] / scale, ransacReprojThreshold=3.4 / scale, maxIters=350
                )
                n = int(support.sum()) if support is not None else 0
        bad = (
            motion is None
            or n < 9
            or n < len(src) * 0.12
            or not 0.78 <= motion[0, 0] <= 1.26
            or abs(motion[0, 1]) > 0.15
        )
        cut = change > 55 or (bad and change > 12)
        if cut:
            self.reset()
            self.before = None
        elif not bad:
            self.motion[:2] = motion
            if self.matrix is not None:
                self.matrix = self.matrix @ np.linalg.inv(self.motion)
            if self.posts is not None:
                base, high, side = self.posts
                self.posts = (project(self.motion, base), high * self.motion[0, 0], side)
            if self.corner is not None:
                self.corner = self.corner.advance(self.motion)
        elif change > 7:
            self.reset()
        return cut

    def reset(self):
        self.end_view = None
        self.matrix = None
        self.pose = None
        self.refined = -100
        self.posts = None
        self.corner = None
        self.penalty = False
        self.corner_time = -100
        self.checked = self.measured = self.post_time = -100

    def _check_fallback(self, image, players, t, score, key, nominal, posts):
        """Only challenge a goal-pinned fallback with fresh evidence from this shot."""
        if (
            self.pose is None
            or self.matrix is None
            or self.posts is None
            or self.posts[2] != posts[2]
            or self.corner is not None
            or t - self.measured > 2.1
            or t - self.post_time > 2.6
            or players is None
            or len(players) < 6
            or score < 0.8
        ):
            return None
        # Agreement at the posts alone can hide severe distortion further away.
        feet = [p.foot for p in players]
        tracked = project(self.matrix, feet)
        delta = np.linalg.norm(project(align(nominal, posts), feet) - tracked, axis=1)
        if not np.isfinite(delta).all() or np.median(delta) <= 4:
            return None
        retry = locate(image, players, (score, key), self.pose, self.matrix, goal=posts[2])
        if retry is None:
            return None
        measured = find_goal(image, retry.matrix)
        if measured is None or not same_goal(self.posts, measured):
            return None
        current = project(align(retry.matrix, measured), feet)
        if np.percentile(np.linalg.norm(current - tracked, axis=1), 80) < 3:
            return retry, measured
        return None

    def register(self, net, image, t, players=None):
        h, w = image.shape[:2]
        interval = 0.55 if self.matrix is None or self.corner is not None else net.interval
        if h <= 540 and self.penalty and self.posts is None:
            # A pan may show a single post for less than one normal field update.
            interval = min(interval, 0.30)
        measure = t - self.checked >= interval - 1e-5
        if measure:
            score, key = net.landmarks(image)
            nominal = calibrate(score, key, image.shape)
            obs = nominal
            estimate = None
            if players is not None:
                estimate = locate(image, players, (score, key), self.pose, self.matrix)
                self.refined = t
                obs = estimate.matrix if estimate is not None else None
            self.checked = t
            strength = max(key[8, 2], key[21, 2])
            self.penalty = strength >= 0.54 and score >= 0.55
            # Permit the independent goal-frame check on a partial view.
            probe = nominal if obs is None else obs
            posts = find_goal(image, probe) if strength >= 0.4 else None
            if posts is not None and obs is None and consistent(probe, posts):
                obs = probe
                retry = self._check_fallback(image, players, t, score, key, obs, posts)
                if retry is not None:
                    estimate, posts = retry
                    obs = estimate.matrix
            if posts is None and h <= 540 and self.penalty:
                posts = image_goal(image, key)
                if isinstance(posts, Corner):
                    self.corner = posts
                    self.corner_time = t
                    self.posts = posts = None
                if posts is not None:
                    # A painted gridiron can look like a midfield line. Reject a
                    # ground plane that disagrees with both visible goal posts.
                    if not consistent(obs, posts):
                        self.matrix = obs = None
                    self.posts = posts
                    self.post_time = t
            if obs is not None:
                if posts is not None:
                    self.posts = posts
                    self.post_time = t
                    obs = align(obs, posts)
                elif self.posts is not None:
                    base, _, side = self.posts
                    # A short occlusion can hide a post without cutting the camera.
                    in_view = np.all((base > [0, 0]) & (base < [w, h]))
                    if h <= 540 and in_view and t - self.post_time < 1.6 and not consistent(obs, self.posts):
                        # Keep the tracked uprights through a short occlusion.
                        # A conflicting field projection would reject a ball in flight.
                        obs = None
                    elif (
                        in_view
                        and t - self.post_time < 2.6
                        and abs(project(obs, base).mean(axis=0)[0] - side) < 8
                    ):
                        obs = align(obs, self.posts)
                    else:
                        self.posts = None
                self.matrix = obs
                self.pose = estimate.pose if estimate is not None and obs is not None else None
                self.measured = t
            if posts is not None:
                self.corner = None
        elif (
            players is not None
            and self.pose is not None
            and self.matrix is not None
            and self.posts is None
            and t - self.refined >= 0.28
        ):
            # Keep pitch coordinates aligned between expensive network calls.
            self.refined = t
            estimate = locate(image, players, previous=self.pose, matrix=self.matrix)
            if estimate is not None:
                self.matrix, self.pose, self.measured = estimate.matrix, estimate.pose, t
        if t - self.corner_time > 1.25:
            self.corner = None
        if self.corner is not None and not self.corner.agrees(self.matrix):
            # A misleading grid or occluded pitch line should not turn a
            # ball at the player's feet into a pass several metres away.
            self.matrix = None
        if t - self.post_time > 2.6:
            self.posts = None
        ttl = 0.68 if self.pose is not None and self.posts is None else max(2.1, net.interval * 1.6)
        if t - self.measured > ttl:
            self.matrix = None
            self.pose = None
        # Never feed an oblique ground map back into broadcast tracking or goal detection.
        if self.matrix is not None or self.posts is not None or self.corner is not None or players is None:
            self.end_view = None
        elif self.end_view is not None or (measure and self.penalty):
            self.end_time = t
            self.end_view, fallback = end_view(image, players, self.end_view, self.motion, measure)
            return fallback
        return self.matrix
