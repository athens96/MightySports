"""Aggregate only same-half comparisons. Do not publish provider event rows."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import load, summarize
import counter_board as board
import counter_score as c
from feeds import BASE
import phase_overlap as phase

TAG=c.TAG
ARMS=board.ARMS
TOTALS={"counter":296,"direct":677,"high":1196,"low":1623,"mid":2880}


def fields(data,names):
    return {k:sum(row[k]for row in data) for k in names}


def summaries(items):
    total=summarize(items)
    total["games"]=sum(q["tp"]>0 for q in items)
    return total


def paired(x,y,draws):
    a,b=(np.asarray(q,dtype=np.int32)for q in (x,y))
    if np.any(a[:,2]!=b[:,2]) or len(draws[0])!=len(x):
        raise ValueError("unpaired games")
    sides=[]
    for q in (a,b):
        r=q[draws].sum(axis=1)
        sides.append(r[:,0]/np.maximum(r[:,2],1))
        if np.any(r[:,2]==0):
            raise ValueError("cannot quantify paired overlap")
    diff=sides[1]-sides[0]
    return dict(interval=np.quantile(diff,[.025,.975]).round(7).tolist(),
                gain=int(np.sum(b[:,0]>a[:,0])),loss=int(np.sum(b[:,0]<a[:,0])))


def cases(ordered,labels,outcome):
    cases=[e for q in ordered for e in q["cases"]]
    if [(g,r["index"]) for g,r in labels]!=[(i,e[0]) for i,q in enumerate(ordered) for e in q["cases"]]:
        raise ValueError("phase identity changed")
    stages={s:sum(e[1]>i for e in cases) for i,s in enumerate(c.GATES)}
    if stages!=fields([q["gates"]for q in ordered],c.GATES) or len(cases)!=outcome["ref"]:
        raise ValueError("case count")
    disjoint=Counter()
    timing=[]
    compact={}
    marker=[]
    for e,(_,label) in zip(cases,labels,strict=True):
        _,_,first,qualified,top,when=e
        for stamp in (first,qualified,top,when):
            if stamp is not None and not label["start"]<=stamp<label["end"]:
                raise ValueError("timing outside reference")
        if first is not None and qualified is not None and first>qualified:
            raise ValueError("reversed evidence")
        marker.append(when is not None)
        bucket=compact.setdefault(label["phase"],Counter())
        bucket.update(dict(n=1,qualified=int(first is not None),shown=int(when is not None)))
        if when is not None:
            timing.append(when-label["start"])
        elif first is not None:
            disjoint["eligibleOnly"]+=1
    if len(timing)!=outcome["tp"] or disjoint["eligibleOnly"]!=stages["eligible"]-outcome["tp"]:
        raise ValueError("wrong stage")
    return dict(gates=stages,sub={s:dict(v)for s,v in compact.items()},
                median=round(float(np.median(timing))*.1,3) if timing else None),np.asarray(marker)


def inside_counts(r):
    v=r["ranks"]["only"]["scores"]["inside"]
    return [v[k] for k in ("tp","pred","ref")]


def pool(data,labels,prior,draws):
    ranks={}
    for name in c.RANKS:
        rows=[r["ranks"][name] for r in data]
        stats={mode:summaries([q["scores"][mode] for q in rows]) for mode in c.TIMES}
        ranks[name]=dict(**fields(rows,("one","duration")),**stats)
    selected=ranks["only"]["inside"]
    per_game=[inside_counts(r) for r in data]
    extra,universe=cases(data,labels,selected)
    base,base_mask=prior if prior is not None else (per_game,universe)
    estimate=paired(base,per_game,draws)
    joint=dict(both=int(np.sum(base_mask&universe)),old=int(np.sum(base_mask&~universe)),
               new=int(np.sum(~base_mask&universe)),neither=int(np.sum(~base_mask&~universe)))
    if sum(joint.values())!=len(labels) or joint["both"]+joint["new"]!=selected["tp"] or joint["old"]+joint["both"]!=sum(v[0]for v in base):
        raise ValueError("paired phases lost")
    return dict(**extra,ranks=ranks,compare={**estimate,**joint},games=per_game),(per_game,universe)


def collect():
    keys=board.keys()
    rev=c.version()
    if len(keys)!=20:
        raise ValueError("unexpected sample")
    source=[phase.labels(k,load(BASE/f"{k}.json")) for k in keys]
    labels={k:[(i,r)for i,rows in enumerate(source)for r in rows if r["kind"]==k]for k in c.KINDS}
    if {k:len(v) for k,v in labels.items()}!=TOTALS:
        raise ValueError("new reference set")
    draws=np.random.default_rng(69671).integers(0,len(keys),size=(10000,len(keys)))
    reference={}
    samples={}
    arms={}
    for arm in ARMS:
        rows=[c.checked(k,arm,rev)for k in keys]
        summary=fields(rows,("frames","checks","verified","owners","passes","turnovers"))
        cells={}
        for clock in rows[0]["cells"]:
            q=[r["cells"][clock]for r in rows]
            moments=[v["timestamps"]for v in q]
            if moments!=samples.setdefault(clock,moments):
                raise ValueError("different clocks across arms")
            detail={}
            for k in c.KINDS:
                selected=[v["detail"][k]for v in q]
                detail[k],pair=pool(selected,labels[k],reference.get(k),draws)
                if not k in reference:
                    if arm!="native" or clock!="1":
                        raise ValueError("reference must be 10Hz with whole second samples")
                    reference[k]=pair
            cells[clock]=dict(timestamps=sum(moments),assessed=sum(v["assessed"]for v in q),detail=detail)
        if cells[str(rows[0]["hz"])]["timestamps"]!=summary["frames"]:
            raise ValueError("unexpected partial bins")
        arms[arm]=dict(**summary,cells=cells)
    if sum(q["verified"] for q in arms.values())!=2*2*arms["native"]["cells"]["1"]["timestamps"]:
        raise ValueError("reference not verified")
    return dict(keys=keys,gates=c.GATES,arms=arms,checks=sum(q["checks"]for q in arms.values()),
                verified=sum(q["verified"]for q in arms.values()))


def export():
    rev=c.version()
    for key in board.keys():
        for arm in ARMS:
            q=c.checked(key,arm,rev)
            for clock,v in q["cells"].items():
                for kind,row in v["detail"].items():
                    parts={}
                    for level,r in row["ranks"].items():
                        parts[level+"_starts"]=r["scores"]["inside"]["pred"]
                        parts[level+"_single_tick"]=r["one"]
                        parts[level+"_duration_ticks"]=r["duration"]
                        for t in c.TIMES:
                            parts[level+"_"+t]=r["scores"][t]["tp"]
                    yield dict(match=key,input=arm,hz=q["hz"],sample_hz=clock,style=kind,timestamps=v["timestamps"],
                               team_checks=v["assessed"],external=row["ranks"]["only"]["scores"]["inside"]["ref"],
                               **row["gates"],**parts)


if __name__=="__main__":
    result=collect()
    if len(list(export()))!=1700:
        raise ValueError("incomplete tactical export")
    for name,arm in result["arms"].items():
        for clock,cell in arm["cells"].items():
            print(name,clock,*(c["gates"]["onset"]for c in cell["detail"].values()))

