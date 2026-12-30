"""The two pose networks may help a track, but cannot invent a ball or goal."""

from copy import deepcopy

import numpy as np
import pytest

from football.analysis import settings
from football.contact import evaluate, probabilities
from football.pose import PoseReview, associate, available, encoded, window

IMG = np.zeros((240, 320, 3), np.uint8)
BOX = [2, "A", "player", 80, 0, 120, 105]
RIVAL = [3, "H", "player", 92, 0, 136, 105]
Q = np.zeros((12, 3))
Q[8:] = [[93, 78, 0.8], [109, 78, 0.8], [90, 96, 0.91], [109, 97, 0.91]]


def frame(t=1, **changes):
    return {
        "t": t,
        "state": "play",
        "scene": 1,
        "b": [113, 100, 0.9, "zoom"],
        "owner": None,
        "p": [BOX],
        **changes,
    }


def constant(key, path):
    return lambda image, crop: [(BOX[3:], Q)]


def auto(loader=constant):
    return PoseReview("auto", {"rtmo": "a", "movenet": "b"}, loader)


def test_one_to_one_matching_crops_are_local_and_no_face_is_saved():
    persons = [BOX, RIVAL]
    assert list(associate(persons, [(BOX[3:], Q)])) == [2]
    assert set(associate(persons, [(RIVAL[3:], Q), (BOX[3:], Q)])) == {2, 3}
    assert not associate(persons, [([82, 0, 115, 35], Q)])
    assert not associate([], [(BOX[3:], Q)])
    out = encoded({2: Q})[0]
    assert len(out) == 37 and out[-3:] == [109, 97, 91]
    assert out[1:4] == [0, 0, 0]
    for point in [[1, 1], [1278, 718], [610, 302]]:
        left, top, w, h = window(frame(b=[*point, 0.9, "zoom"]), 1280, 720)
        assert 0 <= left <= point[0] <= left + w <= 1280 and 0 <= top <= point[1] <= top + h <= 720
    assert window(frame(b=[]), 1280, 720) == (0, 0, 1280, 720)


def test_model_consensus_is_not_a_second_time_sample():
    review = auto()
    a, b = frame(2.8), frame(2.9)
    review.step(a, IMG)
    assert a["pose"] == "rtmo" and a["contact"]["second"] == "movenet"
    assert a["owner"] is None and a["contact"]["state"] == "single"
    review.step(b, IMG)
    assert b["contact"]["state"] == "touch" and b["contact"]["prior"] == 2.8
    assert b["owner"] == 2 and b["contact"]["before"] is None
    assert review.models["calls"] == {"rtmo": 2, "movenet": 2}
    assert review.models["resolved"] == review.models["contacts"] == 1 and review.models["double"] == 2


@pytest.mark.parametrize(
    "disruption",
    [
        {"state": "black"},
        {"state": "off"},
        {"state": "repeat"},
        {"state": "skip"},
        {"state": "frozen"},
        {"b": [113, 100, 0.9, "air"]},
        {"scene": 2},
    ],
)
def test_no_contact_across_breaks_or_camera_cut(disruption):
    review = auto()
    first, middle, last = frame(0), frame(0.1, **disruption), frame(0.2)
    for f in (first, middle, last):
        review.step(f, IMG)
    assert last["owner"] is None and last["contact"]["state"] == "single"
    if middle["state"] != "play":
        assert "joints" not in middle
    if middle["b"][3] == "air":
        assert "contact" not in middle


def test_equal_evidence_is_a_duel_and_cannot_issue_possession():
    d = frame(p=[BOX, RIVAL], owner=2)
    candidate = evaluate(d, {2: Q, 3: Q})
    assert {candidate["track"], candidate["rival"]} == {2, 3} and candidate["state"] == "duel"
    review = auto()
    review.resolve(d, candidate)
    assert d["owner"] is None and d["contact"]["before"] == 2
    assert review.models["withheld"] == 1 and review.models["duels"] == 1
    # Forced conflict: each model detects only a different participant.
    conflict = frame(p=[BOX, RIVAL], owner=3)
    review.resolve(conflict, evaluate(conflict, {2: Q}), evaluate(conflict, {3: Q}))
    assert conflict["owner"] is None and conflict["contact"]["state"] == "duel"
    assert review.models["double"] == 0


def test_no_shortcuts_for_weak_evidence():
    for b in ([], [110, 100, 0.9, "flow"], [110, 100, 0.9, "air"], [250, 123, 0.9, "zoom"]):
        assert evaluate(frame(b=b), {2: Q}) is None
    for role in ("ref", "keeper"):
        assert evaluate(frame(p=[[2, "A", role, *BOX[3:]]]), {2: Q}) is None
    weak = Q.copy()
    weak[-2:, 2] = 0.15
    assert evaluate(frame(), {2: weak}) is None
    assert np.isclose(sum(probabilities(np.array([900, 900]))), 1)
    assert probabilities(np.array([])).tolist() == [1.0]
    x = auto()
    for t in (0, 0.5):
        last = frame(t)
        x.step(last, IMG)
    assert last["owner"] is None
    team = auto()
    for t in (0, 0.1):
        last = frame(t, p=[[2, "?", *BOX[2:]]])
        team.step(last, IMG)
    assert last["contact"]["state"] == "touch" and last["owner"] is None


def test_auto_fallback_no_sessions_no_fabrication_and_bad_digest(tmp_path):
    cfg = settings({"pose": "auto"}, 10)
    assert cfg["pose"] == "auto"
    with pytest.raises(ValueError):
        settings({"pose": "wrong"}, 10)
    with pytest.raises(ValueError):
        PoseReview("rtmo", {})
    (tmp_path / "rtmo-s.onnx").write_bytes(b"other network")
    assert available([tmp_path]) == {}
    f = frame()
    PoseReview("auto", {}).step(f, IMG)
    assert f == frame()
    tries = []

    def fail_first(key, path):
        tries.append(key)
        if key == "rtmo":
            raise RuntimeError("unavailable")
        return constant(key, path)

    review = auto(fail_first)
    review.step(f, IMG)
    review.step(frame(1.1), IMG)
    assert f["pose"] == "movenet" and tries == ["rtmo", "movenet"]
    assert review.models["unavailable"] == ["rtmo"]
    with pytest.raises(RuntimeError):
        PoseReview("rtmo", {"rtmo": "a"}, fail_first).step(frame(), IMG)


def test_event_attaches_only_to_confirmed_track_same_cut_and_time():
    item = {
        "type": "shot",
        "known": 3.7,
        "track": 2,
        "t": 2.8,
        "scene": 1,
        "source": "motion",
        "note": "슈팅",
    }
    frames = [frame(t) for t in (2.8, 2.9)]
    review = auto()
    for f in frames:
        review.step(f, IMG)
    for changes in ({"track": 3}, {"known": 2.85}, {"scene": 2}, {"t": 4.2, "known": 4.4}):
        e = {**item, **changes}
        PoseReview.link(e, frames)
        assert "contactAt" not in e
    for e in (deepcopy(item), {**item, "type": "pass", "from": 2.8, "t": 3.65}):
        PoseReview.link(e, frames)
        assert e["contactAt"] == 2.9
        assert "근접" in e["note"] and "score" not in e and "player" not in e
