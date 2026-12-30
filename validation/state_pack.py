"""Situate reference jumps, large playback errors and nearest-player cues in the match."""
from __future__ import annotations

from common import ratio
import field_play as p
from field_play import require
import field_metrics as m
import field_pack as pack
import change_pack
import display_state as study
import pitch_status as provider

TAG=study.TAG


def performance(items):
    counts=pack.combine(items)
    require(sum(counts[k]for k in study.CLASSES)==counts["over10"] and
            counts["at25"]<=counts["at100"]<=counts["covered"]<=counts["reference"],"status subsets")
    return dict(**counts,coverage=ratio(counts["covered"],counts["reference"]),
                mae=ratio(counts["sumMM"],1000*counts["covered"]),within=ratio(counts["at25"],counts["reference"]))


def location(items):
    counts=pack.combine(items)
    rate=m.agreement({k:counts[k]for k in ("tp","pred","ref","n","other")})
    require(0<=counts["correct"]<=counts["original"]<=rate["ref"]and
            0<=counts["sameTeam"]<=counts["assigned"]<=rate["pred"],"team comparison")
    return dict(**rate,**{k:counts[k]for k in ("original","correct","sameTeam","assigned")},
        originalTeam=ratio(counts["correct"],counts["original"]),shownTeam=ratio(counts["sameTeam"],counts["assigned"]))


def combined(items,selected):
    labels=list(selected)
    def build(parts,keys,agg):
        return {k:agg([q[k]for q in parts])for k in keys}
    return dict(groups={kind:{arm:build([r["groups"][kind][arm]for r in items],labels,performance)for arm in m.ARMS}
                         for kind in m.TARGETS},
                near={arm:build([r["near"][arm]for r in items],study.HEIGHTS,location)for arm in m.ARMS})


def collect(d):
    sig=study.version()
    entries=[study.read(key,h,sig) for key in d["teams"]for h in p.HALVES]
    index={(s["key"],s["half"]):s for s in d["shifts"]}
    d["tails"]=[]
    for item in entries:
        key,h=item["identity"]["key"],item["identity"]["half"]
        q=index[key,h]
        for kind,v in item["switches"].items():
            q["stats"][kind].update(v)
            require(sum(v.values())==q["stats"][kind]["shifts"],"one switch class")
        for hz,v in item["tests"].items():
            d["tails"].extend(dict(game=key,half=h,hz=hz,**r)for r in v["cases"])
    for key,by in d["series"].items():
        chosen=[k for k in d["teams"]if key=="all"or key==k or (key=="dfl"and k!="M3")]
        for hz,z in by.items():
            batch=[r["tests"][hz]for r in entries if r["identity"]["key"] in chosen]
            require(len(batch)==z["periods"],"all status strata")
            got=combined(batch,study.GROUPS)
            z["states"]=got["groups"]
            z["height"]=got["near"]
            for kind in m.TARGETS:
                z["shifts"][kind]=change_pack.stats([q["stats"][kind]for (k,h),q in index.items()if k in chosen])
                for label,v in z["states"][kind].items():
                    base=z["placement"][kind]["common"][label]
                    study.assert_total(v.values(),base,("reference","covered","at25","at100","sumMM"))
                    b=z["outer"][kind]["common"][label]
                    require(sum(t["over10"]for t in v.values())==sum(t["over10"]for t in b.values()),"status sum")
            for label,v in z["height"].items():
                study.assert_total(v.values(),z["nearby"]["common"][label],("tp","ref","pred","other","n"))
    states=[r for k in provider.matches()for r in provider.read(k,provider.version())[0]["halves"]]
    d["status"]=pack.combine([{k:v for k,v in q.items()if k not in ("low","peak")}for q in states])
    require(d["status"]["n"]==d["series"]["dfl"]["10"]["clock"]["frames"]and
            d["status"]["active"]+d["status"]["inactive"]+d["status"]["unknown"]==d["status"]["n"],
            "DFL source times")
    return d


def csv_files(d):
    groups=[]
    height=[]
    for key,by in d["series"].items():
        for hz,z in by.items():
            for kind,methods in z["states"].items():
                for arm,results in methods.items():
                    groups.extend(dict(selection=key,hz=int(hz),kind=kind,method=arm,state=name,**row)
                                  for name,row in results.items())
            for arm,values in z["height"].items():
                height.extend(dict(selection=key,hz=int(hz),method=arm,level=name,**row)
                              for name,row in values.items())
    require(len(groups)==1400 and len(height)==700 and len(d["tails"])>0,"timing CSV populations")
    return {"playback-states.csv":groups,"playback-heights.csv":height,
            "playback-tail.csv":[dict(r,hz=int(r["hz"]))for r in d["tails"]]}


if __name__=="__main__":
    d=collect(change_pack.collect(pack.collect()))
    print(d["status"],d["series"]["all"]["10"]["shifts"])
    print({k:len(v)for k,v in csv_files(d).items()})

