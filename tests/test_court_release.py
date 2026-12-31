"""The basketball reader follows the ball and only reads the measured view."""

from types import SimpleNamespace

import numpy as np
import pytest

from courts import action
from courts.detector import Box
from courts.geometry import Settings, Shot
from courts.session import Session

W, H = 1920, 1080


def crowd(tall=0.085, count=10):
    size = tall * H
    boxes = [
        SimpleNamespace(height=size, center=(400 + 100 * i, 560)) for i in range(count)
    ]
    return [SimpleNamespace(box=b) for b in boxes]


def ball(x, y=500):
    return SimpleNamespace(center=(x, y))


class Net:
    def __init__(self, scores=None):
        self.scores, self.seen = scores or {}, []

    def __call__(self, frames, codes):
        self.seen.append(frames)
        q = self.scores.get(len(self.seen) - 1 - action.NEXT, -8.0)
        return np.full(action.CODES, len(self.seen), np.float32), np.array([q])


def ramp():
    """Every column has its own shade, so a crop tells where it was cut."""
    return np.tile(np.linspace(0, 255, W).astype(np.uint8), (H, 1))


def play(net, balls, step=0.1, *, people=None, image=None, watch=None):
    watch = watch or action.Release()
    image = ramp() if image is None else image
    shot = Shot("play", 1, None)
    people = crowd() if people is None else people
    return [
        watch.update(image, i * step, shot, people, b, net) for i, b in enumerate(balls)
    ]


def column(picture):
    return float(picture.mean()) / 255 * W


def test_the_picture_follows_the_ball_with_a_short_delay():
    net = Net()
    play(net, [ball(600)] * 5 + [ball(1300)] * 12)
    centres = [column(frames[-1]) for frames in net.seen]
    assert centres[4] == pytest.approx(600, abs=6)
    # The hand that let go of the ball stays in view for the next pictures.
    assert 600 < centres[5] < 950 < centres[7] < 1300
    assert centres[-1] == pytest.approx(1300, abs=12)
    assert net.seen[0].shape == (3, 144, 256)


def test_a_hidden_ball_keeps_the_last_place_and_the_edge_is_never_crossed():
    net = Net()
    play(net, [ball(600)] * 5 + [None] * 5 + [ball(5)] * 30)
    centres = [column(frames[-1]) for frames in net.seen]
    assert centres[9] == pytest.approx(centres[4], abs=1)
    assert centres[-1] == pytest.approx(W / 8, abs=6)


def test_before_the_ball_is_found_the_players_are_shown():
    net = Net()
    play(net, [None] * 3)
    assert column(net.seen[-1][-1]) == pytest.approx(850, abs=6)


def test_a_release_belongs_to_an_earlier_moment():
    rows = play(Net({12: 2.0}), [ball(700)] * 30)
    assert rows[:4] == [None, {}, {}, {}]
    assert rows[16] == {"t": 1.2, "q": 0.881}
    assert max(r["q"] for i, r in enumerate(rows[4:]) if i != 12) < 0.01


@pytest.mark.parametrize("automatic", [False, True])
def test_screen_only_keeps_players_without_invalid_release_packets(automatic):
    class Nets:
        def predict(self, key, image):
            if key == "basketball":
                return [Box("person", (280, 130, 295, 160), 0.95, "basketball")]
            return []

        def watcher(self, sport):
            return action.Release(), Net()

    cfg = Settings.from_dict({"sport": "basketball", "autoCourt": automatic})
    session = Session(cfg, Nets())
    view = np.random.default_rng(1).integers(0, 256, (360, 640, 3), np.uint8)
    frames = [session.step(view, i / 10) for i in range(9)]
    assert all(f["status"] == "unmapped" and f["players"] for f in frames)
    assert all("release" not in f for f in frames)


def test_release_restarts_after_losing_the_court_even_with_the_same_scene():
    watch, net = action.Release(), Net()
    view = ramp()

    def step(i, status):
        return watch.update(
            view, i / 10, Shot(status, 1, None), crowd(), ball(700), net
        )

    assert [step(i, "play") for i in range(5)][-1]["t"] == 0
    assert step(5, "unmapped") is None
    restored = [step(i, "play") for i in range(6, 11)]
    assert restored[:4] == [None, {}, {}, {}]
    assert restored[4]["t"] == 0.6


@pytest.mark.parametrize("tall", [0.03, 0.2, 0.4])
def test_a_closer_or_wider_view_keeps_the_contact_rule(tall):
    net = Net()
    assert set(play(net, [ball(700)] * 20, people=crowd(tall))) == {None}
    assert net.seen == []


def test_one_odd_player_size_does_not_stop_the_reading():
    watch, net = action.Release(), Net()
    play(net, [ball(700)] * 10, watch=watch)
    shot = Shot("play", 1, None)
    odd = watch.update(ramp(), 1.0, shot, crowd(0.13, 1), ball(700), net)
    assert odd and odd["t"] == 0.6


@pytest.mark.parametrize("fps,reads", [(4, False), (5, False), (8, True), (25, True)])
def test_only_the_trained_speeds_are_read(fps, reads):
    net = Net()
    rows = play(net, [ball(700)] * (3 * fps), 1 / fps)
    assert any(rows) == reads
    if reads:
        assert None not in rows[1:] and 7.9 <= len(net.seen) / 3 <= 14
    else:
        assert set(rows) == {None}
