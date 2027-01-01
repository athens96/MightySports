"""A wide end view can locate feet even when a ball has left the ground."""

import json
from pathlib import Path

import numpy as np
import pytest

from football.analysis import Pipeline, settings


def replay(monkeypatch):
    app = Pipeline(settings({"ocr": False}, 60), None)
    image = np.full((180, 320, 3), (45, 133, 66), np.uint8)
    monkeypatch.setattr(app.overhead, "locate", lambda *_: None)
    monkeypatch.setattr(app.repeat, "match", lambda *_: False)

    def observe(t, ball, owner=None, *, wide=True, cut=False, people=None):
        def on_field(t, img, frame):
            app.camera.end_view = None if wide is None else (np.eye(3), True, True, wide)
            frame.update(b=list(ball), owner=owner, p=people or [], map=True)

        monkeypatch.setattr(app, "on_field", on_field)
        monkeypatch.setattr(app.camera, "step", lambda *_: cut)
        return app.observe(t, image)

    return app, observe


@pytest.mark.parametrize("mirror", [True, False])
def test_wide_observations_keep_pixels_and_feet_after_departure(monkeypatch, mirror):
    app, observe = replay(monkeypatch)
    feet = [[49, "H", "player", 630, 420, 658, 461, 11.4, 33.5]]

    def measured(x, y, confidence, u, v):
        return [1279 - x if mirror else x, y, confidence, "expert", 105 - u if mirror else u, v]

    before = measured(638.6, 453.5, 0.435, 11.09, 33.34)
    first = measured(548.5, 444.1, 0.138, 6.73, 19.71)
    later = measured(464.9, 431.6, 0.501, 2.00, 13.89)
    assert observe(8.5, before, 49)["b"] == before
    assert observe(8.6667, [])["b"] == []
    for t, ball in [(8.8333, first), (9, []), (9.1667, []), (9.3333, later)]:
        frame = observe(t, ball, 49 if ball else None, people=feet)
        assert frame["map"] and frame["p"] == feet
        assert frame["b"] == ball[:4] and frame["owner"] is None
    assert app.game.last is None and not app.game.events


def ball(x, method="expert", score=0.8):
    return [120, 100, score, method, x, 34]


@pytest.mark.parametrize("gap", [[], ball(24, "flow"), ball(24, score=0.12)])
def test_recovery_requires_adjacent_direct_ground_evidence(monkeypatch, gap):
    _, observe = replay(monkeypatch)
    observe(0, ball(10))
    assert len(observe(0.15, ball(22), 1)["b"]) == 4
    assert observe(0.3, gap)["b"] == gap[:4]
    assert len(observe(0.45, ball(24), 2)["b"]) == 4
    recovered = observe(0.6, ball(25), 2)
    assert recovered["b"] == ball(25) and recovered["owner"] == 2


def test_cut_starts_a_new_ground_track(monkeypatch):
    _, observe = replay(monkeypatch)
    observe(0, ball(10))
    assert len(observe(0.16, ball(25))["b"]) == 4
    assert observe(0.33, ball(80), cut=True)["b"] == ball(80)


@pytest.mark.parametrize("wide", [False, None])
def test_existing_end_view_and_broadcast_are_unchanged(monkeypatch, wide):
    _, observe = replay(monkeypatch)
    observe(0, ball(10), wide=wide)
    assert observe(0.16, ball(25), wide=wide)["b"] == ball(25)


@pytest.mark.parametrize("name", ["white-pass", "red-pass", "single-dribbler"])
def test_real_ground_sequences_keep_measurements_and_control(monkeypatch, name):
    sample = json.loads(Path(__file__).with_name("belmont-passes.json").read_text())[name]
    app, observe = replay(monkeypatch)
    for row in sample["frames"]:
        f = observe(row["t"], row["b"], row["owner"], people=row["p"])
        assert f["b"] == row["b"] and f["owner"] == row["owner"]
    assert [event["type"] for event in app.game.events] == ([] if name == "single-dribbler" else ["pass"])


def test_plane_loss_does_not_confirm_landing(monkeypatch):
    app, observe = replay(monkeypatch)
    observe(0, ball(10))
    assert len(observe(0.15, ball(23))["b"]) == 4
    app.camera.end_view = None
    frame = {"t": 0.3, "b": ball(23)[:4], "owner": 3, "map": False, "state": "play"}
    assert app.hold_wide_ball(frame, False)
    assert frame["owner"] is None
    assert len(observe(0.45, ball(23))["b"]) == 4
    assert observe(0.6, ball(23.1))["b"] == ball(23.1)
