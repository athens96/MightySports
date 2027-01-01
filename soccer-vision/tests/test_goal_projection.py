"""A goal alone cannot validate the scale at the other end of a wide shot."""

import cv2 as cv
import numpy as np
import pytest

from football.camera import Camera
from football.fieldlines import GROUPS
from football.net import Detection
from football.pitch import POINTS, project
from football.posts import find_goal
from football.projection import projection


class EndView:
    interval = 1.4

    def __init__(self, side, contrast=12):
        self.pose = np.array([52.5, 88, 12, 0.68 if side else -0.68, 0.20, np.log(760), 0])
        plane = projection(self.pose, np.array([640, 360]))
        self.matrix = np.linalg.inv(plane)
        self.image = np.full((360, 640, 3), [50, 125, 60], np.uint8)
        for i, group in enumerate(GROUPS):
            v = 90 if i in (0, 8, 16) else contrast
            points = project(plane, group[:, :2]).round().astype(np.int32)
            cv.polylines(self.image, [points], False, (50 + v, 125 + v, 60 + v), 1, cv.LINE_AA)
        self.ground = np.array(
            [[15, 34], [12, 25], [17, 40], [19, 30], [22, 43], [29, 44], [34, 29], [25, 19]], float
        )
        if side:
            self.ground[:, 0] = 105 - self.ground[:, 0]
        self.feet = project(plane, self.ground)
        self.people = [Detection(np.array([x - 4, y - 20, x + 4, y]), "player", 0.9) for x, y in self.feet]
        # Landmark compression leaves the goal exactly in place.
        compressed = plane @ np.array([[0.6, 0, side * 0.4], [0, 1, 0], [0, 0, 1]])
        self.key = np.column_stack((project(compressed, POINTS), np.full(32, 0.95))).astype(np.float32)
        base = project(plane, [[side, 30.34], [side, 37.66]]).round().astype(int)
        for x, y in base:
            cv.line(self.image, (x, y), (x, y - 26), (255, 255, 255), 2)
        cv.line(self.image, *[tuple(p) for p in (base - [0, 26])], (255, 255, 255), 2)

    def landmarks(self, image):
        return 0.97, self.key

    def tracking(self):
        camera = Camera()
        camera.posts = find_goal(self.image, self.matrix)
        camera.pose = self.pose
        camera.matrix = self.matrix
        camera.measured = camera.post_time = 0
        return camera


@pytest.mark.parametrize("side", [0, 105])
def test_same_goal_with_faint_box_lines_recovers_scale_but_reset_keeps_initial_measurement(side):
    view = EndView(side)
    camera = view.tracking()
    result = camera.register(view, view.image, 1.5, view.people)
    assert np.max(np.linalg.norm(project(result, view.feet) - view.ground, axis=1)) < 1
    assert camera.measured == 1.5
    camera.reset()
    fresh = Camera().register(view, view.image, 1.5, view.people)
    assert fresh is not None
    np.testing.assert_allclose(camera.register(view, view.image, 1.5, view.people), fresh)


@pytest.mark.parametrize("reason", ["no_box", "stale", "other_end", "few_players", "moved_posts"])
def test_reject_unsupported_goal_retry(reason):
    view = EndView(0, contrast=0 if reason == "no_box" else 12)
    camera = view.tracking()
    points, height, side = camera.posts
    if reason == "stale":
        camera.measured = -2
    if reason == "other_end":
        camera.posts = (points, height, 105)
    if reason == "few_players":
        view.people = view.people[:4]
    if reason == "moved_posts":
        camera.posts = (points + [45, 0], height, side)
    fresh = Camera().register(view, view.image, 1.5, view.people)
    assert fresh is not None
    np.testing.assert_allclose(camera.register(view, view.image, 1.5, view.people), fresh)
    assert camera.pose is None


def test_fixed_scorer_text_does_not_stop_goal_pan():
    view = EndView(0)
    camera = view.tracking()
    background = view.image.copy()
    background[:, :, 0] = np.maximum(background[:, :, 0], 70)
    rng = np.random.default_rng(34)
    for x, y in rng.integers([45, 30], [590, 230], size=(60, 2)):
        cv.circle(background, (x, y), 3, (132, 173, 120), -1)

    def frame(offset):
        image = np.roll(background, offset, axis=1)
        image[257:335] = (180, 20, 12)
        for y in (286, 320):
            cv.putText(
                image, "HOME TEAM 3   AWAY TEAM 0", (80, y), cv.FONT_HERSHEY_SIMPLEX, 0.99, (255, 255, 255), 2
            )
        return image

    camera.step(frame(0), 0)
    assert not camera.step(frame(-19), 1 / 6)
    np.testing.assert_allclose(camera.motion[:2, 2], [-19, 0], atol=1)
