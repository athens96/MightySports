"""Chronologically first complete, non-overlapping examples of each stated outcome."""
from __future__ import annotations
from collections import defaultdict
import numpy as np

from common import HERE, OUT, file_hash, load, save, guard
import shape_history as source
import shape_forest as model
import shape_counts as scores
from shape_history import ARMS, require

TAG = "shape-examples"
CASES = ("gain", "wrong", "unstructured", "partial", "quiet", "stale")


def revision():
    return guard(TAG, [HERE / name for name in ("shape_cases.py","shape_counts.py","SHAPE_MEMORY.md",
                                               "shape_history.py","shape_forest.py")])


def qualifies(row, decisions):
    ref = row["truth"]
    now, later = decisions["choices"]["now"], decisions["choices"]["sec3"]
    if ref is None or not row["cases"]["sec3"]["held"]:
        return
    if not now["top"] and later["top"]:
        if later["top"] == ref:
            yield "gain"
        elif ref != "0":
            yield "wrong"
        else:
            yield "unstructured"
    if row["seen"] >= 5 and row["cases"]["sec3"]["n"] < 10:
        if later["guess"] == ref and ref != "0":
            yield "partial"
        if later["guess"] and later["guess"] != ref and not later["careful"]:
            yield "quiet"
    if any(lag > 20 and d is not None and d >= 8 for lag, d in row["cases"]["sec3"]["held"]):
        yield "stale"


def picture(key, row, answer, models, index):
    data, meta, _ = source.layout.files(key, "skill")
    meta = load(meta)
    with np.load(data, allow_pickle=False) as npz:
        ticks = np.rint(npz["t"]*10).astype(int)
        period = npz["period"]
        xy = np.round(npz["xy"].astype("f8"), 3)
        flags = npz["seen"]
    tick, side = row["tick"], row["side"]
    j = int(np.searchsorted(ticks, tick))
    require(ticks[j] == tick and period[j] == row["half"], "wrong scene index")
    if source.stop_at(ticks, period, j, 60) != j-60:
        return None
    lineup = np.array([i for i, p in enumerate(meta["players"],1) if p["side"] == side and not p["keeper"]])
    mapping = {int(player):i for i, player in enumerate(lineup, 1)}
    frames = []
    for stamp in range(j-30, j+1):
        hist = source.points_at(ticks,period,xy,flags,lineup,stamp,"sec3")
        fill = source.points_at(ticks,period,xy,flags,lineup,stamp,"provider")
        if stamp == j:
            for arm in ARMS:
                pos = source.points_at(ticks,period,xy,flags,lineup,stamp,arm)
                require(len(pos) == row["cases"][arm]["n"], "scene count")
                if arm != "provider":
                    require(pos == {k:v for k,v in hist.items() if v[2] <= source.HOLD[arm]}, "age filter")
                for age, distance in row["cases"][arm]["held"]:
                    require(0 < age <= source.HOLD[arm], "non-causal age")
        # Keep the three-second history already available at the start of the replay.
        slots = []
        for pid in sorted(set(hist) | set(fill)):
            p, q = hist.get(pid), fill.get(pid)
            kept = [round(p[0],2),round(p[1],2),p[2]] if p else None
            extra = [round(q[0],2),round(q[1],2)] if q else None
            slots.append([mapping[pid],kept,extra])
        frames.append(slots)
    views = {}
    for arm in ARMS:
        config = models[arm]
        cls, votes = config["queries"][key][index]
        views[arm] = dict(**answer["choices"][arm], n=row["cases"][arm]["n"],
                          votes=votes, rule=config["rule"]["minimum"], classified=cls>=0)
    return dict(key=key, title=meta["title"], side=side, half=row["half"], tick=tick, event=row["event"],
                direction=meta["directions"][row["half"]-1]*(1 if side == "H" else -1),
                frames=frames, reference=row["truth"], views=views)


def collect():
    doc = load(OUT / TAG / "examples.json")
    require(doc["code"] == revision() and doc["source"] == file_hash(OUT / scores.TAG / "scores.json"),
            "outdated examples")
    require([v["kind"] for v in doc["examples"]] == list(CASES) and
            all(len(v["frames"]) == 31 for v in doc["examples"]), "missing example")
    return doc["examples"]


def run():
    summary = scores.collect()
    base = summary["source"]
    hashes = {k:file_hash(source.saved(k)) for k in source.layout.games("skill")}
    picks = defaultdict(list)
    for fold in model.folds():
        models = {a:model.read(fold, a, model.signature(fold,a,summary["classifier"],base,hashes)) for a in ARMS}
        for k in fold["test"]:
            rows = source.read(k, base)
            decisions = scores.decisions(rows, models, k)
            for i, (r, d) in enumerate(zip(rows, decisions, strict=True)):
                for kind in qualifies(r, d):
                    picks[kind].append((k,r["tick"],i,r,d,models))
    results = []
    for name in CASES:
        for k,tick,i,r,d,models in sorted(picks[name],key=lambda x:x[:3]):
            if any(v["key"] == k and abs(v["tick"]-tick) <= 60 for v in results):
                continue
            unit = picture(k,r,d,models,i)
            if unit is not None:
                results.append(dict(kind=name, beforeFilter=len(picks[name]), **unit))
                break
        else:
            raise ValueError("No complete " + name)
    save(OUT / TAG / "examples.json", dict(code=revision(), source=file_hash(OUT / scores.TAG / "scores.json"),
                                           examples=results))
    print([(s["kind"], s["key"], s["tick"], s["beforeFilter"]) for s in collect()])


if __name__ == "__main__":
    run()

