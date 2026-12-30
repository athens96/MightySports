"""Attach the paired program times to each return for the local inspector.

Recompute the pairing from the frozen log. The saved scoring result must agree
even in sections where the program made no calls.
"""
from __future__ import annotations
from collections import defaultdict

from combinations import BASE, FOLDER, covered, variants
from common import file_hash, load
from feeds import source
from matchers import pair
from playback import path
from score_combinations import collect, metrica, skill, windows


def event(e, cards):
    if not e:
        return None
    if not e["from"] <= e["t"] <= e["known"]:
        raise ValueError("bad time order")
    card = cards.get(e["id"])
    return dict(id=e["id"], start=e["from"], end=e["t"], known=e["known"],
                card=card[0] if card else None, order=card[1] if card else None)


def inspect():
    groups = collect()
    traces = defaultdict(dict)
    for key in covered():
        meta = load(BASE / (key + ".json"))
        refs, _ = (metrica if source(key) == "metrica" else skill)(meta)
        ids = [subset for kind, subset, dist in windows(refs) if kind == "return"]
        for tag, hz, visible in variants(key):
            saved = load(FOLDER / tag / (key + ".json"))
            if saved["stamp"]["events"] != file_hash(path(key, hz, visible)):
                raise ValueError("different log")
            cards = {name: (j, k) for j, c in enumerate(saved["cards"]) for k, name in enumerate(c["passes"])}
            pred = [e for e in load(path(key, hz, visible))["events"] if e["type"] == "pass"]
            matches = {j: pred[i] for i, j in pair(pred, refs, times=("from", "t"))}
            for a, b in ids:
                first = event(matches.get(a), cards)
                second = event(matches.get(b), cards)
                traces[tag][key, refs[a]["id"]] = dict(firstApp=first, lastApp=second, otherID=refs[b]["id"])
    for tag, d in groups.items():
        if len(traces[tag]) != len(d["returns"]):
            raise ValueError("lost return")
        for r in d["returns"]:
            q = traces[tag][r["key"], r["id"]]
            a, b = q["firstApp"], q["lastApp"]
            same = bool(a and b and a["card"] is not None and a["card"] == b["card"]
                        and a["order"] + 1 == b["order"])
            if (bool(a), bool(b), same, bool(same and a["order"] == 0)) != (
                    r["first"], r["last"], r["together"], r["leading"]):
                raise ValueError("different stages")
            if r["named"] and abs(r["delay"] - (b["known"] - b["end"])) > .00006:
                raise ValueError("different delay")
            r.update(q)
    return groups


def csv_rows(groups):
    for tag, group in groups.items():
        for v in group["returns"]:
            row = {k: x for k, x in v.items() if k not in ("firstApp", "lastApp")}
            for field in ("firstApp", "lastApp"):
                row.update({field + "_" + k: x for k, x in (v[field] or {}).items()})
            yield dict(tag=tag, **row)


if __name__ == "__main__":
    data = inspect()
    print("return windows by setting", sum(1 for r in csv_rows(data)))
    for tag, q in data.items():
        print(tag, q["bins"]["return"])
