"""Small synthetic CSVs exercise the independent tracking and annotation paths."""

import csv
from pathlib import Path

import pytest

from tools.coordinate_match import load_passes, measure, samples


def fixture(root: Path, team="Home", frame_numbers=(1, 2, 3, 4, 5, 6), dx=0):
    ids = (11, 1, 2) if team == "Home" else (25, 15, 16)
    dest = root / f"Sample_Game_1_RawTrackingData_{team}_Team.csv"
    with dest.open("w", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["", "", "", team, "", team, "", team, "", "", ""])
        writer.writerow(["", "", "", ids[0], "", ids[1], "", ids[2], "", "", ""])
        writer.writerow(["Period", "Frame", "Time [s]", "Player", "", "Player", "", "Player", "", "Ball", ""])
        for i in frame_numbers:
            y = 0.3 if team == "Home" else 0.6
            ball = (0.4, 0.4, 0.43, 0.46, 0.5, 0.5)[i - 1]
            writer.writerow([1, i, i / 25, 0.04, 0.5, 0.4, y, 0.5, y, ball + dx, 0.3])


def test_coordinates_create_replayable_tracking_without_reading_any_labels(tmp_path):
    fixture(tmp_path)
    fixture(tmp_path, "Away")
    rows = list(samples(tmp_path, 1, fps=25))
    assert [f["owner"] for f in rows] == [1, 1, None, None, 2, 2]
    assert rows[0]["p"][0][2] == "keeper"
    assert rows[0]["b"][4:] == pytest.approx([42, 20.4])
    assert rows[0]["p"][1][-2:] == pytest.approx([42, 20.4])
    assert rows[0]["t"] == 0.04
    assert len(list(samples(tmp_path, 1, start=0.12, end=0.16, fps=25))) == 2


@pytest.mark.parametrize("mismatch", ["length", "timestamp", "ball"])
def test_reject_misaligned_coordinates(tmp_path, mismatch):
    fixture(tmp_path)
    if mismatch == "ball":
        fixture(tmp_path, "Away", dx=0.03)
    else:
        fixture(tmp_path, "Away", (1, 2, 3, 4, 5) if mismatch == "length" else (1, 2, 4, 5, 6))
    with pytest.raises(ValueError):
        list(samples(tmp_path, 1, fps=25))


def test_evaluation_requires_both_tracks_side_and_two_times_and_consumes_each_reference_once(tmp_path):
    (tmp_path / "Sample_Game_1_RawEventsData.csv").write_text(
        "Team,Type,Subtype,Period,Start Frame,Start Time [s],End Frame,End Time [s],From,To\n"
        "Home,PASS,,1,100,4,125,5,Player1,Player2\n"
        "Away,PASS,,1,275,11,325,13,Player15,Player16\n"
        "Away,BALL LOST,,1,400,16,415,16.6,Player16,\n"
    )
    labels = load_passes(tmp_path, 1)
    assert len(labels) == 2
    row = {"type": "pass", "side": "H", "from": 4.01, "t": 5.09, "track": 1, "other": 2}
    for key, value in [("track", 2), ("other", 3), ("side", "A"), ("from", 3.32), ("t", 6)]:
        assert measure([dict(row, **{key: value})], labels)["matched"] == 0
    result = measure([row, row, {**row, "type": "turnover"}], labels)
    assert result["matched"] == 1
    assert result["predicted"] == result["reference"] == 2
    assert result["precision"] == result["recall"] == result["f1"] == 0.5
    assert measure([], [])["f1"] is None


def trajectory(points, owners, fps=10):
    """One team, a possible defender at x=45, ball always on y=30."""
    for i, (x, tag) in enumerate(zip(points, owners, strict=True)):
        p = [
            [j, side, "player", 10, 10, 20, 30, u, 30]
            for j, side, u in ((1, "H", 40), (2, "H", 50), (3, "A", 45))
        ]
        yield {
            "t": i / fps,
            "state": "play",
            "scene": 0,
            "map": True,
            "p": p,
            "owner": tag,
            "b": [] if x is None else [10, 10, 1, "coordinates", x, 30],
        }


def test_velocity_distinguishes_a_nearby_player_from_a_touch_and_delays_the_result():
    from football.possession import CoordinateLog

    log = CoordinateLog(10)
    seq = list(
        trajectory(
            [40, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 50],
            [1, 1, None, None, None, None, 3, None, None, None, None, 2, 2],
        )
    )
    for row in seq[:-1]:
        log.step(row)
    assert not log.events
    log.step(seq[-1])
    [leg] = log.events
    assert (leg["type"], leg["track"], leg["other"]) == ("pass", 1, 2)
    assert leg["from"] == 0.1 and leg["t"] == 1.1 and leg["known"] == 1.2


def test_a_single_turn_to_the_other_side_can_establish_a_new_control():
    from football.possession import CoordinateLog

    log = CoordinateLog(10)
    for row in trajectory(
        [40, 40, 41.5, 43.25, 45, 43.25, 41.5, 40, 40], [1, 1, None, None, 3, None, None, 1, 1]
    ):
        log.step(row)
    assert [(q["type"], q["track"], q["other"], q["known"]) for q in log.events] == [
        ("turnover", 3, 1, 0.5),
        ("turnover", 1, 3, 0.8),
    ]


@pytest.mark.parametrize("cause", ["scene", "period", "air", "flow", "gap", "jump", "off", "map"])
def test_no_coordinate_play_crosses_a_break_in_the_trajectory(cause):
    from football.possession import CoordinateLog

    log = CoordinateLog(10)
    for i, row in enumerate(
        trajectory([40, 40, 42, 44, 46, 48, 50, 50], [1, 1, None, None, None, None, 2, 2])
    ):
        row["period"] = "전반"
        if i == 3:
            if cause in ("flow", "air"):
                row["b"][3] = cause
            elif cause == "jump":
                row["b"][4] = 65
            elif cause == "off":
                row["state"] = "ad"
            elif cause == "map":
                row["map"] = False
            elif cause == "gap":
                continue
            else:
                row[cause] = 2
        log.step(row)
    assert not log.events


def test_recoveries_are_independent_and_each_label_can_only_be_used_once(tmp_path):
    from tools.coordinate_match import load_recoveries, measure_recoveries

    path = tmp_path / "Sample_Game_1_RawEventsData.csv"
    path.write_text(
        "Team,Type,Start Time [s],From\n"
        "Home,RECOVERY,8.8,Player3\n"
        "Away,BALL LOST,10.1,Player24\n"
        "Away,RECOVERY,12,Player24\n"
        "Away,RECOVERY,15,Player25\n"
    )
    labels = load_recoveries(tmp_path, 1, 8.8, 14)
    assert labels == [{"side": "H", "track": 3, "t": 8.8}, {"side": "A", "track": 24, "t": 12.0}]

    def candidate(t, side, tag, kind="turnover"):
        return {"type": kind, "side": side, "track": tag, "t": t}

    stats = measure_recoveries(
        [
            candidate(8.65, "H", 3),
            candidate(8.85, "H", 3),
            candidate(12, "H", 24),
            candidate(12, "A", 23),
            candidate(12.61, "A", 24),
            candidate(12, "A", 24, "pass"),
        ],
        labels,
    )
    assert stats["matched"] == 1 and stats["predicted"] == 5 and stats["reference"] == 2
    assert stats["precision"] == 0.2 and stats["recall"] == 0.5 and stats["medianTimeError"] == 0.05
    assert measure_recoveries([], [])["recall"] is None


def test_walk_speed_flyby_preserves_original_pass():
    from football.possession import CoordinateLog

    log = CoordinateLog(10)
    points = [40, 40] + [40 + i * 0.5 for i in range(1, 21)] + [50]
    owners = [1, 1] + [3 if x == 45 else 2 if x == 50 else None for x in points[2:]]
    for frame in trajectory(points, owners):
        log.step(frame)
    assert [(q["type"], q["track"], q["other"]) for q in log.events] == [("pass", 1, 2)]


def test_close_takeaway_needs_a_change_in_velocity_and_observed_receiver():
    from football.possession import CoordinateLog

    for gap in (1.1, 0.25):
        frames = list(trajectory([40, 40, 40 + gap, 40 + gap], [1, 1, 3, 3]))
        for f in frames:
            f["p"][2][7] = 40 + gap
        log = CoordinateLog(10)
        for f in frames[:-1]:
            log.step(f)
        assert not log.events
        log.step(frames[-1])
        if gap == 1.1:
            [event] = log.events
            assert (event["type"], event["track"], event["other"]) == ("turnover", 3, 1)
            assert event["t"] == 0.2 and event["known"] == 0.3
        else:
            assert not log.events
