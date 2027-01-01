"""MS-87. Only repeated, undisputed OCR should reach the score feed."""

import json
from pathlib import Path

import numpy as np
import pytest

from football import captions
from football.media import decode, probe

VIDEO = Path(__file__).resolve().parents[1] / "web" / "demo.mp4"


def feed(reader, t, lines, kind="board"):
    item = captions.parse(lines, kind)
    if item:
        reader.observe(item, t)


@pytest.mark.parametrize(
    "label",
    [
        "골 취소",
        "골이 무효입니다",
        "득점 불인정",
        "노 골",
        "페널티킥 실축",
        "PK 실패",
        "오프 사이드",
        "골키퍼 선방",
        "슛 차단",
        "수비 차단",
        "골 인정 불가",
        "취소된 골",
        "슈팅이 빗나갑니다",
        "VAR 판독 중",
        "골 인정 안 됨",
        "페널티 킥 실패",
        "골대 맞고 나감",
        "VAR 결정 대기",
        "확인 중",
        "VAR in progress",
        "penalty saved",
        "Goal not awarded",
        "shot goes wide",
        "Goal cancelled",
        "goal under review",
        "비디오 판독",
        "골 여부 확인 중",
        "v.a.r. – Check",
        "VAR REVIEW",
        "under review",
        "NO GOAL",
        "Goal: disallowed!",
        "Goal ruled out",
        "off-side",
        "Penalty Missed",
        "SAVED BY KEEPER",
        "shot blocked",
        "OFF TARGET",
        "goal not given",
        "goal overturned",
    ],
)
def test_repeated_verdict_never_names_a_player_or_changes_score(label):
    reader = captions.ScoreReader()
    for t in (0, 0.6):
        feed(reader, t, ["ABC 0-0 DEF 27:40"])
    before = json.dumps([reader.events, reader.captures])
    for t in (4, 4.5, 5):
        feed(reader, t, ["ABC 1-0 DEF", label + " 33'"], "banner")
        feed(reader, t, ["ABC 1-0 DEF", "#7 ANA LEE 33'", *label.split()], "banner")
        feed(reader, t, ["ABC 1-0 DEF", "27:45", *label.split()])
    assert reader.last == [0, 0]
    assert json.dumps([reader.events, reader.captures]) == before


def test_confirmed_goal_late_review_correction_and_own_goal():
    reader = captions.ScoreReader()
    for t in (0, 1):
        feed(reader, t, ["ABC 0-0 DEF 27:40"])
    for t in (2, 3):
        feed(reader, t, ["ABC 1-0 DEF 27:45", "GOAL CONFIRMED"])
    before = json.dumps([reader.events, reader.captures])
    for t in (4, 5):
        feed(reader, t, ["ABC 1-0 DEF", "K LEE 28'", "골 취소"], "banner")
        feed(reader, t, ["ABC 0-0 DEF 28:01", "NO GOAL"])
    assert json.dumps([reader.events, reader.captures]) == before
    for t in (6, 7):
        feed(reader, t, ["ABC 0-0 DEF 28:04"])
    assert reader.last == [1, 0] and reader.events[-1]["type"] == "check"
    for t in (8, 9):
        feed(reader, t, ["ABC 1-1 DEF", "K LEE (OG) 35'"], "banner")
    assert [(e["side"], e["player"]) for e in reader.events if e["type"] == "goal"] == [("H", ""), ("A", "")]


@pytest.mark.parametrize("name", ["VARANE", "ÁLVARO", "M. VARGAS", "CHLOE KELLY"])
def test_confirmed_names_survive(name):
    item = captions.parse(["ABC 1-0 DEF", "GOAL CONFIRMED", f"#9 {name} 33'"], "banner")
    assert (item["name"], item["no"]) == (name, "9")


def test_contradictory_scores_and_absent_score():
    assert not captions.parse(["0-0", "ANA LEE 33'"], "banner")
    assert not captions.parse(["ABC 1-0 DEF 27:45", "ABC 0-0 DEF"], "board", True)
    assert not captions.parse(["ABC 1-0 DEF 27:45", "ABC 0:0 DEF"], "board")
    assert not captions.parse(["GOAL CONFIRMED", "27:45"], "board")
    assert not captions.parse(["1-0", "VAR CHECK"], "board", True)


@pytest.mark.parametrize("panel", [False, True])
@pytest.mark.parametrize("dispute", ["banner", "board", "mismatch"])
def test_small_frame_dispute_requires_fresh_votes(monkeypatch, panel, dispute):
    frame = np.zeros((180, 320, 3), np.uint8)
    band = (0, 125, 320, 165)
    reader = captions.ScoreReader(engine=object())
    reader.watch_score(0)
    pair = ((30, 12, 10), (60, 12, 10))
    monkeypatch.setattr(captions, "locate", lambda img: [pair] if panel else [])
    monkeypatch.setattr(captions, "read_digits", lambda *args: [1, 0])
    monkeypatch.setattr(captions, "clock_band", lambda img, pair: img[:30])
    banner = ["ABC 1-0 DEF", "ANA LEE 33'"]
    board = ["ABC 1-0 DEF 32:12"]
    monkeypatch.setattr(captions, "read_scorer", lambda *args: (banner, 0.98))
    monkeypatch.setattr(captions, "read_lines", lambda *args: (board, 0.98))
    reader.step(frame, 0, band)
    if dispute == "banner":
        banner.append("VAR CHECK")
    elif dispute == "board":
        board.extend(["NO", "GOAL"])
    else:
        banner[0] = "ABC 0-1 DEF"
    for t in (0.7, 1.4):
        reader.step(frame, t, band)
    banner[:] = ["ABC 1-0 DEF", "ANA LEE 33'"]
    board[:] = ["ABC 1-0 DEF 32:14"]
    reader.step(frame, 2.1, band)
    assert not reader.events and not reader.captures
    reader.gap(2.2, hard=True)
    reader.step(frame, 2.8, band)
    assert not reader.events
    reader.step(frame, 3.5, band)
    (event,) = reader.events
    assert (event["type"], event["player"], event["t"], event["known"]) == ("goal", "ANA LEE", 2.8, 3.5)


@pytest.mark.skipif(not VIDEO.is_file(), reason="로컬 득점 자막 영상 필요")
def test_real_scorer_banner_after_seek():
    reader = captions.ScoreReader()
    reader.next["board"] = 15
    for t, frame in decode(VIDEO, probe(VIDEO), 4, 12.5, 13.6):
        reader.step(frame, t, captions.banner_box(frame), pressure=1)
    (event,) = reader.events
    assert (event["type"], event["score"], event["player"]) == ("goal", [1, 0], "CHLOE KELLY")
    assert (event["t"], event["known"]) == (12.5, 13.25)


@pytest.mark.parametrize(
    "label, expected",
    [
        ("페널티킥 실축", "miss"),
        ("페널티킥 선방", "save"),
        ("골 무효", "disallowed"),
        ("PENALTY MISSED", "miss"),
        ("Penalty Saved", "save"),
        ("GOAL DISALLOWED", "disallowed"),
        ("SAVED", "hold"),
        ("선방", "hold"),
        ("NO GOAL", "hold"),
        ("PENALTY MISSED?", "hold"),
        ("GOAL DISALLOWED 33'", "hold"),
        ("HIGHLIGHTS PENALTY SAVED", "hold"),
        ("정정 페널티킥 실축", "hold"),
        ("골 무효 취소", "hold"),
        ("PENALTY SAVED GOAL DISALLOWED", "hold"),
    ],
)
def test_shot_caption_only_records_complete_high_confidence_graphics(monkeypatch, label, expected):
    image = np.zeros((180, 320, 3), np.uint8)
    reader = captions.ScoreReader(engine=object())
    monkeypatch.setattr(captions, "locate", lambda img: [])
    confidence = 0.99
    monkeypatch.setattr(captions, "read_lines", lambda *args: (label.split(), confidence))
    reader.watch_score(9)
    for t in (9.1667, 9.8333):
        reader.step(image, t, None)
        assert reader.shot_caption == expected
        reader.step(image, t + 0.1, None)
        assert reader.shot_caption is None
    confidence = 0.78
    reader.step(image, 10.5, None)
    assert reader.shot_caption == "hold"
    assert not reader.events and not reader.captures


@pytest.mark.parametrize("other", ["ABC 1-0 DEF 27:45", "VAR", "판독 중", "PENALTY MISSED", "GOAL CONFIRMED"])
def test_banner_cannot_override_board_conflict(monkeypatch, other):
    image = np.zeros((180, 320, 3), np.uint8)
    reader = captions.ScoreReader(engine=object())
    monkeypatch.setattr(captions, "locate", lambda img: [])
    monkeypatch.setattr(captions, "read_scorer", lambda *args: None)
    monkeypatch.setattr(
        captions, "read_lines", lambda engine, crop: (["PENALTY SAVED" if crop.shape[1] == 256 else other], 0.99)
    )
    reader.watch_score(9)
    for t in (9.1667, 9.8333):
        reader.step(image, t, (0, 125, 320, 165), pressure=1)
        assert reader.shot_caption == "hold"
    assert not reader.events and not reader.captures


def test_weak_qualifier_cannot_be_dropped_to_make_a_positive_verdict():
    box = [[0, 0], [40, 0], [40, 10], [0, 10]]
    words = [(box, "PENALTY SAVED", 0.99), (box, "REPLAY", 0.52)]
    lines, conf = captions.read_lines(lambda *args, **kwargs: (words, None), None)
    reader = captions.ScoreReader()
    reader.read_caption(lines, conf, "board", 1)
    assert reader.shot_caption == "hold"
