"""Help distinguish box recall, team consistency, identity splits and ball precision."""

import pytest

from tools.court_audit import audit


def datum(t, who="P1", side="A", ball=True):
    return {
        "t": t,
        "scene": 1,
        "status": "play",
        "players": [
            {"id": who, "side": side, "u": 0.125, "v": 0.3, "w": 0.05, "h": 0.2},
            {"id": "P2", "side": "B", "u": 0.425, "v": 0.3, "w": 0.05, "h": 0.2},
        ],
        "ball": {"u": 0.32, "v": 0.24, "source": "yolox"} if ball else None,
    }


def test_reports_separate_detection_identity_and_club_assignment_and_unknown_coverage():
    truth = {
        k: [[100, 50, 50, 100], [400, 50, 50, 100], [310, 110, 20, 20]]
        for k in range(3)
    }
    samples = [datum(0), datum(0.04, "P3", "?", False), datum(0.08, "P3", "B")]
    samples[2]["ball"]["u"] = 0.8
    report = audit(samples, truth, 1000, 500, 25, 2)
    assert report["player"]["recall"] == 1.0
    assert report["player"]["precision"] == 1.0
    assert report["ball"]["precision"] == 0.5
    assert report["ball"]["recall"] == pytest.approx(1 / 3, abs=0.0001)
    assert report["identity"]["changes"] == 1
    assert report["identity"]["idf1"] == pytest.approx(5 / 6, abs=0.0001)
    assert report["team"]["unknown"] == 1 and report["team"]["correct"] == 4


def test_empty_frames_count_as_missed_even_across_cuts():
    f = datum(0)
    f["players"] = []
    f["status"] = "cut"
    f["ball"] = None
    result = audit(
        [f], {0: [[12, 3, 4, 5], [1, 2, 3, 4], [10, 2, 2, 2]]}, 100, 100, 25, 2
    )
    assert result["player"]["truth"] == 2 and result["player"]["recall"] == 0
    assert result["player"]["precision"] is None
    assert result["ball"]["truth"] == 1 and result["ball"]["recall"] == 0
    assert result["identity"]["idf1"] == 0


def test_csv_conversion_uses_first_source_frame_and_declared_column_order(tmp_path):
    from tools.court_audit import load_labels

    f = tmp_path / "box.csv"
    f.write_text(
        "TeamID,0,0,0,0,BALL,BALL,BALL,BALL\nPlayerID\nAttributes,bb_height,bb_left,bb_top,bb_width\nframe\n1,10,20,30,40,2,6,3,4\n",
        encoding="utf-8-sig",
    )
    assert load_labels(f)[0].tolist() == [[20, 30, 40, 10], [6, 3, 4, 2]]


def test_tennis_audit_matches_only_annotated_frames_and_reports_invisible_balls_separately():
    from tools.racket_audit import compare

    d = {
        "sport": "tennis",
        "fps": 25,
        "frames": [
            {"t": 0, "ball": {"u": 0.25, "v": 0.5}},
            {"t": 0.04, "ball": {"u": 0.35, "v": 0.7}},
            {"t": 0.08, "ball": {"u": 0.55, "v": 0.4}},
            {"t": 0.12, "ball": None},
        ],
    }
    m = {0: (1, 481, 541), 2: (0, 0, 0), 3: (1, 500, 200), 4: (1, 600, 220)}
    score = compare(d, m)
    assert score["covered"] == 3 and score["annotated"] == 4
    assert score["precision"] == 0.5 and score["recall"] == 0.5
    assert score["hiddenCalls"] == 1 and score["hidden"] == 1
    assert score["usableRecall"] == pytest.approx(1 / 3, abs=0.0001)
    assert score["medianHitPx"] == pytest.approx(2**0.5, abs=0.01)
