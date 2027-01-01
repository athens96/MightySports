"""Keep a visible scoring change through a brief loss of digit outlines."""
import cv2 as cv
import numpy as np
import pytest

from football import captions

PAIR = ((214, 168, 12), (254, 168, 12))


@pytest.fixture
def match(monkeypatch):
    screen = np.zeros((200, 500, 3), np.uint8)
    cv.rectangle(screen, (96, 151), (232, 183), (14, 16, 120), -1)
    cv.rectangle(screen, (233, 151), (387, 183), (140, 16, 55), -1)
    for x, s in [(142, "FCB"), (209, "0"), (248, "1"), (276, "WAKE")]:
        cv.putText(screen, s, (x, 173), cv.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1)
    changed = screen.copy()
    changed[161:176, 207:222] = (14, 16, 120)
    cv.putText(changed, "1", (209, 173), cv.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1)
    current = {"score": [0, 1], "text": "FCB WAKE 2nd 23:58", "reads": 0}

    def digits(engine, img, pair):
        assert pair == PAIR
        current["reads"] += 1
        return current["score"]

    monkeypatch.setattr(captions, "locate", lambda img: [PAIR])
    monkeypatch.setattr(captions, "read_digits", digits)
    monkeypatch.setattr(captions, "read_lines", lambda engine, img: ([current["text"]], 0.99))
    reader = captions.ScoreReader(engine=object())
    reader.watch_score(0)
    reader.step(screen, 0, None)
    reader.step(screen, 0.65, None)
    assert reader.last == [0, 1]
    reader.next["board"] = 3.95
    current.update(score=[1, 1], text="FCB WAKE 2nd 23:57")
    monkeypatch.setattr(captions, "locate", lambda img: [])
    return reader, screen, changed, current


def test_a_changed_digit_only_schedules_ocr_and_still_needs_two_confirmations(match):
    reader, screen, changed, current = match
    reader.step(screen, 0.8, None)
    assert current["reads"] == 2
    reader.step(changed, 0.95, None)
    reader.step(changed, 1.02, None)
    assert current["reads"] == 3 and reader.last == [0, 1]
    reader.step(changed, 1.3, None)
    assert reader.last == [1, 1]
    goal = reader.events[-1]
    assert (goal["type"], goal["side"], goal["t"], goal["known"]) == ("goal", "H", 0.95, 1.3)
    reader.step(changed, 1.7, None)
    assert current["reads"] == 4


@pytest.mark.parametrize("reason", ("other team", "clock", "period", "opposite", "both", "empty", "replay", "expired", "cut"))
def test_a_change_without_a_matching_score_strip_must_not_be_credited(match, reason):
    reader, _screen, changed, current = match
    t = 1.2
    if reason == "other team":
        current["text"] = "TOWN CITY 2nd 23:57"
    elif reason == "clock":
        current["text"] = "FCB WAKE 2nd 00:00"
    elif reason == "period":
        current["text"] = "FCB WAKE 1st 23:57"
    elif reason == "opposite":
        current["score"] = [0, 2]
    elif reason == "both":
        current["score"] = [1, 2]
    elif reason == "empty":
        current["score"] = None
    elif reason == "replay":
        reader.gap(1, hard=True)
    elif reason == "expired":
        t = 5
        reader.next["board"] = 8
    else:
        changed[151:172, 120:199] = 0
    for at in (t, t + 0.41):
        reader.step(changed, at, None)
    assert reader.last == [0, 1] and len(reader.events) == 1

def test_failed_recheck_keeps_normal_read_schedule(match):
    reader, _screen, changed, current = match
    reader.next["board"] = 1.4
    current["score"] = None
    reader.step(changed, 1.1, None)
    assert current["reads"] == 3 and reader.next["board"] == 1.4


def test_regular_reading_of_a_single_change_schedules_a_second_look(match, monkeypatch):
    reader, _screen, changed, _current = match
    reader.panel = None
    reader.next["board"] = 1.0
    reader.alert_until = -1
    monkeypatch.setattr(captions, "locate", lambda img: [PAIR])
    reader.step(changed, 1.1, None)
    assert reader.last == [0, 1] and 1.28 <= reader.next["board"] <= 1.5
    reader.step(changed, 1.5, None)
    assert reader.last == [1, 1]


@pytest.mark.parametrize("message", ["NO GOAL", "VAR 판독 중", "FCB 0-1 WAKE"])
def test_disputed_digit_retry_requires_two_new_reads(match, message):
    reader, _, changed, current = match
    current["text"] = f"FCB WAKE 2nd 23:57 {message}"
    for t in (0.95, 1.3):
        reader.step(changed, t, None)
    assert reader.last == [0, 1] and len(reader.events) == 1
    current["text"] = "FCB WAKE 2nd 23:56"
    reader.step(changed, 1.7, None)
    assert reader.last == [0, 1]
    reader.step(changed, 2.1, None)
    goal = reader.events[-1]
    assert (goal["type"], goal["score"], goal["t"], goal["known"]) == ("goal", [1, 1], 1.7, 2.1)
