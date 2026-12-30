import json
from contextlib import closing
from pathlib import Path

import cv2 as cv
import numpy as np
import pytest

from football.analysis import settings
from football.anchors import MarkedViews, from_marks, pitch_transform, register, validate_views
from football.media import decode, probe
from football.pitch import project

ROOT = Path(__file__).resolve().parents[1]
VIDEO = ROOT / "web/kick.mp4"


def example():
    return json.loads((ROOT / "examples/kick-landmarks.json").read_text())


def test_unused_field_markers_match_in_free_kick():
    # The posts, spot and two line intersections are independent of the six user clicks.
    held = np.array(
        [
            [201, 304, 0, 37.66],
            [356, 248, 0, 30.34],
            [607, 320, 11, 34],
            [809, 82, 0, 0],
            [629, 149, 0, 13.84],
        ]
    )
    data = settings({"views": example()}, 7.2)["views"]
    back = pitch_transform(np.array(data[0]["points"]))
    residual = project(back, held[:, :2] / [1280, 720]) - held[:, 2:]
    assert max(np.linalg.norm(residual, axis=1)) < 0.75
    assert "views" not in settings({}, 7.2)


@pytest.mark.parametrize(
    "invalid",
    [
        [],
        None,
        example() * 6,
        [{}],
        [{"t": 0, "points": None}],
        [{"t": 7.2, "points": example()[0]["points"]}],
        [{"t": float("nan"), "points": example()[0]["points"]}],
        [{"t": 2, "points": example()[0]["points"][:3]}],
        [{"t": 2, "points": example()[0]["points"] + [example()[0]["points"][0]]}],
        [{"t": 2, "points": [[0.2, 0.2, 0, 0], [0.8, 0.2, 0, 0], [0.2, 0.8, 0, 68], [0.8, 0.8, 105, 68]]}],
        [{"t": 2, "points": [[0.2, 0.2, 0, 0], [0.8, 0.2, 105, 0], [0.2, 0.8, 0, 68], [1.1, 0.8, 105, 68]]}],
        [
            {
                "t": 2,
                "points": [
                    [0.2, 0.2, 0, 0],
                    [0.8, 0.2, 105, 0],
                    [0.2, 0.8, 0, 68],
                    [float("nan"), 0.8, 105, 68],
                ],
            }
        ],
    ],
)
def test_invalid_marks_rejected_before_analysis(invalid):
    with pytest.raises(ValueError):
        validate_views(invalid, 7.2)


@pytest.mark.parametrize(
    "points",
    [
        [[0.1, 0.2, 105, 0], [0.8, 0.2, 0, 0], [0.1, 0.8, 105, 68], [0.8, 0.8, 0, 68]],
        [[0.1, 0.2, 0, 68], [0.8, 0.2, 105, 68], [0.1, 0.8, 0, 0], [0.8, 0.8, 105, 0]],
        [[0.1, 0.2, 0, 0], [0.8, 0.2, 105, 0], [0.1, 0.8, 0, 68], [0.8, 0.8, 105, 68], [0.7, 0.5, 52.5, 34]],
        [[0.1, 0.2, 0, 0], [0.3, 0.2, 52.5, 0], [0.5, 0.2, 105, 0], [0.8, 0.2, 0, 68]],
        [[0.1, 0.2, 0, 0], [0.3, 0.2, 0, 13.84], [0.5, 0.7, 0, 24.84], [0.8, 0.8, 0, 68]],
    ],
)
def test_invalid_orientation_or_geometry_rejected(points):
    with pytest.raises(ValueError):
        settings({"views": [{"t": 2.0, "points": points}]}, 7.2)


def test_local_or_mirrored_image_matches_cannot_lock_a_camera():
    original = np.random.default_rng(29).uniform([100, 30], [1120, 500], (50, 2)).astype(np.float32)
    assert register(original[:6], original[:6], 1280, 720) is None
    assert register(original * 0.05, original * 0.05, 1280, 720) is None
    assert register(original * [-1, 1] + [1280, 0], original, 1280, 720) is None
    assert register(original + [12, 0], original, 1280, 720) is not None
    with pytest.raises(ValueError):
        MarkedViews((1280, 720), [(np.zeros((720, 1280), np.uint8), example()[0]["points"])])


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 프리킥 영상이 필요한 검사")
def test_follow_real_view_clear_when_cut_and_relocate():
    info = probe(VIDEO)
    markers = from_marks(VIDEO, info, example(), [0.02, 0.05, 0.24, 0.06])
    with closing(decode(VIDEO, info, 10, 2, 2.38)) as stream:
        images = [(t, cv.cvtColor(frame, cv.COLOR_BGR2GRAY)) for t, frame in stream]
    assert len(images) >= 3
    for t, img in images:
        matrix = markers.locate(img, t)
        assert matrix is not None
        board = project(matrix, [[852, 550]])[0]
        assert np.linalg.norm(board - [25.24, 48.41]) < 1.0
    assert markers.locate(np.zeros_like(images[0][1]), 2.4) is None
    assert markers.active is None
    markers.reset()
    assert markers.previous is None
    assert markers.locate(images[0][1], 2.5) is not None
