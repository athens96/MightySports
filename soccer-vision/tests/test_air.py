"""Measured high balls have camera coordinates, never implied possession."""

from types import SimpleNamespace

import cv2 as cv
import numpy as np
import pytest

from football.air import Flight
from football.game import PlayLog
from football.net import Detection
from football.tracks import control

DEFENDER = Detection(np.array([120.0, 214, 160, 268]), "player", 0.9, side="H", track=2)


def shot(items, *, seed=True, hidden=(), cut=-1, pan=-18, radius=3):
    track = Flight()
    old = np.zeros((480, 854), dtype=np.uint8)
    motion = np.eye(3)
    motion[0, 2] = pan
    for i, pos in enumerate(items):
        now = np.zeros_like(old)
        if pos is not None:
            cv.circle(now, pos, radius, 250, -1)
        camera = SimpleNamespace(gray=now, before=old if i != cut else None, motion=motion)
        start = seed and not i
        raw = [(*pos, 0.56, "expert")] if start else []
        observed = (np.array(pos), 0.56, "expert") if start else None
        yield track.update(camera, [DEFENDER], hidden, raw, observed, i / 10)
        old = now


def test_spots_can_be_reacquired_after_one_gap_but_never_invented():
    pts = [(250, 202), (275, 180), (300, 162), (325, 148), None, (375, 132), None, None, (450, 138)]
    result = list(shot(pts))
    assert [i for i, p in enumerate(result) if p is not None] == [2, 3, 5]
    for p, obs in zip(pts, result):
        if obs:
            assert obs[2] == "air" and np.linalg.norm(obs[0] - p) < 1
    assert control([DEFENDER], (DEFENDER.foot, 0.81, "air"), None) is None


def test_large_ball_is_only_visible_until_it_leaves_image():
    result = list(shot([(204, 211), (253, 151), (301, 98), (348, 53), (394, 15), None, None], radius=5))
    assert [i for i, p in enumerate(result) if p is not None] == [1, 2, 3, 4]


@pytest.mark.parametrize("case", ["cut", "sky", "turn", "logo", "pan"])
def test_no_flight_for_a_cut_unseeded_spots_a_turn_a_mask_or_camera_motion(case):
    pts = [(250, 201), (275, 180), (300, 163), (325, 148)]
    if case == "turn":
        pts[2] = (281, 195)
    if case == "pan":
        pts = [(250 - 18 * i, 150) for i in range(4)]
    result = list(
        shot(
            pts,
            seed=case != "sky",
            cut=1 if case == "cut" else -1,
            hidden=[(195, 170, 308, 222)] if case == "logo" else [],
        )
    )
    assert result == [None] * 4


def test_an_arc_toward_real_posts_can_be_a_shot_but_never_a_goal_or_pass():
    log = PlayLog()
    pts = [(114, 166), (153, 147), (192, 132), (231, 116), (270, 97)]
    for i, (x, y) in enumerate(pts):
        log.step(
            {
                "t": i / 10,
                "state": "play",
                "p": [],
                "owner": None,
                "scene": 0,
                "posts": [220, 150, 398, 150, 78, 0],
                "b": [x, y, 0.39 if i < 3 else 0.12, "expert" if i < 3 else "air"],
            }
        )
    assert [e["type"] for e in log.events] == ["shot"]
    assert not log.flight and not log.touch


def textured_flight(centers, *, pan=-8, quality=0.42, block=(), cut=-1, second=False):
    # The model can resolve these positions against a grandstand, while
    # brightness and difference images alone contain no usable spot.
    gray = np.full((480, 854), 129, np.uint8)
    track = Flight()
    motion = np.eye(3)
    motion[0, 2] = pan
    for i, point in enumerate(centers):
        camera = SimpleNamespace(gray=gray, before=gray if i != cut else None, motion=motion)
        choices = [(*point, quality, "expert")] if point else []
        if second and point:
            choices.append((point[0] + 28, point[1], quality, "expert"))
        observation = (np.array(point), quality, "expert") if i == 0 and point else None
        item = track.update(camera, [DEFENDER], block, choices, observation, i / 10)
        if item:
            assert np.isfinite(track.velocity).all()
            assert control([DEFENDER], item, None) is None
        yield item


def test_detector_arc_is_measured_in_the_image_even_against_a_detailed_background():
    pts = [
        (388, 222),
        (397, 212),
        (406, 204),
        (416, 199),
        (427, 197),
        None,
        (450, 202),
        (463, 210),
        (477, 221),
    ]
    result = list(textured_flight(pts))
    assert [i for i, p in enumerate(result) if p is not None] == [2, 3, 4, 6, 7, 8]
    for point, answer in zip(pts, result, strict=True):
        if answer:
            assert answer[2] == "air" and np.allclose(point, answer[0])


@pytest.mark.parametrize(
    "case", ["slow", "weak", "logo", "cut", "low", "turn", "flat", "ambiguous", "player"]
)
def test_no_spurious_arc_from_the_stands_or_a_rolling_ball(case):
    pts = [(388, 222), (397, 212), (406, 204), (416, 199)]
    if case == "slow":
        pts = [(388 - 8 * i, 194) for i in range(4)]
    if case == "low":
        pts = [(x, y + 75) for x, y in pts]
    if case == "turn":
        pts[2] = (369, 204)
    if case == "flat":
        pts = [(x, 198) for x, y in pts]
    if case == "player":
        pts = [(104, 242), (113, 232), (122, 224), (132, 219)]
    items = list(
        textured_flight(
            pts,
            quality=0.11 if case == "weak" else 0.47,
            block=[(300, 165, 472, 226)] if case == "logo" else [],
            cut=2 if case == "cut" else -1,
            second=case == "ambiguous",
        )
    )
    assert items == [None] * 4
