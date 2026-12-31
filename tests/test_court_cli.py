"""Round-trip the local analysis commands without login or external services."""

import json

import cv2 as cv
import numpy as np
import pytest

from analyze import main, parse
from courts.geometry import Settings
from courts.weights import installed
from games import recent


def needs_model(sport):
    if not installed(sport):
        pytest.skip(f"{sport} 모델을 설치하면 영상 파일 분석도 검사합니다.")


def test_cli_examples_write_native_games_and_self_contained_coaching_reports(tmp_path):
    for sport in ("basketball", "tennis"):
        main(
            [
                sport,
                "--example",
                "--portable",
                "--output",
                str(tmp_path),
                *(["--doubles"] if sport == "tennis" else []),
            ]
        )
        item = next(g for g in recent(tmp_path) if g["sport"] == sport)
        folder = tmp_path / item["id"]
        record = json.loads((folder / "game.json").read_text())
        assert record["source"] == "demo" and record["sport"] == sport
        assert "가상" in item["subtitle"]
        assert item["duration"] == 24
        if sport == "tennis":
            assert record["config"]["match"] == "doubles"
        for name in [
            "report.html",
            "players.csv",
            "summary.json",
            "timeline.csv",
            "events.csv",
            "plans.csv",
        ]:
            assert (folder / name).stat().st_size > 90
        assert (folder / "timeline.csv").read_text().count("\n") == 481
        assert len(json.loads((folder / "summary.json").read_text())["teams"]) == 2
        assert "courtData" in (folder / "report.html").read_text()


def test_cli_real_file_honours_court_time_direction_and_team_metadata(tmp_path):
    needs_model("basketball")
    path = tmp_path / "court.avi"
    writer = cv.VideoWriter(str(path), cv.VideoWriter_fourcc(*"MJPG"), 10, (320, 200))
    assert writer.isOpened()
    for _ in range(20):
        writer.write(np.zeros((200, 320, 3), np.uint8))
    writer.release()
    cfg = {
        "sport": "basketball",
        "view": "full",
        "anchors": [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]],
        "camera": "fixed",
        "mode": "fast",
        "fps": 6,
        "attack": -1,
    }
    config = tmp_path / "cfg.json"
    config.write_text(json.dumps(cfg))
    main(
        [
            "basketball",
            str(path),
            "--court",
            str(config),
            "--start",
            "0.5",
            "--end",
            "1.5",
            "--home",
            "레드",
            "--away",
            "블루",
            "--fps",
            "4",
            "--output",
            str(tmp_path),
        ]
    )
    (item,) = recent(tmp_path)
    game = json.loads((tmp_path / item["id"] / "game.json").read_text())
    assert game["teams"] == ["레드", "블루"]
    assert game["config"]["attack"] == -1
    assert game["config"]["fps"] == 4
    assert game["duration"] == 1.5
    assert 0.99 < item["duration"] < 1.01
    assert [f["t"] for f in game["frames"]] == [0.5, 0.8, 1, 1.3]
    assert all(f["status"] == "off" for f in game["frames"])


@pytest.mark.parametrize("v", [True, 2, "-1", 0.31])
def test_attack_direction_rejects_ambiguous_values(v):
    with pytest.raises(ValueError):
        Settings.from_dict({"sport": "basketball", "attack": v})


@pytest.mark.parametrize(
    "args",
    [
        ["baseball", "--example", "--court", "x"],
        ["soccer", "--example", "--fps", "30"],
        ["tennis", "--example", "--pose", "auto"],
        ["basketball", "--example", "--doubles"],
        ["basketball", "--example", "--start", "3"],
        ["tennis", "--example", "--mode", "detail"],
    ],
)
def test_mixed_sport_options_never_silently_change_the_game(args):
    with pytest.raises(SystemExit):
        parse(args)


@pytest.mark.parametrize("sport", ["basketball", "tennis"])
def test_cli_defaults_to_auto_registration_without_a_saved_setup(
    tmp_path, sport, capsys
):
    needs_model(sport)
    path = tmp_path / "clip.avi"
    writer = cv.VideoWriter(str(path), cv.VideoWriter_fourcc(*"MJPG"), 5, (320, 200))
    assert writer.isOpened()
    for _ in range(4):
        writer.write(np.zeros((200, 320, 3), np.uint8))
    writer.release()
    main([sport, str(path), "--output", str(tmp_path)])
    (item,) = recent(tmp_path)
    game = json.loads((tmp_path / item["id"] / "game.json").read_text())
    assert game["config"]["autoCourt"] and game["config"]["anchors"] == []
    output = capsys.readouterr().out
    assert "코트 자동 탐색" in output and "--court config.json" in output
    assert all(row["status"] == "off" for row in game["frames"])
