"""Aggregate the held-out simulation and keep comparisons on matched throws."""
from __future__ import annotations

from collections import defaultdict
from itertools import groupby

import numpy as np

from common import HERE, OUT, guard, save, load, file_hash
import diamond_flight as engine
from diamond_pitch import address, companion, measured, CODES, pitch_id

CUTOFF = "2021-07-01"
STAGES = ("early", "late")
RATES = (5, 10, 15, 24, 30, 60)
ARMS = engine.ARMS
RESULT = OUT/"diamond-flight"/"summary.json"


def stats(values):
    arr = np.asarray(values, float)
    if len(arr) == 0:
        return dict(mean=None, p10=None, median=None, p90=None, maximum=None)
    if not np.isfinite(arr).all():
        raise ValueError("non-finite")
    a, b, c = np.percentile(arr, (10, 50, 90))
    return dict(mean=round(float(arr.mean()), 6), p10=round(float(a), 6), median=round(float(b), 6),
                p90=round(float(c), 6), maximum=round(float(arr.max()), 6))


def earlier_days(rows, minimum=15):
    changes = defaultdict(list)
    for _, group in groupby(rows, key=lambda r: r["date"]):
        today = list(group)
        for r in today:
            key = r["pitcher"], r["code"]
            old = changes[key]
            if len(old) >= minimum:
                r["history"] = len(old)
                r["personal"] = r["axis"] - np.mean(old, axis=0)
            else:
                r["history"] = 0
        for r in today:
            changes[(r["pitcher"], r["code"])].append(r["axis"])
    return rows


def err(rows, arm):
    return np.array([r[arm] for r in rows], dtype=float).reshape(-1, 2)


def distances(rows, arm):
    return np.linalg.norm(err(rows, arm), axis=1)


def record(rows, arm, base="catalog", **groups):
    diff = err(rows, arm)
    cm = distances(rows, arm)
    other = distances(rows, base)
    game = {}
    for g, row in groupby(rows, key=lambda r: r["game"]):
        batch = list(row)
        if g in game:
            raise ValueError("non-contiguous game")
        game[g] = np.median(distances(batch, arm)) - np.median(distances(batch, base))
    return dict(groups, arm=arm, against=base, sample=len(rows), games=len(game),
                pitchers=len({r["pitcher"] for r in rows}), **stats(cm),
                close5=int((cm<=5).sum()), close10=int((cm<=10).sum()), close20=int((cm<=20).sum()),
                x=round(float(diff[:,0].mean()), 6) if rows else None,
                z=round(float(diff[:,1].mean()), 6) if rows else None,
                closer=int((cm<other).sum()), equal=int((cm==other).sum()),
                better=sum(int(v<0) for v in game.values()))


def diagnostic(bucket, **groups):
    values = np.array([r["ms"] for r in bucket])
    freq = []
    for hz in RATES:
        seconds = values*hz/1000
        # For effectively continuous flight durations, random phase has either floor or ceil observations.
        low, high = np.floor(seconds), np.ceil(seconds)
        freq.append(dict(hz=hz, low=int(low.min()), high=int(high.max()), below3=int((low<3).sum()),
                         below5=int((low<5).sum()), guaranteed=int(np.median(low)),
                         expected=round(float(seconds.mean()), 4)))
    return dict(groups, sample=len(bucket), games=len({r["game"] for r in bucket}),
                modeled=sum(r["modeled"] for r in bucket), kind=sum(r["kind"] for r in bucket),
                duration=stats(values), internal=stats([r["consistency"] for r in bucket]),
                observations=freq)


def group_rows(records):
    data, rows = [], []
    converged = defaultdict(list)
    for seq, (r, p) in enumerate(records):
        check, seconds = engine.companion_check(r)
        target = engine.reference(r)
        game = address(r)[0]
        p_id, code, _ = pitch_id(r)
        stage = "early" if r["game_date"] < CUTOFF else "late"
        fact = dict(hand=r["p_throws"], date=r["game_date"], pitcher=p_id,
                    game=game, stage=stage, code=code, away=r["away_team"])
        scale = engine.DU
        data.append(dict(fact, ms=seconds*1000, kind=code in CODES, modeled=measured(r),
                         consistency=float(np.linalg.norm(target-check))*scale))
        if not p:
            if measured(r):
                raise ValueError("lost launch")
            continue
        if not measured(r) or set(p) != set(ARMS):
            raise ValueError("throw eligibility")
        item = dict(fact)
        for arm, result in p.items():
            item[arm] = (np.asarray(result[0])-target)*scale
            if seq%300 == 0:
                if len(result) != 4:
                    raise ValueError("missing resolution check")
                converged[arm].append(result[2:])
        rows.append(item)
    return data, earlier_days(rows), converged


def version():
    study = guard("diamond-flight", [HERE/"diamond_results.py", HERE/"DIAMOND_FLIGHT.md"])
    return dict(model=engine.model_tag(), simulation=file_hash(OUT/"diamond-throws.json"), comparison=study)


def calculate():
    data, rows, checks = group_rows(engine.check(companion()))
    if len(data) != 23576 or set(checks) != set(ARMS):
        raise ValueError("incomplete fixture")
    coverage, summary, games, numerical = [], [], [], []
    for arm in ARMS:
        numerical.append(dict(arm=arm, n=len(checks[arm]), delta=stats([v[0] for v in checks[arm]]),
                               ms=stats([v[1] for v in checks[arm]])))
    for stage in ("all", *STAGES):
        sub = [r for r in rows if stage in ("all", r["stage"])]
        base = [r for r in data if stage in ("all", r["stage"])]
        if len(sub) != sum(r["modeled"] for r in base):
            raise ValueError("denominator")
        for label in ("all", *CODES, "other"):
            for hand in ("all", "L", "R"):
                def match(r):
                    return (hand in ("all", r["hand"]) and
                            (label in ("all", r["code"]) or (label=="other" and r["code"] not in CODES)))
                cells = [r for r in base if match(r)]
                if cells:
                    coverage.append(diagnostic(cells, stage=stage, code=label, hand=hand))
                chosen = [r for r in sub if match(r)]
                if not chosen:
                    continue
                for name in ARMS:
                    summary.append(record(chosen, name, stage=stage, code=label, hand=hand, history=False))
                personal = [r for r in chosen if r["history"]]
                if personal:
                    for arm in ("axis", "personal"):
                        summary.append(record(personal, arm, "axis", stage=stage, code=label,
                                              hand=hand, history=True))
    for game, group in groupby(data, key=lambda r:r["game"]):
        items=list(group)
        row=items[0]
        segment=[r for r in rows if r["game"]==game]
        for arm in (*ARMS, "personal"):
            selection=[r for r in segment if r["history"]] if arm=="personal" else segment
            games.append(record(selection, arm, "axis" if arm=="personal" else "catalog",
                          game=game, date=row["date"], away=row["away"], stage=row["stage"],
                          history=arm=="personal", total=len(items)))
    if len(games) != 81*5 or sum(r["total"] for r in games if r["arm"]=="bare") != len(data):
        raise ValueError("pitch coverage")
    return dict(summary=summary, coverage=coverage, games=games, numerical=numerical)


def read():
    pack = load(RESULT)
    if pack["source"] != version():
        raise ValueError("simulation changed")
    return pack["results"]


if __name__ == "__main__":
    stats_out = calculate()
    save(RESULT, dict(source=version(), results=stats_out))
    print(stats_out["coverage"][0])
    for entry in stats_out["summary"]:
        if entry["stage"]=="late" and entry["hand"]==entry["code"]=="all":
            print(entry)
