"""Link published action clocks, visual roles, ball proposals and set-piece comparisons."""
from __future__ import annotations

from collections import Counter

from common import load
import snframe_clock as clock
import snframe_score as screen
from snframe_score import require,index
import wall_fit as fit
import wall_compare as still
import wall_transfer as film

CHECKS=((index.TAG,1),(clock.TAG,1))
PHOTOS=((screen.TAG,3),(fit.TAG,1),(still.TAG,2),(film.TAG,1))


def sources():
    rev=index.version()
    data=load(index.REPORT)
    require(data["signature"]==index.signature(rev),"same image identities")
    clips=clock.read()
    shifts=[]
    for win in clock.WINDOWS:
        q=[r for r in clips["rows"]if r["window"]==win]
        counters={k:sum(p[k]for p in q)for k in ("n","matched","unique","multiple","possibilities")}
        shifts.append(dict(window=win,best=max(r["best"]for r in q),**counters))
        require(len(q)==9 and counters["n"]==164,"all anchor checks")
    counts=Counter()
    for d in data["rows"]:counts.update({k:v for k,v in d.items()if isinstance(v,int)})
    full=data["original"]
    require(counts["n"]==22816 and counts["games"]==399 and full["frames"]==33986
          and full["frames"]==sum(x["same"]for x in clips["photos"].values()),"same labels and clocks")
    return dict(links=data["rows"],counts=dict(counts),actions=full["actions"],replays=full["replays"],
                originals=full["games"],shifts=shifts,clockGroups=clips["rows"],games=clips["games"],
                events=clips["events"],photos=[dict(image=k,**v)for k,v in clips["photos"].items()],
                distinct=clips["distinct"],scope=fit.check_identity())


def collect(source):
    locked=fit.read()
    require(source["scope"]==locked["separation"],"sample counts remain fixed")
    runs=load(screen.run.CHECK)["parts"]
    ordered=[]
    for part,expected in index.cam.GROUPS.items():
        q=screen.read(part,screen.version())
        total=next(s["stats"]for s in q if s["dimension"]=="total")
        require(total["images"]==runs[part]["exact"]==expected[0]and
                total["mapped"]==runs[part]["mapped"],"exact camera parity")
        ordered.extend(dict(part=part,dimension=x["dimension"],group=x["group"],**x["stats"])for x in q)
    model=[]
    folds=[]
    for arm,targets in locked["arms"].items():
        for kind,stage in targets.items():
            model.append(dict(model=arm,kind=kind,**stage["point"],**stage["training"]))
            folds.extend(dict(model=arm,kind=kind,held=j+1,**s)for j,s in enumerate(stage["folds"]))
    snapshots=[still.read(p)for p in still.PARTS]
    evidence=film.read()
    report=dict(source,**{key:[v for doc in snapshots for v in doc[key]]
        for key in ("rows","status","bounds","confusion")},byGame=[v for doc in snapshots for v in doc["games"]],
        training=model,folds=folds,measurements=ordered,video=evidence["rows"],videoGames=evidence["pairs"])
    for p in still.PARTS:
        approx=next(x for x in report["links"]if x["part"]==x["origin"]==p)
        for entry in report["rows"]:
            if entry["part"]!=p or entry["source"]!="all":continue
            require(entry["n"]==approx["n"],"same subset")
            if entry["kind"]=="wall":
                require(entry["ref"]==approx["walls"] and entry["photos"]==approx["marked"],"same wall targets")
    return report


def csv_files(d):
    assets={"photo-mapping.csv":d["links"],"photo-action-clocks.csv":d["photos"],
            "photo-film-clocks.csv":d["clockGroups"]}
    if "measurements"in d:
        assets.update({"photo-people-ball.csv":d["measurements"],"photo-selection.csv":d["training"],
          "photo-folds.csv":d["folds"],"photo-detection.csv":d["rows"],"photo-conditions.csv":d["status"],
          "photo-event-types.csv":d["confusion"],"photo-per-game.csv":d["byGame"],
          "photo-paired.csv":d["bounds"],"photo-transfer.csv":d["video"],
          "photo-transfer-games.csv":d["videoGames"]})
    return assets


if __name__=="__main__":
    data=collect(sources())
    print({name:len(x)for name,x in csv_files(data).items()})

