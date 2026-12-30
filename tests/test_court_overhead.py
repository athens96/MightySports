"""The top camera looks onto heads. Its pixels do not encode upright height."""

import numpy as np
import pytest

from courts.detector import Box, Networks
from courts.geometry import Settings
from courts.session import Session


def court():
    base = np.full((360, 640, 3), (158, 135, 5), np.uint8)
    base[33:35, :] = (226, 225, 225)
    base[:, 319:320] = (225, 225, 225)
    return base


def options(edge=0.25):
    # 20 px per metre, court x from 40 to 600 and y from 30 to 330.
    return Settings.from_dict(
        {
            "sport": "basketball",
            "camera": "fixed",
            "view": "full",
            "mode": "detail",
            "anchors": [
                [x / 640, y / 360]
                for x, y in [(40, 30), (600, 30), (600 - edge, 330), (40 + edge, 330)]
            ],
        }
    )


def obj(x, y, size, score=0.91, kind="person"):
    return Box(
        kind,
        (x - size / 2, y - size / 2, x + size / 2, y + size / 2),
        score,
        "overhead",
    )


class Top:
    def __init__(self):
        self.found = []
        self.normal = False
        self.used = False

    def overhead(self, frame, mode):
        self.used = True
        return self.found

    def predict(self, key, image):
        self.normal = True
        return []


def test_aerial_takes_center_removes_an_off_court_bench_and_keeps_box_for_video():
    net = Top()
    net.found = [
        obj(200, 120, 16),
        obj(326, 324, 19),
        obj(330, 346, 26),
        obj(197, 124, 6, 0.81, "ball"),
    ]
    sample = Session(options(0), net).step(court(), 0.0)
    assert net.used and not net.normal
    assert len(sample["players"]) == 2
    first = min(sample["players"], key=lambda p: p["x"])
    assert [first["x"], first["y"]] == pytest.approx([8.0, 4.5], abs=0.001)
    assert first["v"] == pytest.approx(128 / 360, abs=0.0001)
    assert sample["ball"]["source"] == "overhead"
    assert sample["contact"]["id"] == first["id"]


def test_oblique_view_and_unavailable_specialist_use_standard_model():
    for settings, missing in [(options(110), False), (options(), True)]:
        net = Top()
        if missing:
            net.found = None
        result = Session(settings, net).step(court(), 0.0)
        assert net.normal
        assert net.used == missing
        assert not result["players"]


def test_aerial_does_not_chase_low_confidence_jersey_spots_or_a_ball_in_the_stands():
    net = Top()
    group = Session(options(), net)

    def frame(t, *balls):
        net.found = [obj(280, 210, 16)] + [
            obj(x, y, 5, score, "ball") for x, y, score in balls
        ]
        return group.step(court(), t)["ball"]

    assert not frame(0, (353, 184, 0.4), (27, 14, 0.93))
    assert frame(0.1, (260, 180, 0.78))
    assert frame(0.2, (268, 181, 0.4), (501, 300, 0.68))["u"] == pytest.approx(
        268 / 640, abs=0.0001
    )
    assert not frame(0.3)
    assert not frame(0.63, (268, 181, 0.42))


def test_packaged_overhead_model_skips_a_plain_background():
    assert Networks().overhead(court(), "detail") == []


def test_overhead_jersey_survives_a_head_and_court_colour_at_the_top_of_a_box():
    from courts.geometry import Geometry, Shot
    from courts.tracking import People

    cfg = Settings.from_dict(
        {
            "sport": "basketball",
            "camera": "fixed",
            "view": "full",
            "anchors": options(0).anchors,
            "colors": ["#e7e7e7", "#eabf3b"],
        }
    )
    img = court()
    shot = Shot("play", 1, Geometry(cfg, 640, 360))
    boxes = []
    for u, col in ((160, (231, 231, 231)), (306, (59, 191, 234))):
        boxes.append(obj(u, 203, 24))
        img[191:201, u - 5 : u + 5] = 24
        img[201:211, u - 7 : u + 7] = col
    seen = People(cfg).update(img, 0, shot, boxes)
    assert [p.side for p in sorted(seen, key=lambda p: p.xy)] == ["A", "B"]


def test_top_contact_prefers_nearest_body_not_bottom_of_image():
    # Rotate two players and a ball 180 degrees. The same body must win
    # the proximity test irrespective of camera roll.
    net = Top()
    for sign in (-1, 1):
        net.found = [
            obj(310, 182, 21),
            obj(310, 182 + sign * 22, 21),
            obj(310, 182 + sign * 5, 5, kind="ball"),
        ]
        sample = Session(options(0), net).step(court(), 0.0)
        closest = min(sample["players"], key=lambda p: abs(p["y"] - 7.6))
        assert sample["contact"] and sample["contact"]["id"] == closest["id"]


def test_overhead_uses_both_sides_of_body_and_abstains_between_opponents():
    net = Top()

    def candidate(y):
        net.found = [obj(312, 182, 18), obj(312, 212, 18), obj(312, y, 5, kind="ball")]
        return Session(options(0), net).step(court(), 0.0)

    assert candidate(197)["contact"] is None
    for y in (169, 195):
        f = candidate(y)
        assert f["contact"]["id"] == min(f["players"], key=lambda p: p["y"])["id"]
        assert f["contact"]["evidence"] == "proximity"
    assert candidate(147)["contact"] is None


def test_bright_overhead_players_keep_slot_against_an_official_in_darker_neutral_clothing():
    from courts.geometry import Geometry, Shot
    from courts.tracking import People

    cfg = Settings.from_dict(
        {
            "sport": "basketball",
            "camera": "fixed",
            "view": "full",
            "anchors": options(0).anchors,
            "colors": ["#aec2dc", "#caba42"],
        }
    )
    img = court()
    shot = Shot("play", 1, Geometry(cfg, 640, 360))
    boxes = []
    for u, col in [(98, (116, 102, 95)), (295, (218, 190, 153)), (468, (53, 203, 214))]:
        img[182:204, u - 10 : u + 10] = col
        img[182:204, u - 10 : u - 7] = 18
        boxes.append(obj(u, 193, 20))
    rows = People(cfg).update(img, 0, shot, boxes)
    assert len(rows) == 2
    assert {row.side for row in rows} == {"A", "B"}


def test_short_gap_by_rim_does_not_reset_tracking_to_a_shirt_at_other_end():
    net = Top()
    session = Session(options(0), net)

    def view(t, *balls):
        net.found = [obj(x, y, 5, q, kind="ball") for x, y, q in balls]
        return session.step(court(), t)["ball"]

    assert view(0, (574, 175, 0.85))
    assert not view(0.2)
    assert not view(0.37, (128, 149, 0.74))
    assert view(0.42, (606, 180, 0.78), (130, 150, 0.68))["u"] == pytest.approx(
        606 / 640, abs=0.0001
    )
    assert view(0.49, (599, 182, 0.73))["u"] == pytest.approx(599 / 640, abs=0.0001)
    assert view(2.7, (146, 129, 0.86))["u"] == pytest.approx(146 / 640, abs=0.0001)
