"""Evidence for a shirt number must survive repeats, occlusion and scene breaks."""

import numpy as np
import pytest

from football.analysis import settings
from football.jerseys import ShirtNumbers, one_vote, strips


def test_opt_in_is_independent_of_board_ocr():
    assert settings({}, 12)["shirts"] is False
    assert settings({"ocr": False, "shirts": True}, 12)["shirts"] is True


@pytest.mark.parametrize(
    "values, expected",
    [
        ([("77", 0.99), ("7", 0.96)], None),
        ([("77", 0.99), ("77", 0.96)], ("77", 0.99)),
        ([("77", 0.74), ("7", 0.41)], None),
        ([("9", 0.79), ("9", 0.84)], ("9", 0.84)),
        ([("9", 0.82), ("9", 0.82)], None),
        ([("99", 0.99), ("99", 0.2)], ("99", 0.99)),
        ([("1A", 0.99), ("01", 0.99)], None),
        ([("000", 0.99), ("028", 0.99)], None),
    ],
)
def test_conflicting_readings_and_weak_digits(values, expected):
    assert one_vote(values) == expected


@pytest.mark.parametrize("problem", ["same-frame", "club", "different", "weak", "expired"])
def test_conflicting_or_stale_observations_are_never_credits(problem):
    j = ShirtNumbers()
    j.scene = 1
    j.vote(0, 1, "H", "9", 0.95)
    j.vote(0.2, 1, "H", "9", 0.89)
    j.vote(
        0.2 if problem == "same-frame" else 6.5 if problem == "expired" else 0.5,
        1,
        "A" if problem == "club" else "H",
        "3" if problem == "different" else "9",
        0.89 if problem == "weak" else 0.98,
    )
    assert j.hints == []


def test_repeated_shirt_crops_are_not_multiple_votes_or_cross_cut():
    image = np.full((150, 180, 3), 22, np.uint8)
    image[40:50, 45:58] = 228
    calls = []

    def read(images):
        calls.append(len(images))
        return [("9", 0.98)] * len(images), 0

    p = [2, "A", "player", 30, 20, 78, 120]
    ref = [3, "?", "ref", 90, 25, 120, 119]
    numbers = ShirtNumbers(read)

    def frame(t, scene=1, people=(p, ref), state="play"):
        numbers.step(image, {"scene": scene, "state": state, "t": t, "p": people})

    assert not strips(np.full((99, 40, 3), 33, np.uint8))
    frame(0, people=(p, [4, "A", "player", 50, 20, 62, 121]))
    assert not calls
    frame(0.2)
    frame(0.3)
    frame(0.4)
    assert calls == [2, 2] and not numbers.hints
    frame(0.5, state="skip")
    frame(0.6)
    frame(0.8)
    assert not numbers.hints
    frame(1, scene=2)
    frame(1.2, scene=2)
    assert not numbers.hints
    frame(1.4, scene=2)
    frame(1.6, scene=2)
    assert numbers.hints == [
        {"scene": 2, "track": 2, "side": "A", "no": "9", "times": [1, 1.2, 1.4], "confidence": 0.98}
    ]
    assert p == [2, "A", "player", 30, 20, 78, 120]
