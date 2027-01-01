"""An oblique goal view needs fresh paint and a second, independent fit."""

import cv2 as cv
import numpy as np
import pytest

from football.camera import Camera
from football.fieldlines import GROUPS
from football.net import Detection
from football.pitch import project


class View:
    interval = 1.4

    def landmarks(self, image):
        # A detector can be confident about a penalty but wrong about the end.
        key = np.zeros((32, 3), np.float32)
        key[8, 2] = 0.98
        return 0.9, key


def camera_plane(eye, target, focal):
    forward = np.array(target) - eye
    forward = forward / np.linalg.norm(forward)
    right = np.array([-forward[1], forward[0], 0])
    right /= np.linalg.norm(right)
    basis = np.stack((right, np.cross(right, forward), forward))
    basis[:2] *= focal
    basis[:2] += np.array([[320], [180]]) * forward
    plane = np.column_stack((basis[:, :2], -basis @ eye))
    return plane


def pitch(omit=None):
    plane = camera_plane(np.array([111, 85, 11]), [96, 34, 0], 1100)
    image = np.full((360, 640, 3), (45, 133, 66), np.uint8)
    for index, group in enumerate(GROUPS[8:16]):
        if index != omit:
            xy = np.int32(project(plane, group[:, :2]).round())
            cv.polylines(image, [xy], False, (222, 230, 211), 1, cv.LINE_AA)
    for i, foot in enumerate(project(plane, [[105, 30.34], [105, 37.66]])):
        if omit != "pole" or i:
            cv.line(image, tuple(np.int32(foot)), tuple(np.int32(foot - [0, 45])), (255, 255, 255), 3)
    return image, plane


def register(camera, image, t):
    people = [Detection(np.array([x, 60, x + 8, 98]), "player", 0.9) for x in (50, 150, 220)]
    camera.step(image, t)
    return camera.register(View(), image, t, people)


@pytest.mark.parametrize("mirror", [False, True])
def test_penalty_view_requires_repeated_geometry(mirror):
    image, plane = pitch()
    ground = np.array([[94, 34], [105, 30.34], [105, 37.66], [91, 19], [96, 50]], float)
    pixels = project(plane, ground)
    if mirror:
        image = cv.flip(image, 1)
        pixels[:, 0] = 639 - pixels[:, 0]
        ground[:, 0] = 105 - ground[:, 0]
    camera = Camera()
    assert register(camera, image, 0) is None
    assert register(camera, image, 0.17) is None
    matrix = register(camera, image, 0.33)
    assert matrix is not None
    assert np.max(np.linalg.norm(project(matrix, pixels) - ground, axis=1)) < 0.6
    assert camera.posts is None and camera.matrix is None
    assert register(camera, image, 0.5) is not None
    assert register(camera, np.zeros_like(image), 0.67) is None
    assert register(camera, image, 1) is None


@pytest.mark.parametrize("omit", [4, 7, "pole"])
def test_missing_independent_evidence_stops_mapping(omit):
    image, _ = pitch()
    partial, _ = pitch(omit)
    camera = Camera()
    assert register(camera, image, 0) is None
    assert register(camera, image, 0.33) is not None
    assert register(camera, partial, 0.5) is None
    assert register(camera, partial, 0.67) is None


def wide_pitch(omit=None):
    # A high seat opposite the box. The outside touchline is visible, while
    # the far side of the box and arc are obscured.
    plane = camera_plane(np.array([9, 97, 11]), [11, 34, 0], 760)
    image = np.full((360, 640, 3), (45, 133, 66), np.uint8)
    for index in (0, 1, 3, 4, 6, -1):
        if index != omit:
            xy = np.int32(project(plane, GROUPS[index][:, :2]).round())
            cv.polylines(image, [xy], False, (222, 230, 211), 1, cv.LINE_AA)
    for i, foot in enumerate(project(plane, [[0, 30.34], [0, 37.66]])):
        if omit != "pole" or i:
            cv.line(image, tuple(np.int32(foot)), tuple(np.int32(foot - [0, 26])), (255, 255, 255), 2)
    return image, plane


@pytest.mark.parametrize("mirror", [False, True])
def test_wide_box_tracks_both_ends(mirror):
    image, plane = wide_pitch()
    ground = np.array([[11, 34], [0, 34], [14, 32], [5.5, 43.16], [16.5, 54.16]])
    pixels = project(plane, ground)
    if mirror:
        image = cv.flip(image, 1)
        pixels[:, 0] = 639 - pixels[:, 0]
        ground[:, 0] = 105 - ground[:, 0]
    camera = Camera()
    assert register(camera, image, 0) is None
    assert register(camera, image, 0.17) is None
    matrix = register(camera, image, 0.33)
    assert matrix is not None
    assert np.max(np.linalg.norm(project(matrix, pixels) - ground, axis=1)) < 0.8
    assert camera.posts is None and camera.matrix is None
    assert register(camera, image, 0.5) is not None
    assert register(camera, np.full_like(image, 255), 0.67) is None


@pytest.mark.parametrize("omit", [0, 1, 3, 4, 6, -1, "pole"])
def test_wide_box_loses_support(omit):
    image, _ = wide_pitch()
    partial, _ = wide_pitch(omit)
    camera = Camera()
    assert register(camera, image, 0) is None
    assert register(camera, image, 0.33) is not None
    assert register(camera, partial, 0.5) is None
    assert register(camera, partial, 0.67) is None


def test_wide_box_rejects_washed_out_interior_with_edges_intact():
    image, plane = wide_pitch()
    camera = Camera()
    assert register(camera, image, 0) is None
    assert register(camera, image, 0.33) is not None
    interior = project(plane, [[6, 17], [15, 17], [15, 52], [6, 52]])
    cv.fillConvexPoly(image, np.int32(interior.round()), (250, 250, 250))
    assert register(camera, image, 0.5) is None
    assert register(camera, image, 0.67) is None
