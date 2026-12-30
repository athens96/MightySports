"""Regression tests for dribbling and discontinuous ball positions."""

import json
from pathlib import Path

import pytest

from football.game import PlayLog, transfer_issue
from tools.check_transfers import checked, issues


def player(i, x, bottom=260, h=62):
    return [i, "H", "player", x - 15, bottom - h, x + 15, bottom, x / 20, 34]


def sequence(separate=False, positions=(0, 0.3, 0.9, 1.6, 2.1, 2.5)):
    frames = []
    for n, (owner, x) in enumerate(zip([1, 1, None, None, 2, 2], positions, strict=True)):
        first = player(1, 540, 267, 34 if n == 3 else 62)
        second = player(2, 610 if separate else 555, 253, 52)
        if n == 3 or separate:
            people = [first, second]
        else:
            people = [first] if n < 3 else [second]
        frames.append(
            {
                "t": n / 10,
                "scene": 1,
                "state": "play",
                "owner": owner,
                "b": [530 + 20 * x, 262, 0.9, "expert", 27 + x, 34],
                "p": people,
                "map": True,
            }
        )
    return frames


def analyze(frames):
    log = PlayLog()
    for f in frames:
        log.step(f)
    return log.events


@pytest.mark.parametrize(
    "name,side", [("white-pass", "A"), ("red-pass", "H"), ("single-dribbler", None), ("discontinuity", None)]
)
def test_measured_pass_sequences(name, side):
    # CC0 Belmont vs Wakefield. Only observed ball and relevant player tracks
    # are needed to replay these four decisions, not the source recording.
    sample = json.loads(Path(__file__).with_name("belmont-passes.json").read_text())[name]
    replayed = analyze(sample["frames"])
    [original] = sample["events"]
    if side:
        assert not issues(sample)
        [event] = replayed
        assert event["type"] == "pass" and event["side"] == side
        assert (event["t"], event["known"]) == (original["t"], original["known"])
    else:
        assert replayed == []
        assert original["id"] in issues(sample)


def test_two_detections_on_a_dribbler_are_not_evidence_of_a_pass():
    single = sequence()
    assert transfer_issue(single, 1, 2, 0.1, 0.4, True)
    assert analyze(single) == []
    assert [e["type"] for e in analyze(sequence(True))] == ["pass"]


def test_stop_a_discontinuous_flight_without_breaking_an_ordinary_ball_transfer():
    smooth = (0, 0.7, 1.5, 2.5, 3.7, 4)
    jump = (0, 0.7, 1.5, 13, 3.7, 4)
    assert analyze(sequence(True, smooth))[0]["type"] == "pass"
    assert analyze(sequence(True, jump)) == []
    assert "연속" in transfer_issue(sequence(True, jump), 1, 2, 0.1, 0.4, False)


def test_a_fast_pass_leaving_the_view_does_not_require_both_players_to_be_visible_together():
    assert transfer_issue(sequence(False, (0, 1, 4, 6, 8, 9)), 1, 2, 0.1, 0.4, True) is None
    assert transfer_issue(sequence()[:2], 1, 2, 0.1, 0.4, True)


def test_past_match_corrections_can_be_undone_and_do_not_modify_measurements():
    e = dict(analyze(sequence(True))[0], id="v0")
    record = {"frames": sequence(), "events": [e]}
    problems = issues(record)
    copy = checked(record, problems)
    assert copy["edits"]["hidden"] == ["v0"]
    assert "드리블" in copy["edits"]["transferChecks"]["v0"]
    assert copy["events"] == record["events"] and "edits" not in record
    assert checked(copy, problems) == copy
    record["edits"] = {"patches": [{**e, "reviewed": True}], "hidden": ["other"]}
    assert checked(record, problems)["edits"]["hidden"] == ["other"]
    assert issues({"frames": sequence(), "events": [dict(e, source="manual")]}) == {}


@pytest.mark.parametrize("demo", ["demo", "kick"])
def test_independent_replay_of_measured_frames_retains_existing_examples(demo):
    r = json.loads((Path(__file__).resolve().parents[1] / "web" / f"{demo}.json").read_text())
    assert not issues(r)
    old = [e for e in r["events"] if e["source"] == "motion"]
    new = analyze(r["frames"])
    for key in ("type", "side", "t", "known", "track", "other"):
        assert [e.get(key) for e in old] == [e.get(key) for e in new]


@pytest.mark.parametrize("boundary", ["period", "map", "air", "time", "order"])
def test_control_is_reset_at_evidence_boundaries(boundary):
    frames = sequence(True)
    if boundary == "period":
        frames[1]["period"] = "전반"
        for f in frames[3:]:
            f["period"] = "후반"
    elif boundary == "map":
        frames[2]["map"] = False
        frames[2]["b"] = frames[2]["b"][:4]
    elif boundary == "air":
        frames[2]["b"][3] = "air"
    elif boundary == "time":
        for f in frames[2:]:
            f["t"] += 5
    else:
        frames[2]["t"] = frames[1]["t"]
    assert not analyze(frames)


@pytest.mark.parametrize("idx", [1, 4])
def test_only_independently_observed_endpoints_count_as_control(idx):
    frames = sequence(True)
    frames[idx]["b"][3] = "flow"
    assert not analyze(frames)


def test_confirming_the_receiver_does_not_invent_a_flight():
    frames = sequence(True)
    for frame in frames[2:4]:
        frame["b"] = []
    assert not analyze(frames)


def test_owner_must_be_consistent_with_observed_team_and_position():
    changed = sequence(True)
    changed[5]["p"][1][1] = "A"
    assert not analyze(changed)
    far = sequence(True)
    for f in far[4:]:
        f["p"][1][-2] = 34
    assert not analyze(far)


def test_a_straight_fast_ball_skimming_the_receiver_is_not_a_completed_video_pass():
    frames = sequence(True, (0, 0.2, 1.7, 3.2, 4.7, 6.2))
    # The receiver's foot is still near the ball at the second frame,
    # but the ball travels through at 15m/s without slowing or turning.
    assert not analyze(frames)
    frames[-1]["b"][4] -= 1.45
    assert [e["type"] for e in analyze(frames)] == ["pass"]


def test_video_transfer_recheck_does_not_assemble_missing_measurements():
    rows = sequence(True)
    for f in rows[2:4]:
        f["b"][3] = "flow"
    assert transfer_issue(rows, 1, 2, 0.1, 0.4, True)
    assert not analyze(rows)


def test_late_turn_at_the_receivers_boot_moves_the_contact_not_the_confirmation_back():
    # At 945.6 the ball is still crossing the gap to T4581 at speed.
    # The same receiver is closest at 945.7, followed by a new heading.
    frames = json.loads(Path(__file__).with_name("late-contact.json").read_text())["frames"]
    assert not analyze(frames[:-1])
    [event] = analyze(frames)
    assert (event["type"], event["track"], event["other"]) == ("pass", 4635, 4581)
    assert (event["from"], event["t"], event["known"]) == (945.0, 945.7, 945.8)
    assert not issues({"frames": frames, "events": [dict(event, id="v0")]})


def test_a_repeated_straight_flyby_can_neither_receive_nor_start_a_pass():
    rows = sequence(True, (0, 0.2, 1.7, 3.2, 4.7, 6.2))
    for i in range(6, 11):
        x = 27 + 0.2 + 1.5 * (i - 1)
        tag = 2 if i == 6 else 3 if i >= 9 else None
        rows.append(
            {
                "t": i / 10,
                "owner": tag,
                "scene": 1,
                "state": "play",
                "map": True,
                "p": [player(1, 540), player(2, 646), player(3, 784)],
                "b": [20 * x, 258, 0.88, "expert", x if i < 10 else 39.2, 34],
            }
        )
    result = analyze(rows)
    assert all(2 not in [e.get("track"), e.get("other")] for e in result)
    assert [(e["track"], e["other"]) for e in result] == [(1, 3)]


def test_uninterrupted_ball_in_front_of_two_defenders_is_not_their_pass_or_recovery():
    # The burgundy winger plays across two white defenders, then a teammate
    # receives and the ball continues past a different white defender.
    sample = json.loads(Path(__file__).with_name("defender-crossing.json").read_text())
    assert analyze(sample["frames"]) == []
    rejected = issues(sample)
    assert set(rejected) == {"v81", "v82"}
    assert "출발" in rejected["v81"]
    assert "수신" in rejected["v82"]


def test_direction_change_can_support_control_even_if_projection_is_offset():
    frames = sequence(True, (0, 0.9, 1.8, 2.7, 3.6, 3.1))
    for f in frames[:2]:
        f["p"][0][8] = 36.1
    for f in frames[4:]:
        f["p"][1][8] = 36.5
    [event] = analyze(frames)
    assert (event["track"], event["other"]) == (1, 2)
