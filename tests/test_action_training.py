"""Moments derived from people's boxes, checked on hand-made movements."""

import numpy as np

from tools.court_training import action_check, action_data

FPS = 25


def standing(*spots, count=75, height=100.0):
    boxes = np.empty((count, len(spots), 4))
    for i, x in enumerate(spots):
        boxes[:, i] = x - 20, 200, 40, height
    return boxes


def flight(points, count=75, size=8.0):
    """Ball centre on straight lines between (frame, x, y) points."""
    t, x, y = map(np.array, zip(*points, strict=True))
    at = np.arange(count)
    half = size / 2
    return np.stack(
        [
            np.interp(at, t, x) - half,
            np.interp(at, t, y) - half,
            np.full(count, size),
            np.full(count, size),
        ],
        1,
    )


def test_soccer_pass_starts_when_the_ball_leaves_the_boot():
    people = standing(100, 600)
    ball = flight([(0, 118, 298), (30, 118, 298), (50, 584, 298), (74, 584, 298)])
    [(sent, received, a, b)] = action_data.from_feet(ball, people, FPS)
    assert abs(sent - 30) <= 2 and abs(received - 50) <= 2
    assert (a, b) == (0, 1)


def test_basketball_pass_starts_at_the_last_held_picture():
    people = standing(100, 600)
    ball = flight([(0, 112, 240), (30, 112, 240), (45, 590, 235), (74, 590, 235)])
    [(sent, received, a, b)] = action_data.from_hands(ball, people, FPS)
    assert abs(sent - 30) <= 3 and abs(received - 45) <= 3
    assert (a, b) == (0, 1)


def test_keeping_the_ball_is_never_a_pass():
    people = standing(100, 600)
    held = flight([(0, 112, 240), (74, 112, 240)])
    assert action_data.from_hands(held, people, FPS) == []
    rolled = flight([(0, 118, 298), (74, 118, 298)])
    assert action_data.from_feet(rolled, people, FPS) == []


def test_a_label_and_a_reading_are_counted_once():
    count = action_check.matched
    assert count([1.0, 2.0], [1.1, 1.15, 2.3], 0.2) == 1
    assert count([1.0, 1.3], [1.15, 1.45], 0.2) == 2
    assert count([1.0], [1.2], 0.2) == 1 and count([], [1.0], 0.2) == 0


def test_hit_labels_use_the_middle_of_a_run(tmp_path):
    rows = ["file name,visibility,x-coordinate,y-coordinate,status"]
    rows += [f"{i:04}.jpg,1,1,1,{s}" for i, s in enumerate("0110200101")]
    (tmp_path / "Label.csv").write_text("\n".join(rows), encoding="utf-8-sig")
    assert action_check.hits(tmp_path) == [1.5, 7.0, 9.0]
