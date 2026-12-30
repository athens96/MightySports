"""Compact, reviewable team summaries and comparable CSV populations."""
from __future__ import annotations

from collections import Counter, defaultdict

from block_inputs import check, VIEWS, SIDES, KINDS, motion
from block_metrics import BLOCKS, TRACK, OPTIONS, METHODS, flat
import block_score as game
import block_field as field
import block_live as live
import block_transfer as cups
import block_limits as limits

TAG = game.TAG
FILES=("block-clock","block-gaps","block-selection","block-field","block-tendencies",
       "block-live","block-windows","block-world")


def totals(games):
    counts=Counter()
    for g in games:
        counts.update(matches=1,seconds=g["timing"]["seen"]["seconds"],size=g["size"],expected=g["expected"],
                      live=g["live"],gaps=len(g["boundaries"]),sequences=g["sequences"],
                      wrong=sum(v["wrong"]for v in g["boundaries"]),missing=sum(v["missing"]for v in g["boundaries"]))
        counts.update(g["passes"])
    check(counts["matches"]==20 and counts["wrong"]+counts["missing"]==counts["expected"]-counts["live"]==881
          and counts["live"]==630230 and counts["total"]==16072 and counts["used"]==15893,"same inputs")
    return dict(counts)


def summarize_team(t):
    keys=("game","team","club","total","truth","sample")
    return {**{k:t[k]for k in keys},
            "shares":{k:{arm:branch["shares"]for arm,branch in stages.items()}for k,stages in t["methods"].items()}}


def summary(g):
    fold=game.fold_for(g["key"])
    check(len(g["training"])==8,"four models in both views")
    return dict(key=g["key"],title=g["title"],coverage=g["passes"],boundaries=g["boundaries"],sides=fold["teams"],
            teams=[summarize_team(t)for t in g["teams"]],fit=game.league.fit_keys(fold),
            train=g["training"],windows={k:rows["windows"] for k,rows in g["timing"].items()})


def verify_windows(games,values):
    for arm in VIEWS:
        z=values[arm]
        n=0
        expected=defaultdict(Counter)
        for game in games:
            for w in game["windows"][arm]:
                n+=w["count"]
                for k in BLOCKS:
                    methods=live.available(k)
                    for row in w[k]:
                        check(len(row)==2+len(methods)*4 and 0<=row[1]<=row[0]<=w["count"]<=300,"window size")
                        for j,method in enumerate(methods):
                            for pos,when in enumerate(("now","hold")):
                                i=2+j*4+2*pos
                                pred,tp=row[i:i+2]
                                check(0<=tp<=min(row[0],pred) and pred<=w["count"], "window match count")
                                expected[k,method,when].update(tp=tp,pred=pred,ref=row[0],ready=row[1])
        check(n==z["seconds"],"seconds in partitions")
        for (k,m,t),v in expected.items():
            r=z["kinds"][k]["methods"][m][t]
            check(all(r[q]==v[q] for q in ("tp","pred","ref")) and
                  (m=="desk" or r["ready"]==v["ready"]),"display totals")


def collect():
    rev=game.version()
    batch=[game.read(k,game.fold_for(k),rev)for k in motion.keys()]
    teams=[r for q in batch for r in q["teams"]]
    compare=field.collect(teams)
    plays={v:live.aggregate([q["timing"][v]for q in batch])for v in VIEWS}
    games=[summary(q)for q in batch]
    verify_windows(games,plays)
    editions={}
    rev=cups.version()
    for y in cups.fixtures.EDITIONS:
        report=cups.read(y,rev)
        editions[str(y)]={k:v for k,v in report.items()if k!="records"}
    return dict(population=totals(batch),games=games,**compare,live=plays,world=editions,limits=limits.read())


def csv_files(d):
    out={n+".csv":[]for n in FILES}
    clock,gaps,choices,estimate,profiles,timing,windows,external=out.values()
    for g in d["games"]:
        game=g["key"]
        gaps.extend(dict(game=game,**p) for p in g["boundaries"])
        for a in g["teams"]:
            for t in TRACK:
                for opt in OPTIONS:
                    n=a["sample"][t][opt]
                    clock.append(dict(game=game,side=a["team"],club=a["club"],source=t,condition=opt,
                                      moments=sum(n),**dict(zip(KINDS,n,strict=True))))
        for v in VIEWS:
            for w in g["windows"][v]:
                for kind in BLOCKS:
                    for side,r in zip(SIDES,w[kind],strict=True):
                        for j,m in enumerate(live.available(kind)):
                            pred,tp,held,correct=r[2+j*4:6+j*4]
                            windows.append(dict(game=game,view=v,half=w["half"],fromFirst=w["elapsed"],
                                     start=w["first"],duration=w["count"],side=side,method=m,kind=kind,
                                     ref=r[0],known=r[1],pred=pred,tp=tp,held=held,heldTP=correct))
    for t,sample in d["choices"].items():
        for arm,aggregate in sample.items():
            for k,p in aggregate["profiles"].items():
                choices.append(dict(scope=t,condition=arm,kind=k,points=aggregate["n"],**flat(p)))
    for t,settings in d["tests"].items():
        for arm,result in settings.items():
            for name,tab in result["points"].items():
                for i,(kind,scores)in enumerate(tab["results"].items()):
                    actual={f"as_{k}":x for k,x in zip(KINDS,tab["matrix"][i],strict=True)}
                    estimate.append(dict(source=t,view=arm,method=name,kind=kind,
                       judged=tab["n"],retained=scores["comparable"]["ref"],held=scores["held"],
                       **scores["all"],whenObserved=scores["comparable"]["recall"],
                       whenObservedF1=scores["comparable"]["f1"],**actual))
            for base in ("truth","sample"):
                for k,variants in result[base].items():
                    for name,row in variants.items():
                        profiles.append(dict(source=t,view=arm,kind=k,reference=base,method=name,**flat(row)))
    for v,records in d["live"].items():
        for k,g in records["kinds"].items():
            for name,history in g["methods"].items():
                for effect,q in history.items():
                    timing.append(dict(view=v,kind=k,method=name,effect=effect,phases=g["phases"],
                        sampled=g["sampled"],visible=g["observed"],**q))
    for year,z in d["world"].items():
        for k,g in z["summary"].items():
            for m,q in g.items():
                external.append(dict(year=year,kind=k,approach=m,passes=z["block"],**flat(q)))
    check({k:len(v)for k,v in out.items()if k!="block-windows.csv"}=={
        "block-clock.csv":400,"block-gaps.csv":16,"block-selection.csv":30,"block-field.csv":80,
        "block-tendencies.csv":168,"block-live.csv":48,"block-world.csv":48},"CSV populations")
    out.update(limits.tables(d["limits"]))
    source=limits.load(limits.path())["fixtures"]
    pieces=[]
    for name,items in source.items():
        for item in items:
            by={}
            for r in item["rows"]:
                label=r["scope"],r["players"],r["choice"]
                if label not in by:
                    by[label]=Counter()
                by[label].update({k:r[k] for k in ("points",*limits.COLS)})
            for (where,n,how),r in by.items():
                pieces.append(dict(dataset=name,game=item["key"],scope=where,players=n,choice=how,**r))
    check(len(pieces)==20*6+128*10, "visibility match counts")
    out["block-games.csv"]=pieces
    return out


if __name__=="__main__":
    data=collect()
    print(data["population"])
    for f,t in csv_files(data).items():
        print(f,len(t))

