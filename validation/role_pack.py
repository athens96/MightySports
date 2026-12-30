"""Derived agreement tables only. Do not include positions, jersey IDs or player-level traces."""
from __future__ import annotations
from role_score import TAG, collect


def flatten(row, prefix=""):
    fields = {}
    for k, v in row.items():
        name = prefix + k
        if isinstance(v, dict):
            fields.update(flatten(v, name + "_"))
        elif isinstance(v, (str, int, float)) or v is None:
            fields[name] = v
        else:
            raise ValueError("unexpected field " + name)
    return fields


def csv_files(data):
    a, b = data["sensor"], data["summary"]
    return {
        "board-trace.csv": [flatten(r) for r in a["trail"]],
        "board-clubs.csv": [flatten(r) for r in b["teams"]],
        "board-forms.csv": [dict(label=f, **flatten({k: v for k, v in r.items() if k != "histogram"}))
                            for f, r in b["formations"].items()],
        "board-roles.csv": [dict(method=m, position=k, **r)
                            for m, table in b["detail"].items() for k, r in table.items()],
    }

