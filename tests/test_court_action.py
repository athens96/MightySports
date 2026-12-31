"""Swing scores: one clock, one name per court end, one session at a time."""

import numpy as np
import onnxruntime as ort
import pytest

from courts import action
from courts.geometry import Geometry, Settings, Shot
from courts.session import Session

# The anchor order starts at one end of the left sideline.
BEHIND = [[0.10, 0.85], [0.30, 0.25], [0.70, 0.25], [0.90, 0.85]]
SIDELINE = [[0.1, 0.3], [0.9, 0.3], [0.98, 0.8], [0.02, 0.8]]


def court(anchors=BEHIND):
    return Geometry(
        Settings.from_dict({"sport": "tennis", "anchors": anchors}), 640, 360
    )


def picture(n=0, size=(360, 640)):
    return np.full((*size, 3), n, np.uint8)


class Script:
    """Answers with prepared scores and keeps every picture it was shown."""

    def __init__(self, scores=None):
        self.scores = scores or {}
        self.seen = []

    def __call__(self, frames, codes):
        assert frames.shape == (3, 144, 256)
        self.seen.append((frames[:, 0, 0].tolist(), codes))
        # The answer belongs to the picture four samples back.
        logits = np.full(6, -8.0, np.float32)
        for column, value in self.scores.get(
            len(self.seen) - 1 - action.NEXT, {}
        ).items():
            logits[column] = value
        return np.full(action.CODES, len(self.seen), np.float32), logits


def play(run, count, step=1 / 15, *, shot=None, start=0.0, watch=None):
    watch = watch or action.Swing()
    shot = shot or Shot("play", 1, court())
    return [
        watch.update(picture(i % 250), start + i * step, shot, [], None, run)
        for i in range(count)
    ]


def test_a_score_belongs_to_an_earlier_moment_and_a_court_end():
    # Serve and swing columns of one end count together, bounces separately.
    run = Script({10: {3: 2.0}, 20: {0: 1.0, 1: -3.0}, 25: {4: -9.0, 5: 9.0}})
    rows = play(run, 40)
    assert rows[:4] == [None, {}, {}, {}]
    for i, r in enumerate(rows[4:]):
        assert r["t"] == round(i / 15, 4)
    ends = [(r["left"], r["right"], r["bounce"]) for r in rows[4:]]
    assert ends[10] == (0.0, 0.881, 0.0)
    assert ends[20] == (0.731, 0.0, 0.0)
    assert ends[25] == (0.0, 0.0, 1.0)


@pytest.mark.parametrize("fps", [12, 12.5, 15, 18, 19, 20, 21, 24, 25, 30, 50, 60])
def test_faster_video_is_thinned_to_the_trained_rate(fps):
    run = Script()
    rows = play(run, round(fps * 3), 1 / fps)
    assert rows[0] is None and None not in rows[1:]
    assert 11 <= len(run.seen) / 3 <= 17
    times = [r["t"] for r in rows if r]
    assert times == sorted(set(times)) and len(times) == len(run.seen) - action.NEXT


@pytest.mark.parametrize("source", [18, 20, 23.976, 24, 25, 29.97, 30, 50, 60])
def test_file_sampling_keeps_original_picture_times_and_a_continuous_swing(source):
    # A file supplies the first real picture on or after each requested instant.
    fps = Settings.from_dict({"sport": "tennis"}).fps
    watch, net = action.Swing(), Script()
    shot = Shot("play", 1, court())
    due = 0
    stamps, scores = [], []
    for i in range(round(source * 3)):
        t = i / source
        if t < due - 1e-6:
            continue
        due = (int((t + 1e-6) * fps) + 1) / fps
        before = len(net.seen)
        score = watch.update(picture(i), t, shot, [], None, net)
        if len(net.seen) != before:
            stamps.append(round(t, 4))
            assert net.seen[-1][0][-1] == i
        if score:
            scores.append(score["t"])
            assert score["t"] == stamps[-action.NEXT - 1]
    assert len(scores) >= 30
    assert max(np.diff(scores)) < 0.17


def test_swing_thinning_never_bridges_a_pause_or_reversed_input():
    run, watch = Script(), action.Swing()
    shot = Shot("play", 1, court())
    assert any(play(run, 20, 0.05, watch=watch))
    assert watch.update(picture(21), 1.25, shot, [], None, run) is None
    assert run.seen[-1] == ([21, 21, 21], None)
    watch.update(picture(22), 1.28, shot, [], None, run)
    # Still later than the last *selected* frame, but before the last input.
    assert watch.update(picture(23), 1.27, shot, [], None, run) is None
    assert run.seen[-1] == ([23, 23, 23], None)


@pytest.mark.parametrize("fps", [5, 6, 8, 10])
def test_slower_video_keeps_the_ball_rule(fps):
    # An empty answer would make the browser wait for a score that never comes.
    assert set(play(Script({3: {0: 5.0}}), 60, 1 / fps)) == {None}


def test_cut_and_new_scene_forget_the_earlier_pictures():
    run = Script()
    watch = action.Swing()
    play(run, 12, watch=watch)
    assert watch.update(picture(), 0.81, Shot("cut", 2, None), [], None, run) is None
    count = len(run.seen)
    rows = play(run, 6, watch=watch, start=1.0, shot=Shot("play", 2, court()))
    assert rows[:4] == [None, {}, {}, {}] and rows[4]["t"] == 1.0
    first, second = run.seen[count : count + 2]
    assert first == ([0, 0, 0], None)
    assert second[0] == [0, 0, 1] and (second[1] == count + 1).all()


def test_a_replayed_or_repeated_time_starts_again():
    run, watch = Script(), action.Swing()
    play(run, 8, watch=watch)
    play(run, 1, watch=watch)
    assert run.seen[-1] == ([0, 0, 0], None)


def test_matches_share_weights_but_not_pictures():
    run = Script()
    a, b = action.Swing(), action.Swing()
    shot = Shot("play", 1, court())
    for i in range(4):
        a.update(picture(10 + i), i / 15, shot, [], None, run)
        b.update(picture(90 + i), i / 15, shot, [], None, run)
    assert run.seen[-2][0] == [11, 12, 13]
    assert run.seen[-1][0] == [91, 92, 93]


def test_only_a_view_from_behind_a_baseline_is_read():
    assert action.ends(court()) == ("left", "right")
    assert action.ends(court([*BEHIND[2:], *BEHIND[:2]])) == ("right", "left")
    assert action.ends(court(SIDELINE)) is None and action.ends(None) is None
    shot = Shot("play", 1, court(SIDELINE))
    assert set(play(Script({10: {0: 5.0}}), 30, shot=shot)) == {None}


def test_portrait_and_panorama_are_left_to_the_ball_rule():
    watch, run = action.Swing(), Script()
    for size in ((640, 360), (200, 900)):
        shot = Shot("play", 1, court())
        assert watch.update(picture(0, size), 0, shot, [], None, run) is None
    assert run.seen == []


def shipped():
    path = action.installed("tennis")
    assert path is not None and path.stat().st_size < 6_000_000
    return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])


def test_shipped_network_sees_no_swing_in_a_still_picture():
    net = shipped()
    assert {i.name: i.shape for i in net.get_inputs()} == {
        "frames": [1, 3, 144, 256],
        "past": [1, action.CODES, action.PAST + action.NEXT],
    }
    still = np.random.default_rng(3).integers(0, 255, (360, 640, 3), np.uint8)
    watch, shot = action.Swing(), Shot("play", 1, court())
    rows = [
        watch.update(still, i / 15, shot, [], None, lambda *x: action.infer(net, *x))
        for i in range(45)
    ]
    assert len([r for r in rows if r]) == 41
    assert max(max(r["left"], r["right"]) for r in rows if r) < 0.15


def test_scores_depend_on_the_recent_window_only():
    net = shipped()
    clip = np.random.default_rng(5).integers(0, 255, (40, 144, 256), np.uint8)

    def scores(start):
        codes, out = None, []
        for i in range(start, len(clip)):
            frames = clip[[max(start, i - 2), max(start, i - 1), i]]
            code, logits = action.infer(net, frames, codes)
            if codes is None:
                codes = np.repeat(code[:, None], action.PAST + action.NEXT, 1)
            codes = np.concatenate((codes[:, 1:], code[:, None]), 1)
            out.append(logits)
        return np.array(out)

    # A session opened later agrees once its own window has filled. A layer that
    # averages over everything seen so far would break this and the training match.
    np.testing.assert_allclose(scores(0)[-20:], scores(3)[-20:], atol=1e-3)


def test_session_packet_carries_swings_only_for_a_watched_tennis_match():
    class Nets:
        def __init__(self, watching):
            self.run = Script({10: {0: 3.0}})
            if watching:
                self.watcher = lambda sport: (action.WATCHES[sport](), self.run)

        def predict(self, key, image):
            return []

    def packets(watching, sport="tennis"):
        cfg = {"sport": sport, "anchors": BEHIND, "camera": "fixed", "mode": "fast"}
        session = Session(Settings.from_dict(cfg), Nets(watching))
        view = np.random.default_rng(1).integers(0, 255, (360, 640, 3), np.uint8)
        return [session.step(view, i / 15) for i in range(24)]

    rows = packets(True)
    assert rows[3]["swing"] is None
    assert rows[14]["swing"] == {
        "t": round(10 / 15, 4),
        "left": 0.953,
        "right": 0.0,
        "bounce": 0.0,
    }
    assert all("swing" not in f for f in packets(False) + packets(True, "basketball"))
