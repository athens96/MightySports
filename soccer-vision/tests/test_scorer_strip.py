"""Separate trustworthy scorer strips from field texture. No OCR download."""

import numpy as np
import pytest

from football import captions


def graphic():
    img = np.zeros((400, 640, 3), dtype=np.uint8)
    img[286:365] = [188, 48, 28]

    def word(x, top, n):
        for dx in range(0, n * 7, 7):
            img[top : top + 30, x + dx : x + dx + 4] = 255

    word(155, 290, 10)
    word(235, 290, 1)
    img[303:308, 252:261] = 255
    word(275, 290, 1)
    word(295, 290, 12)
    word(155, 330, 9)
    word(235, 330, 10)
    word(330, 330, 4)
    return img, (0, 286, 640, 365)


class Engine:
    def __init__(self, *, digit="0", confidence=0.96, name="MIRA"):
        self.words = ["CITY", "1", digit, "TOWN", name, "LEE", "28'"]
        self.confidence = confidence
        self.calls = []
        self.general = 0

    def __call__(self, tile, *, use_det=True, use_cls):
        if use_det:
            self.general += 1
            return [], 0
        self.calls.append(tile.shape)
        return [(self.words[(len(self.calls) - 1) % len(self.words)], self.confidence)], 0


def reader(engine):
    read = captions.ScoreReader(engine=engine)
    read.next["board"] = 10
    return read


@pytest.mark.parametrize("pressure", [0, 1, 2])
def test_read_score_and_scorer_in_separate_crops_while_retaining_two_votes(pressure):
    img, band = graphic()
    before = img.copy()
    engine = Engine()
    read = reader(engine)
    read.step(img, 1, band, pressure=pressure)
    assert len(engine.calls) == 7 and not read.events
    read.step(img, 1.4, band, pressure=pressure)
    assert len(engine.calls) == 7 and not engine.general
    read.step(img, 1.7, band, pressure=pressure)
    assert len(engine.calls) == 14 and not engine.general
    assert read.teams == ["CITY", "TOWN"]
    (event,) = read.events
    assert event["type"] == "goal" and event["score"] == [1, 0]
    assert event["player"] == "MIRA LEE" and event["minute"] == "28'"
    assert event["known"] == 1.7 and event["t"] == 1
    assert np.array_equal(img, before)


@pytest.mark.parametrize("options", [{"digit": "O"}, {"digit": ""}, {"confidence": 0.53}, {"name": "GOAL"}])
def test_an_ambiguous_tile_cannot_fabricate_a_goal(options):
    img, band = graphic()
    for pressure in (0, 2):
        engine = Engine(**options)
        read = reader(engine)
        for t in (1.0, 1.7):
            read.step(img, t, band, pressure=pressure)
        assert not read.events and engine.general == 2


def test_fast_fallback_reads_the_whole_region_without_disabling_the_board():
    img, band = graphic()
    img[303:308, 252:261] = img[310, 250]  # missing separator
    wide = Engine()
    read = reader(wide)
    bounded = read.board_ocr = Engine()
    read.step(img, 1, band, pressure=2)
    assert wide.general == 0 and bounded.general == 1
    assert not wide.calls and not bounded.calls
    read.step(img, 1.7, band)
    assert wide.general == 1 and bounded.general == 1
    assert not read.events

    read.next["board"] = 2
    read.step(img, 2.0, None, pressure=2)
    assert bounded.general == 2
    assert not read.events


def test_skip_invalidates_first_scorer_observation():
    img, band = graphic()
    read = reader(Engine())
    read.step(img, 1, band)
    read.gap(1.1, hard=True)
    read.step(img, 2, band)
    assert not read.events
