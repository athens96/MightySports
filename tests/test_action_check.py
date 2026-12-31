"""A held transfer is reviewable, but has no measured release time."""

import json
from dataclasses import asdict
from types import SimpleNamespace

import cv2 as cv
import numpy as np
import pytest

from courts.geometry import Settings
from tools.court_training import action_check as check


def basketball_record(hidden):
    players = [
        {"id": n, "side": n[0], "x": x, "y": y, "q": 0.93, "teamQ": 0.88}
        for n, x, y in [("A1", 16, 4), ("A2", 21, 12)]
    ]
    frames = []
    for i in range(16):
        who = "A1" if i <= 3 else "A2" if i >= 13 else None
        b = {
            "u": 0.14 + 0.015 * i,
            "v": 0.5,
            "w": 0.01,
            "h": 0.018,
            "q": 0.57,
            "source": "appearance",
            "x": None,
            "y": None,
        }
        frames.append(
            {
                "t": i / 10,
                "status": "play",
                "scene": 1,
                "players": players,
                "contact": {"id": who, "q": 0.91, "evidence": "wrist", "margin": 0.4}
                if who
                else None,
                "ball": None if hidden and 4 <= i <= 9 else b,
            }
        )
    return {
        "format": "sports-vision.court",
        "version": 1,
        "sport": "basketball",
        "source": "file",
        "config": asdict(
            Settings.from_dict({"sport": "basketball", "camera": "fixed", "attack": 1})
        ),
        "teams": ["A", "B"],
        "edits": [],
        "notes": [],
        "frames": frames,
        "duration": 1.6,
    }


def test_action_times_only_include_displayed_releases_with_a_known_time():
    hidden = basketball_record(True)
    kept = basketball_record(True)
    kept["edits"] = [
        {"type": "verdict", "key": "gap/0.3000/A1/A2/1.4000", "value": "keep"}
    ]
    visible = basketball_record(False)
    rejected = basketball_record(False)
    rejected["edits"] = [
        {"type": "verdict", "key": "pass/0.3000/A1/A2/1.4000", "value": "reject"}
    ]
    assert check.events([hidden, visible, rejected, kept]) == [[], [0.3], [], []]


def test_the_scorer_validates_the_same_frame_fields_as_the_app():
    record = basketball_record(False)
    record["frames"][1]["release"] = {"t": 0.5, "q": 0.9}
    with pytest.raises(ValueError, match="관측"):
        check.events([record])


def test_separate_scenes_are_not_merged_because_of_close_times():
    record = basketball_record(False)
    record["sport"] = "tennis"
    record["config"] = asdict(Settings.from_dict({"sport": "tennis"}))
    record["frames"] = record["frames"][:2]
    record["frames"][1]["scene"] = 2
    record["edits"] = [
        {"type": "stroke", "t": t, "id": "A1", "serve": True} for t in (0, 0.1)
    ]
    assert check.events([record]) == [[0, 0.1]]


def comparison(tmp_path, monkeypatch):
    source = tmp_path / "input"
    image = np.zeros((120, 200, 3), np.uint8)
    for clip in ("Clip1", "Clip2"):
        folder = source / "game1" / clip
        folder.mkdir(parents=True)
        rows = ["file name,status", "0000.jpg,0", "0001.jpg,1", "0002.jpg,0"]
        (folder / "Label.csv").write_text("\n".join(rows))
        for n in range(3):
            assert cv.imwrite(str(folder / f"{n:04}.jpg"), image)
    model = tmp_path / "swing.onnx"
    model.write_bytes(b"test candidate")
    monkeypatch.setattr(check, "network", lambda *args: None)
    return SimpleNamespace(
        source=source,
        output=tmp_path / "out",
        fps=25,
        corners=None,
        sport="tennis",
        split="test",
        model=[f"own={model}"],
        part="0/1",
        levels=[],
    )


def test_missing_labels_legacy_cache_and_empty_inputs_are_rejected(
    tmp_path, monkeypatch
):
    args = comparison(tmp_path, monkeypatch)
    args.output.mkdir()
    old = args.output / "01-01.json"
    old.write_text("{}")
    with pytest.raises(ValueError, match="새 출력 폴더"):
        check.replay(args)
    assert old.read_text() == "{}"
    (args.source / "game1" / "Clip2" / "Label.csv").unlink()
    with pytest.raises(ValueError, match="정답 파일"):
        check.replay(args)
    args.source = tmp_path / "empty"
    with pytest.raises(ValueError, match="자료"):
        check.score(args)


def test_partial_replay_is_reusable_but_only_a_complete_set_can_be_scored(
    tmp_path, monkeypatch
):
    args = comparison(tmp_path, monkeypatch)
    args.part = "0/2"
    check.replay(args)
    with pytest.raises(ValueError, match="01-02"):
        check.score(args)
    assert not (args.output / "score.txt").exists()
    args.part = "1/2"
    check.replay(args)
    args.part = "0/1"
    monkeypatch.setattr(check.Session, "step", lambda *args: pytest.fail("recomputed"))
    check.replay(args)
    check.score(args)
    table = json.loads((args.output / "score.txt").read_text())
    assert set(table) == {"current", "own"}
    for row in table.values():
        assert row["actions"] == 2 and row["shown"] == row["matched"] == 0


@pytest.mark.parametrize(
    "change", ["fps", "corners", "model", "candidate", "image", "labels"]
)
def test_replay_does_not_silently_reuse_other_inputs(change, tmp_path, monkeypatch):
    args = comparison(tmp_path, monkeypatch)
    check.replay(args)
    folder = args.source / "game1" / "Clip1"
    if change == "fps":
        args.fps = 15
    elif change == "corners":
        args.corners = tmp_path / "corners.json"
        points = [[0.1, 0.8], [0.3, 0.2], [0.7, 0.2], [0.9, 0.8]]
        args.corners.write_text(json.dumps({"01-01": points, "01-02": points}))
    elif change == "model":
        (tmp_path / "swing.onnx").write_bytes(b"other contents")
    elif change == "candidate":
        args.model = []
    elif change == "image":
        assert cv.imwrite(
            str(folder / "0001.jpg"), np.full((120, 200, 3), 70, np.uint8)
        )
    else:
        f = folder / "Label.csv"
        f.write_text(f.read_text().replace("jpg,1", "jpg,0"))
    with pytest.raises(ValueError):
        check.replay(args)
    if change in ("image", "labels"):
        with pytest.raises(ValueError):
            check.score(args)


@pytest.mark.parametrize(
    "change", ["empty", "candidate", "score_length", "fps", "swap", "truncated"]
)
def test_no_table_for_inconsistent_or_partial_cached_records(
    change, tmp_path, monkeypatch
):
    args = comparison(tmp_path, monkeypatch)
    check.replay(args)
    file = args.output / "01-02.json"
    row = json.loads(file.read_text())
    if change == "empty":
        row["record"]["frames"].clear()
    elif change == "candidate":
        row["seen"]["extra"] = row["seen"]["own"]
    elif change == "score_length":
        row["seen"]["own"].pop()
    elif change == "fps":
        row["record"]["config"]["fps"] = 50
    elif change == "swap":
        row = json.loads((args.output / "01-01.json").read_text())
    file.write_text("{" if change == "truncated" else json.dumps(row))
    with pytest.raises(ValueError):
        check.score(args)
    assert not (args.output / "score.txt").exists()


def test_scoring_requires_valid_typed_arguments_and_nonempty_inputs(
    tmp_path, monkeypatch
):
    args = comparison(tmp_path, monkeypatch)
    for value in ("1/1", "0/0", "-1/2"):
        args.part = value
        with pytest.raises(ValueError):
            check.replay(args)
    args.part = "0/1"
    args.model *= 2
    with pytest.raises(ValueError):
        check.replay(args)
    args.model = args.model[:1]
    check.replay(args)
    for levels in (["typo=0.1:0.5"], ["own=nan:1"], ["own=0.2:0.5"] * 2, ["own=0.2"]):
        args.levels = levels
        with pytest.raises(ValueError):
            check.score(args)
    args.levels = ["own=0.2:0.5"]
    check.score(args)
    (args.source / "game1" / "Clip1" / "0001.jpg").unlink()
    with pytest.raises(ValueError):
        check.score(args)
