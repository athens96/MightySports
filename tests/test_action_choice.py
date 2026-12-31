"""A sport changes its default only on measured evidence from the same video."""

import hashlib
import json
from pathlib import Path

import pytest

from courts import choice

ROOT = Path(__file__).resolve().parents[1]


def score(false, missed, actions=100):
    matched = actions - missed
    return {"actions": actions, "matched": matched, "shown": matched + false}


def row(current, **new):
    return {
        "measured": {"current": score(*current)}
        | {k: score(*v) for k, v in new.items()}
    }


@pytest.mark.parametrize(
    "new,used",
    [
        ({"own": (9, 39)}, "own"),
        # Better on one side only, or equal, is not an improvement.
        ({"own": (2, 40)}, "current"),
        ({"own": (10, 5)}, "current"),
        ({"own": (0, 41)}, "current"),
        ({"own": (11, 0)}, "current"),
        ({}, "current"),
        # The shared model is preferred to a sport's own one only when it errs less.
        ({"common": (8, 30), "own": (9, 20)}, "own"),
        ({"common": (8, 20), "own": (9, 39)}, "common"),
        ({"common": (12, 1), "own": (9, 39)}, "own"),
    ],
)
def test_false_and_missed_actions_must_both_fall(new, used):
    assert choice.select(row((10, 40), **new)) == used


def test_scores_of_different_videos_are_never_compared():
    with pytest.raises(ValueError):
        choice.better(score(0, 0, 90), score(10, 40))


def test_every_sport_has_a_recorded_comparison():
    table = choice.table()
    assert set(table) == set(choice.SPORTS)
    for sport, entry in table.items():
        assert entry["action"] and entry["video"] and entry["current"], sport
        for name, measured in entry["measured"].items():
            assert 0 <= measured["matched"] <= measured["shown"], (sport, name)
            assert measured["matched"] <= measured["actions"], (sport, name)
            parts = measured.get("matches")
            for key in ("actions", "shown", "matched") if parts else ():
                assert sum(p[key] for p in parts.values()) == measured[key]
        # A sport tried on other models needs the common one and its own.
        if len(entry["measured"]) > 1:
            assert {"common", "own"} <= set(entry["measured"]), sport


def test_selected_weights_ship_and_unselected_ones_do_not():
    shipped = set()
    for sport, entry in choice.table().items():
        used = choice.select(entry)
        assert set(entry.get("models", {})) == (set() if used == "current" else {used})
        model = choice.chosen(sport)
        assert (model is None) == (used == "current")
        if model:
            path = ROOT / model["file"]
            assert hashlib.sha256(path.read_bytes()).hexdigest() == model["sha256"]
            shipped.add(path.name)
    assert shipped == {p.name for p in (ROOT / "courts").glob("action-*.onnx")}


def test_viewers_are_not_asked_to_choose_a_model():
    names = [
        Path(m["file"]).stem
        for entry in choice.table().values()
        for m in entry.get("models", {}).values()
    ]
    for page in (ROOT / "web").glob("*.*ml"):
        text = page.read_text(encoding="utf-8")
        assert not any(n in text for n in [*names, "action-choice"]), page.name


@pytest.mark.parametrize("sport", ["tennis", "basketball"])
def test_recorded_evidence_decides_what_a_session_loads(sport, monkeypatch):
    from courts import action
    from courts.detector import Networks
    from courts.geometry import Settings
    from courts.session import Session

    row = json.loads(json.dumps(choice.table()[sport]))
    settings = Settings.from_dict({"sport": sport})
    adopted = choice.select(row) != "current"
    assert (action.installed(sport) is not None) == adopted
    watcher = Session(settings, Networks()).watcher
    assert (watcher is not None) == adopted
    if adopted:
        assert type(watcher[0]) is action.WATCHES[sport]

    # The same weights with worse evidence are left alone.
    for name, measured in row["measured"].items():
        if name != "current":
            measured["shown"] = 10 * measured["actions"]
    monkeypatch.setattr(choice, "table", lambda: {sport: row})
    assert action.installed(sport) is None
    assert Session(settings, Networks()).watcher is None
