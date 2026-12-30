"""Pool team-independent counts without pooling different signal definitions."""
from __future__ import annotations

import numpy as np

from common import load, summarize
from feeds import BASE
import route_score as score

TAG = score.TAG
ARMS = score.t.b.ARMS
KINDS = score.t.KINDS
TIMES = ("median", "p90")
SUMS = ("evidence", "linked", "missing", "unscored", "two", "double", "nearby")
COLUMNS = ("tp", "pred", "ref") + SUMS
IMPACT = ("shared", "lost", "added", "neither")


def fields(rows, names):
    return {k: sum(r[k] for r in rows) for k in names}


def sensitivity(matches):
    sides = [set(load(BASE/(k+".json"))["sides"]) for k in matches]
    if any(len(s) != 2 for s in sides):
        raise ValueError("incomplete teams")
    omit = []
    for team in sorted(set.union(*sides)):
        omit.append([team not in s for s in sides])
    drops = np.asarray(omit, dtype=np.int32)
    # Stable paired resampling across signals, arms and numerator/denominator.
    draws = np.random.default_rng(43071).multinomial(len(sides), [1/len(sides)] * len(sides), size=4000)
    return drops, draws


def bounds(rows, drops, draws):
    x = np.array([[r[k] for k in ("tp", "pred", "ref")] for r in rows], dtype=np.int32)
    out = {}
    for name, weight, limits in (("range", drops, (0., 1.)), ("band", draws, (.025, .975))):
        sample = weight @ x
        for col, metric in enumerate(("P", "R"), 1):
            valid = sample[:, col] > 0
            values = sample[valid, 0] / sample[valid, col]
            out[name + metric] = np.round(np.quantile(values, limits), 6).tolist() if len(values) else None
            out[name + metric + "N"] = int(valid.sum())
    return out


def identity(rows, original):
    data = {k: 0 for k in IMPACT}
    for a, b in zip(rows, original, strict=True):
        if a["ref"] != b["ref"]:
            raise ValueError("different reference basis")
        x, y = set(a["found"]), set(b["found"])
        if any(not (0 <= i < a["ref"]) for i in (x | y)) or len(x) != a["tp"] or len(y) != b["tp"]:
            raise ValueError("invalid matched identities")
        data["shared"] += len(x & y)
        data["lost"] += len(y - x)
        data["added"] += len(x - y)
        data["neither"] += a["ref"] - len(x | y)
    return data


def collect_group(rows, baseline, weights):
    stats = summarize(rows)
    extras = fields(rows, [k for k in SUMS if k in rows[0]])
    if "lag" in rows[0]:
        offsets = [x for q in rows for x in q["lag"]]
        if len(offsets) != stats["tp"]:
            raise ValueError("missing timestamps")
        extras["lag"] = (np.quantile(offsets, [.5, .9])*.1).round(4).tolist() if offsets else None
    return dict(**stats, **extras, **identity(rows, baseline), **bounds(rows, *weights),
                matches=sum(r["tp"] > 0 for r in rows),
                rows=[[r.get(k) for k in COLUMNS] for r in rows])


def collect():
    games = score.t.b.keys()
    weights = sensitivity(games)
    rev = score.version()
    piles = {arm: [score.read(k, arm, rev) for k in games] for arm in ARMS}
    core = piles["native"]
    totals = fields([r["labels"] for r in core], core[0]["labels"])
    if len(games) != 20 or any(r["labels"] != a["labels"] for rows in piles.values()
                               for r, a in zip(core, rows, strict=True)):
        raise ValueError("shifted reference")
    if totals["arrivals"] != sum(q["passes"]["ref"] for q in core):
        raise ValueError("pass reference not paired")
    arms = {}
    for arm, group in piles.items():
        result = {}
        for level in score.LEVELS:
            result[level] = {}
            for tag in score.SETS:
                data = {}
                for k in KINDS:
                    rows = [r["stats"][level][tag][k] for r in group]
                    original = [r["stats"][level][tag][k] for r in core]
                    if tag == "alternate" and any(a["pred"] != b[COLUMNS.index("pred")] for a, b in
                                                  zip(rows, result[level]["primary"][k]["rows"], strict=True)):
                        raise ValueError("changed prediction between comparisons")
                    data[k] = collect_group(rows, original, weights)
                result[level][tag] = data
        arms[arm] = dict(passes=summarize([q["passes"] for q in group]), **fields(group, ("samples", "instants", "frames")),
                         stats=result)
    return dict(totals=totals, teams=len(weights[0]), draws=len(weights[1]), arms=arms,
                games=[[k, load(BASE/(k+".json"))["title"]] for k in games], columns=COLUMNS)


def export(data):
    for arm, group in data["arms"].items():
        for level, source in group["stats"].items():
            for tag, kinds in source.items():
                for k, item in kinds.items():
                    for (key, _), row in zip(data["games"], item["rows"], strict=True):
                        yield dict(game=key, arm=arm, rank=level, source=tag, style=k,
                                   **dict(zip(COLUMNS, row, strict=True)))


if __name__ == "__main__":
    d = collect()
    print(d["totals"], len(list(export(d))))
    for arm, q in d["arms"].items():
        print(arm, q["passes"]["tp"], {k: r["tp"] for k, r in q["stats"]["eligible"]["primary"].items()})

