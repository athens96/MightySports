"""Ordered, one-use matching of predicted formation changes to same-team records."""
from __future__ import annotations
from functools import lru_cache
from moment_source import require

LIMIT = 120_000
LEVELS = ("time","target","both")


def pair(gold, calls, level, swapped=False):
    require(level in LEVELS,"unknown level")
    selected = []
    for team in (0,1):
        for period in range(1,5):
            labels = [(i,r) for i,r in enumerate(gold) if r["team"]==team and r["period"]==period]
            alerts = [(i,r) for i,r in enumerate(calls) if r["team"]==(1-team if swapped else team)
                      and r["period"]==period]
            if not labels or not alerts:
                continue

            @lru_cache(None)
            def best(i,j):
                if i==len(labels) or j==len(alerts):
                    return 0,0,()
                expect, found = labels[i][1],alerts[j][1]
                score = [best(i+1,j),best(i,j+1)]
                delta = found["ms"] - expect["ms"]
                if (expect["id"] <= found["id"] and 0<=delta<=LIMIT and
                    (level=="time" or expect["after"]==found["after"]) and
                    (level!="both" or expect["before"]==found["before"])):
                    count, gap, values = best(i+1,j+1)
                    score.append((count+1,gap-delta,((labels[i][0],alerts[j][0],delta),)+values))
                return max(score,key=lambda e:e[:2])
            selected.extend(best(0,0)[2])
            best.cache_clear()
    require(len(selected)==len({q[0] for q in selected})==len({q[1] for q in selected}),"duplicate match")
    return sorted(selected)


def summarize(raw, events):
    target = [q for q in raw["shifts"] if q["before"]!=q["after"]]
    matched = {k: pair(target,events,k) for k in LEVELS}
    require(len(matched["both"])<=len(matched["target"])<=len(matched["time"]), "nested counts")
    return dict(ref=len(target), pred=len(events), swapped=len(pair(target,events,"target",True)),
                delay=[d for i,j,d in matched["target"]], **{k:len(v) for k,v in matched.items()})

