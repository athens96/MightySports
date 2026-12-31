"""The default soccer analysis follows the recorded comparison, not a preference."""

import json
from pathlib import Path

from football.analysis import settings
from football.net import MODES

TABLE = Path(__file__).resolve().parents[2] / "courts" / "action-choice.json"


def test_soccer_changes_only_when_false_and_missed_passes_both_fall():
    soccer = json.loads(TABLE.read_text(encoding="utf-8"))["sports"]["soccer"]
    measured = soccer["measured"]
    # One model for every sport and one tuned on soccer saw the same matches.
    assert set(measured) == {"current", "common", "own"}
    assert len({row["actions"] for row in measured.values()}) == 1
    now = measured["current"]
    better = [
        name
        for name, row in measured.items()
        if row["shown"] - row["matched"] < now["shown"] - now["matched"] and row["matched"] > now["matched"]
    ]
    assert better == list(soccer.get("models", {}))


def test_the_measured_setting_is_the_one_a_viewer_gets():
    soccer = json.loads(TABLE.read_text(encoding="utf-8"))["sports"]["soccer"]
    assert settings({}, 30)["mode"] == soccer["setting"]["mode"] == "standard"
    assert MODES["standard"][0] == soccer["setting"]["fps"]
