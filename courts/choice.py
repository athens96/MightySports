"""Which action model each sport uses, decided by the recorded comparison.

A new model replaces the current rule of a sport only when it was measured on
the same match video and both false and missed actions went down.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

FILE = Path(__file__).with_name("action-choice.json")
SPORTS = "soccer", "basketball", "tennis", "baseball"


@lru_cache
def table():
    return json.loads(FILE.read_text(encoding="utf-8"))["sports"]


def errors(score):
    return score["shown"] - score["matched"], score["actions"] - score["matched"]


def better(new, old):
    """Fewer false and fewer missed actions over the same labelled actions."""
    if new["actions"] != old["actions"]:
        raise ValueError("같은 영상의 같은 정답으로 비교해야 합니다.")
    return all(a < b for a, b in zip(errors(new), errors(old)))


def select(row):
    """Name of the model to use: 'current', 'common' or 'own'."""
    current = row["measured"]["current"]
    passed = [
        name
        for name in ("common", "own")
        if name in row["measured"] and better(row["measured"][name], current)
    ]
    return min(
        passed, key=lambda name: sum(errors(row["measured"][name])), default="current"
    )


def chosen(sport):
    """Model file for this sport, or None to keep its current rule."""
    row = table()[sport]
    return row.get("models", {}).get(select(row))
