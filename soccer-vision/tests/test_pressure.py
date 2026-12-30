"""Reduce optional work only for a real backlog of captured screen pictures."""

from io import BytesIO

import numpy as np
import pytest
from PIL import Image

from football import analysis
from football.live import ScreenFeed
from football.net import Detection


def packet():
    out = BytesIO()
    Image.new("RGB", (320, 180), (46, 164, 67)).save(out, format="JPEG")
    return out.getvalue()


@pytest.mark.parametrize("fps", [4, 6, 10])
def test_pressure_uses_queued_pictures_not_holes_in_user_capture(fps):
    feed = ScreenFeed(320, 180, fps)
    pictures = iter(feed)
    jpg = packet()
    feed.push(0, jpg)
    next(pictures)
    assert feed.pressure() == 0
    feed.push(2 * fps, jpg)
    for _ in range(2 * fps-1):
        assert next(pictures)[1] is None
    assert next(pictures)[1] is not None
    assert feed.pressure() == 0
    for i in range(2 * fps+1, 4 * fps+1):
        feed.push(i, jpg)
    levels = []
    for _ in range(2 * fps):
        assert next(pictures)[1] is not None
        levels.append(feed.pressure())
    assert levels.count(2) >= fps
    assert levels[-1] == 0 and 1 in levels
    assert levels == sorted(levels, reverse=True)
    assert feed.lost == 2 * fps - 1
    feed.signal("stop")


def test_stopping_or_pausing_does_not_penalise_remaining_pictures():
    feed = ScreenFeed(320, 180, 6)
    for i in range(11):
        feed.push(i, packet())
    assert feed.pressure() == 2
    feed.signal("pause")
    assert feed.pressure() == 0
    feed.signal("resume")
    assert feed.pressure() == 2
    feed.signal("stop")
    assert feed.pressure() == 0


class Replay:
    fps = 6
    kind = "football"
    specialist = True
    detail = False
    interval = 1.4

    def __init__(self):
        self.inputs = []

    def people(self, img):
        self.inputs.append("people")
        return [Detection(np.array([x, 65, x+8, 83], dtype=float), "player", .92)
                for x in [60, 87, 155, 192, 246, 290]], []

    def ball_candidates(self, img):
        self.inputs.append("ball")
        return [(164, 85, .9, "net")]


class Review:
    def __init__(self):
        self.done = []
        self.reset_count = 0

    def reset(self):
        self.reset_count += 1

    def step(self, frame, img):
        self.done.append(frame["t"])


def pipeline(monkeypatch):
    p = analysis.Pipeline(analysis.settings({"ocr": False}, 20), Replay())
    p.pose = Review()
    p.zoom_count = []
    monkeypatch.setattr(analysis, "texture", lambda *_: (.6, False))
    monkeypatch.setattr(p.overhead, "locate", lambda *_: None)
    monkeypatch.setattr(p.repeat, "match", lambda *_: False)
    monkeypatch.setattr(p.camera, "register", lambda *_: None)
    monkeypatch.setattr(type(p.ball), "zoom", lambda *_: p.zoom_count.append(1) or [])
    return p


def test_limited_never_skips_primary_player_ball_or_timestamp(monkeypatch):
    p = pipeline(monkeypatch)
    image = np.full((180,320,3), [54,138,63], dtype=np.uint8)
    a = p.observe(0, image, pressure=2)
    assert a["state"] == "play" and a["t"] == 0 and len(a["p"]) == 6
    assert p.net.inputs == ["people", "ball"] and p.zoom_count == []
    assert set(a["limited"]) == {"pose", "zoom"}
    assert not p.pose.done and p.pose.reset_count == 1
    b = p.observe(.167, image)
    assert not b.get("limited")
    assert p.net.inputs == ["people", "ball"] * 2 and p.zoom_count == [1]
    assert p.pose.done == [.167] and b["scene"] == a["scene"]


def test_moderate_load_keeps_ball_checks_but_defers_body_search_away_from_ball(monkeypatch):
    p = pipeline(monkeypatch)
    image = np.zeros((180,320,3), np.uint8)
    def read(t, img, frame):
        frame["p"] = [[1, "H", "player", 81, 42, 97, 91]]
        if t:
            frame["b"] = [85, 93, .8, "net"]
    monkeypatch.setattr(p, "on_field", read)
    assert p.observe(0, image, pressure=1)["limited"] == ["pose"]
    assert not p.observe(.167, image, pressure=1).get("limited")
    assert p.pose.done == [.167]
