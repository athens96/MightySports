"""Match actual viewer calls to ACB supplier labels only after replay.
A kickout/extra pass can be checked as a pass, not as a tactical judgement.
Never give a repeated mention its own provider event, or a switch credit for a screen alone.
"""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

from acb import CELLS
from common import load, ratio, summarize
from score_acb import KINDS, compare, events, fixtures, predictions, references

LABELS = {k: "pass" for k in ("kickout", "reversal", "givego", "extra", "pass")}
LABELS.update(
    screen="screen", pop="screen", roll="screen", drive="drive", switch="switch"
)


def movement(values):
    if (
        not values
        or len(values) != 3
        or any(v is None or not math.isfinite(v) or v < 0 for v in values)
    ):
        return None
    before, after, _ = values
    if before >= 2.5 and after <= 1.4 and before - after >= 1.25:
        return "closed"
    if before <= 1.4 and after >= 2.5 and after - before >= 1.25:
        return "freed"
    return None


def counts(ok, total):
    return {"matched": ok, "calls": total, "fraction": ratio(ok, total)}


def tally(groups):
    return {k: counts(sum(v), len(v)) for k, v in sorted(groups.items())}


def assess(doc, refs, tol=15):
    raw = doc["detections"]
    p = predictions(raw)
    table, links = compare(p, refs, tol)
    hits = {}
    for k, pairs in links.items():
        ids = [i for i, e in enumerate(raw) if e["kind"] == k]
        for i, j in pairs:
            hits[ids[i]] = refs[k][j]
    stats = Counter(doc["stats"])
    if stats["spoken"] != len(doc["calls"]) or stats["unknown"] or stats["flags"]:
        raise ValueError("Incomplete or invalid commentary log")
    by = defaultdict(list)
    detail = defaultdict(list)
    for call in doc["calls"]:
        if call.get("offer"):
            stats["offered"] += 1
        key = call.get("key")
        k = LABELS.get(key)
        src = call.get("src")
        if src is None:
            if k:
                raise ValueError(f"Missing spoken source {k}")
            stats["unscored"] += 1
            continue
        if not isinstance(src, int) or not 0 <= src < len(raw):
            raise ValueError("Invalid spoken source index")
        d = raw[src]
        if (
            d["kind"] != ("screen" if k == "switch" else k)
            or d["scene"] != call["scene"]
            or not d["known"] <= call["at"] <= call["t"]
        ):
            raise ValueError("Misaligned source or look-ahead")
        ok = src in hits and (k != "switch" or hits[src]["switch"])
        by[k].append(ok)
        detail[key].append(ok)
        receiver = call.get("receiver")
        if receiver is not None:
            if (k != "pass" or receiver["asked"] > d["t"]
                    or receiver["same"] != (d["to"] == receiver["picked"])
                    or not math.isclose(receiver["metres"], call["change"][1], abs_tol=1e-5)):
                raise ValueError("misaligned receiving comparison")
            kind = "suggested-receiver" if receiver["same"] else "other-receiver"
            detail[kind].append(ok)
            stats["overlays"] += int(receiver["overlay"])
            if receiver.get("carried") is not None:
                detail["receiver-after-carry"].append(ok)
            if receiver.get("chosen") is not None:
                detail["receiver-comparison"].append(ok)
        if call.get("topic"):
            detail["reply/" + call["topic"]].append(ok)
        move = movement(call.get("change"))
        note = call.get("reading")
        if move:
            detail["opportunity/" + move].append(ok)
        if note:
            if move != note:
                raise ValueError(
                    "Displayed change of space disagrees with original measurements"
                )
            detail[note].append(ok)
    for row in doc.get("eligible", []):
        i = row["src"]
        if (
            row["key"] != "switch"
            or raw[i]["kind"] != "screen"
            or row["t"] < row["at"]
            or raw[i]["scene"] != row["scene"]
            or row["at"] < raw[i]["known"]
        ):
            raise ValueError("Invalid reading of a defensive switch")
        detail["eligible/switch"].append(i in hits and hits[i]["switch"])
    return {
        "stats": dict(stats),
        "events": {k: table[k] for k in KINDS},
        "spoken": tally(by),
        "details": tally(detail),
    }


def combine(rows):
    def group(kind):
        keys = sorted({k for r in rows for k in r[kind]})
        return {
            k: counts(
                *(
                    sum(r[kind][k][field] for r in rows if k in r[kind])
                    for field in ("matched", "calls")
                )
            )
            for k in keys
        }

    stats = sum((Counter(r["stats"]) for r in rows), Counter())
    for field in ("flags", "unknown", "corrections", "replies"):
        stats.setdefault(field, 0)
    return {
        "stats": dict(stats),
        "events": {k: summarize([r["events"][k] for r in rows]) for k in KINDS},
        "spoken": group("spoken"),
        "details": group("details"),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "path",
        type=Path,
        help="Directory of <game>-<cell>.json calls from watch_hoops.mjs",
    )
    parser.add_argument("--ticks", type=int, choices=[5, 15, 25], default=15)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    games = fixtures()
    study = {}
    for k, g in sorted(games.items()):
        refs = references(g, events(k))
        for cell in CELLS:
            path = args.path / f"{k}-{cell}.json"
            if not path.exists():
                continue
            doc = load(path)
            trial = assess(doc, refs, args.ticks)
            study.setdefault(cell, {})[k] = dict(input=doc["input"], **trial)
    if not study:
        parser.error("No games found")
    report = {}
    for cell, results in study.items():
        total = combine(list(results.values()))
        print(cell, len(results), total["stats"])
        print(
            "  ",
            {k: f"{v['matched']}/{v['calls']}" for k, v in total["spoken"].items()},
        )
        print(
            "  ",
            {
                k: f"{v['matched']}/{v['calls']}"
                for k, v in total["details"].items()
                if k not in KINDS
            },
        )
        report[cell] = dict(games=len(results), **total, byGame=results)
    if args.output:
        with args.output.open("x") as file:
            json.dump(
                {"ticks": args.ticks, "cells": report},
                file,
                allow_nan=False,
                ensure_ascii=False,
                indent=2,
            )
            file.write("\n")


if __name__ == "__main__":
    main()
