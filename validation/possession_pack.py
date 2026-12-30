"""Scorer-vs-annotation audit, with public aggregates at game and player-game resolution."""
from __future__ import annotations

from collections import Counter
from statistics import mean

from probook_box import sum_fields
from probook_source import need
import possession_score as score
import possession_shuffle as shuffle

TAG = score.TAG
AUX = shuffle.TAG
STATES = ("actual", "half", "reverse")
TERMS = ("optimal","fixed","original","changed","agree","originalAgree","changedAgree")
IDS = ("game","day","home","away")


def zeros(rows):
    fields = dict.fromkeys(sorted(set().union(*(r.keys() for r in rows))),0)
    return [dict(fields,**r) for r in rows]


def levels(rows):
    """Only combine rows with the same schema. All counts are additive and integers."""
    fields = rows[0]
    need(all(r.keys()==fields.keys() for r in rows),"uneven schema")
    if all(type(v) is int for v in fields.values()):
        return sum_fields(rows)
    return {k:levels([r[k] for r in rows]) for k in fields}


def aggregate(records, order):
    trials = [levels([order[g["game"]][i] for g in records]) for i in range(shuffle.TRIALS+3)]
    details = {}
    for method in shuffle.METHODS:
        stats = {k: row[method] for k,row in zip(STATES,trials[:3],strict=True)}
        random = [r[method] for r in trials[3:]]
        for tag,func in (("average",mean),("min",min),("max",max)):
            stats[tag] = {k:func(g[k] for g in random) for k in TERMS}
        details[method] = stats
    counts = {k:levels([r[k] for r in records]) for k in ("totals","league","counts","links","help")}
    for method in shuffle.METHODS:
        d = details[method]["actual"]
        reference = counts["links"][method]
        need((d["fixed"],d["agree"])==(reference["links"],reference["all"]),"control totals")
    total = counts["totals"]
    tally = counts["counts"]
    need(total["visible"]==total["free"]+total["field"],"score sum")
    need(tally["direct"]+tally["suffix"]+tally["ties"]+tally["unknown"]==tally["events"],"names sum")
    need(total["attempts"]+total["officialFT"]==counts["league"]["attempts"],"shot volumes")
    return dict(**counts,order=details)


def collect():
    records = sorted(score.read(),key=lambda q:(q["day"],q["game"]))
    order = shuffle.read()
    for kind in ("league","counts","links"):
        def unify(data):
            if all(isinstance(x,int) for r in data for x in r.values()):
                return zeros(data)
            keys = list(data[0])
            need(all(q.keys()==data[0].keys() for q in data),"missing subgroup")
            filled = {k:unify([r[k] for r in data]) for k in keys}
            return [{k:filled[k][i] for k in keys}for i in range(len(data))]
        for r,v in zip(records,unify([q[kind] for q in records]),strict=True):
            r[kind] = v
    groups = {"all":aggregate(records,order)}
    for year in sorted({q["year"]for q in records}):
        groups[year] = aggregate([r for r in records if r["year"]==year],order)
    games = []
    for r in records:
        bundle = aggregate([r],order)
        games.append({**r, "order":bundle["order"]})
    return dict(games=games,groups=groups,trials=shuffle.TRIALS,seed=shuffle.SEED)


def csv_files(pack):
    # Only aggregate information, no play descriptions, event lists or source annotations.
    names = ("scores","checks","people","pairs","gates","cuts","time","passes","order")
    tables = {k:[] for k in names}
    for row in pack["games"]:
        meta = {k:row[k]for k in IDS}
        tables["scores"].append(dict(**meta,**row["totals"],url=row["url"]))
        tables["checks"].append(dict(**meta,**row["counts"],**row["league"]))
        for person in row["players"]:
            tables["people"].append(dict(**meta,**person))
        for method,t in row["links"].items():
            tables["pairs"].append(dict(**meta,method=method,**t))
        for method,block in row["help"].items():
            m = dict(**meta,method=method)
            tables["gates"].append(dict(**m,**block["gate"]))
            for limit,t in block["cuts"].items():
                tables["cuts"].append(dict(**m,seconds=limit,**t))
            for mode,q in block["times"].items():
                for limit,t in q.items():
                    tables["time"].append(dict(**m,move=mode,upperSeconds=limit,**t))
            for kind,t in block["types"].items():
                tables["passes"].append(dict(**m,kind=kind,**t))
    for group,info in list(pack["groups"].items())+[(r["game"],r)for r in pack["games"]]:
        for method,tests in info["order"].items():
            for key,values in tests.items():
                tables["order"].append(dict(scope=group,method=method,test=key,**values))
    return {"possessions-"+k+".csv":v for k,v in tables.items()}


if __name__ == "__main__":
    study = collect()
    print(study["groups"]["all"]["totals"])
    print({name:len(rows) for name,rows in csv_files(study).items()})
