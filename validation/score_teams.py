"""From camera-local boxes to team measurements. Not a match-level tactical label."""
from __future__ import annotations
from collections import Counter

import numpy as np

from common import CACHE,HERE,OUT,load,save,guard,rates
from matchers import assign
from aerial_sensor import setup,TYPES
import aerial_train as detector
import aerial_reference as truth
import aerial_frames as frames
import camera_team as assignment

TAG="camera-width"
VOTES={"vote":33,"strong":48}
AXES=("width","length","center")
MODES={f"{k}_{v}":(k,t) for k in detector.VARIANTS for v,t in VOTES.items()}
LIMIT=2.
REQUIRED=7
COUNT=11
LAG=5


def field(cam):
    projection,_=setup(TYPES[cam])
    anchor=np.array([.5,.5 if cam=="top_view" else 1.])
    def points(boxes):
        b=np.asarray(boxes,float)
        valid=detector.metrics.valid(b)
        return projection(np.where(valid[...,None],b[...,:2]+b[...,2:4]*anchor,np.nan))
    return points


def geometry(xy):
    return dict(n=int(len(xy)),width=float(np.ptp(xy[:,1])),length=float(np.ptp(xy[:,0])),
                center=xy.mean(axis=0).tolist())


def snapshot(xy,labels,at_least):
    out=[]
    n=0
    for side in (0,1):
        pos=xy[(labels==side)&np.isfinite(xy).all(axis=1)]
        out.append(geometry(pos)if len(pos)>=at_least else None)
        n+=len(pos)
    return out,n


def ground(row,project):
    spec=load(OUT/truth.TAG/(row["seq"]+".json"))
    labels=np.asarray(spec["index"][:22])//11
    assert labels.tolist()==[0]*COUNT+[1]*COUNT
    boxes,times=truth.matrices(row)
    ids=frames.indices(row)[1]
    xy=project(boxes[ids,:22])
    return xy,labels,ids,times[ids]


def neutral(cam,project):
    profiles=[[],[]]
    seq=[]
    for row in frames.source_list(["learn"]):
        if row["camera"]!=cam:
            continue
        seq.append(row["seq"])
        xy,labels,_,_=ground(row,project)
        for pts in xy:
            sides,_=snapshot(pts,labels,COUNT)
            for side,stats in enumerate(sides):
                if stats is not None:
                    profiles[side].append(stats)
    meta=load(CACHE/assignment.TAG/(cam+".json"))
    assert seq==meta["fit"]
    return [dict(samples=len(items),**{label:np.median([q[label]for q in items],axis=0).tolist()
                       for label in AXES}) for items in profiles]


def choose(votes,threshold):
    if not 32<threshold<=64 or np.any((votes<0)|(votes>64)):
        raise ValueError("invalid votes")
    return np.where(votes>=threshold,0,np.where(64-votes>=threshold,1,-1))


def connect(ref,truths,estimate,teams):
    eligible=np.isfinite(ref).all(axis=1)
    xy=ref[eligible]
    labels=truths[eligible]
    if len(estimate)!=len(teams)or not np.isfinite(estimate).all():
        raise ValueError("unprojectable estimates")
    diff=np.linalg.norm(estimate[:,None]-xy[None],axis=2)
    within=diff<=LIMIT
    known=teams>=0
    same=teams[:,None]==labels[None]
    pairs=assign(np.where(within,diff,np.inf))
    valid=assign(np.where(within & same,diff,np.inf))
    return dict(ref=len(xy),pred=len(estimate),placed=len(pairs),
        tagged=int(known.sum()),placedTagged=sum(int(known[i])for i,j in pairs),
        labelled=sum(int(same[i,j]) for i,j in pairs), joint=len(valid))


def comparisons(gold,prediction,baseline):
    if gold is None or prediction is None:
        return None
    diff={}
    for label,x in (("actual",prediction),("prior",baseline)):
        diff[label]={k:(float(np.linalg.norm(np.subtract(x[k],gold[k]))) if k=="center" else x[k]-gold[k])
                     for k in AXES}
    return diff


def pair_time(first,last):
    changes=[]
    for side in (0,1):
        g,f=first["truth"][side],last["truth"][side]
        x,y=first["estimate"][side],last["estimate"][side]
        if g is None or f is None or abs(f["width"]-g["width"])<5:
            continue
        delta=f["width"]-g["width"]
        valid=x is not None and y is not None
        estimate=y["width"]-x["width"] if valid else None
        changes.append(dict(side=side,delta=delta,estimate=estimate,correct=valid and estimate*delta>0))
    return changes


def evaluate(meta,project,baseline,det,tag):
    xy,labels,ids,times=ground(meta,project)
    series={k:[] for k in MODES}
    for step,(t,us,points,d,q)in enumerate(zip(ids,times,xy,det,tag,strict=True)):
        if not t==d["i"]==q["i"]:
            raise ValueError("different timestamps")
        reference,n=snapshot(points,labels,COUNT)
        for mode,(name,threshold)in MODES.items():
            boxes=np.asarray(d[name]["people"],float).reshape(-1,5)[:,:4]
            if not detector.metrics.valid(boxes).all():
                raise ValueError("invalid detections")
            observations=project(boxes)
            sides=choose(np.asarray(q[name],int),threshold)
            link=connect(points,labels,observations,sides)
            measures,count=snapshot(observations,sides,REQUIRED)
            if link["ref"]!=n or link["tagged"]!=count:
                raise ValueError("denominator mismatch")
            errors=[comparisons(*args)for args in zip(reference,measures,baseline,strict=True)]
            row=dict(i=int(t),pts=int(us),link=link,truth=reference,estimate=measures,errors=errors)
            row["changes"]=pair_time(series[mode][step-LAG],row)if step>=LAG else []
            series[mode].append(row)
    return dict(key=meta["seq"],camera=meta["camera"],split=meta["split"],baseline=baseline,series=series)


def describe(values):
    if not values:
        return dict(n=0,median=None,p90=None,mae=None,bias=None,ok=0)
    x=np.asarray(values,float)
    absolute=np.abs(x)
    return dict(n=len(x),median=float(np.median(absolute)),p90=float(np.percentile(absolute,90)),
                mae=float(absolute.mean()),bias=float(x.mean()),ok=int(np.count_nonzero(absolute<=5.)))


def aggregate(rows):
    totals=Counter()
    for r in rows:
        totals.update(r["link"])
    n=sum(q is not None for r in rows for q in r["truth"])
    measured=[q for r in rows for q in r["errors"]if q is not None]
    gt=[q for r in rows for q in r["changes"]]
    changes=dict(n=len(gt),usable=sum(q["estimate"]is not None for q in gt),hit=sum(q["correct"]for q in gt))
    errors={method:{k:describe([e[method][k] for e in measured])for k in AXES}for method in ("actual","prior")}
    counts=Counter(x["n"]for r in rows for x,ref in zip(r["estimate"],r["truth"])if x and ref)
    if len(measured)!=sum(counts.values()) or changes["hit"]>changes["usable"]:
        raise ValueError("unmatched measurements")
    return dict(frames=len(rows),allSides=2*len(rows),eligible=n,measured=len(measured),
        extra=sum(v for k,v in counts.items()if k>11),eleven=counts[11],changes=changes,errors=errors,
        link=dict(totals),location=rates(totals["placed"],totals["pred"],totals["ref"]),
        joint=rates(totals["joint"],totals["tagged"],totals["ref"]))


def read_predictions(row,version,stamp):
    k=row["seq"]
    d,v=(load(CACHE/tag/"predictions"/(k+".json"))for tag in (detector.TAG,assignment.TAG))
    if d["key"]!=k or v["key"]!=k or d["version"]!=stamp or v["version"]!=version:
        raise ValueError("stale inputs")
    return d["frames"],v["frames"]


def main():
    guard(TAG,[HERE/k for k in ("score_teams.py","camera_team.py","TEAM_WIDTH.md","aerial_sensor.py",
                                 "aerial_train.py","aerial_reference.py","matchers.py","cell_metrics.py")])
    version,stamp=assignment.signature(),detector.signature()
    inputs=[(row,read_predictions(row,version,stamp))for row in frames.source_list()]
    if len(inputs)!=38:
        raise ValueError("incomplete files")
    for cam in detector.VIEWS:
        p=field(cam)
        baseline=neutral(cam,p)
        for row,(d,v)in inputs:
            if row["camera"]!=cam:
                continue
            q=evaluate(row,p,baseline,d,v)
            save(OUT/TAG/(q["key"]+".json"),q)
            r=aggregate(q["series"]["motion_vote"])
            print(q["key"],r["joint"]["tp"],r["measured"],r["errors"]["actual"]["width"]["mae"],flush=True)
    assert version==assignment.signature()and stamp==detector.signature()


if __name__=="__main__":
    main()

