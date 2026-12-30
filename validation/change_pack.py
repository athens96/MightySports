"""Combine disjoint position subsets without deleting rare source displacements."""
from __future__ import annotations

from common import ratio
import field_changes as change
import field_play as p
from field_play import require
import field_metrics as m
import field_pack as pack

TAG=change.TAG


def stats(rows):
    counts=pack.combine([{k:v for k,v in row.items()if k!="peak"}for row in rows])
    return dict(**counts,peak=max((q["peak"]for q in rows if q["peak"]is not None),default=None))


def group(records,full):
    out={}
    for zone in change.DISTANCES:
        z=pack.combine(q[zone]for q in records)
        z.update(mae=ratio(z["sumMM"],z["covered"]*1000),coverage=ratio(z["covered"],z["reference"]),
                 outside=z["covered"]-z["at100"])
        require(0<=z["over10"]<=z["outside"]<=z["covered"]<=z["reference"],"outer distances")
        out[zone]=z
    for key in ("reference","covered","at25","at100","sumMM"):
        require(abs(sum(q[key]for q in out.values())-full[key])<.001,"match published position sums")
    return out


def collect(d):
    rev=change.version()
    teams=list(d["teams"])
    games=[change.read(k,h,rev)for k in teams for h in p.HALVES]
    d["shifts"]=[{k:r[k]for k in ("key","half","verified","stats","items")}for r in games]
    for key,s in d["series"].items():
        rows=[q for q in games if key=="all"or (key=="dfl"and q["key"]!="M3")or key==q["key"]]
        for hz,t in s.items():
            require(t["periods"]==len(rows),"same periods")
            t["verified"]=sum(q["verified"]for q in rows)
            t["shifts"]={}
            t["outer"]={}
            for kind in m.TARGETS:
                t["shifts"][kind]=stats([q["stats"][kind] for q in rows])
                t["outer"][kind]={}
                for z in change.SCOPES:
                    block={}
                    for arm in m.ARMS:
                        parts=[r["splits"][hz][kind][z][arm]for r in rows]
                        block[arm]=group(parts,t["placement"][kind][z][arm])
                    t["outer"][kind][z]=block
    return d


def csv_files(d):
    records=[]
    cases=[]
    split=[]
    for r in d["shifts"]:
        base=dict(game=r["key"],half=r["half"])
        for kind,v in r["stats"].items():
            records.append(dict(**base,kind=kind,**v))
        for entry in r["items"]:
            cases.append(dict(**base,**entry))
    for key,by in d["series"].items():
        for hz,q in by.items():
            for kind,g in q["outer"].items():
                for scope,methods in g.items():
                    for method,div in methods.items():
                        for subset,row in div.items():
                            split.append(dict(selection=key,hz=int(hz),kind=kind,scope=scope,method=method,
                                               subset=subset,**row))
    require(len(records)==32 and sum(r["shifts"]for r in records)==len(cases)and len(split)==2240,
            "shift CSV populations")
    return {"playback-changes.csv":records,"playback-source-flags.csv":cases,"playback-outliers.csv":split}


if __name__=="__main__":
    d=collect(pack.collect())
    t=d["series"]["all"]["10"]
    print(t["verified"],t["shifts"])
    for k,v in csv_files(d).items():
        print(k,len(v))

