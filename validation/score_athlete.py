"""Post-run metrics: distance, team, source player ID and team dimensions, per clip."""
from __future__ import annotations
from itertools import combinations
import time

import numpy as np
from scipy.optimize import linear_sum_assignment
from numpy.lib.stride_tricks import sliding_window_view

from common import OUT,HERE,load,save,guard,rates
from matchers import assign
import athlete_track as track
from athlete_video import HZ,N,source as frames
import aerial_reference as reference
import score_teams as geometry

TAG="camera-link"
DURATIONS=(1,2,5)
MEASURES=("width","length","center")


def match(items,points,truth):
    observed=np.asarray(items,float).reshape(-1,5)
    xy=observed[:,2:4]
    team=observed[:,1].astype(int)
    valid=np.flatnonzero(np.isfinite(points).all(axis=1))
    d=np.linalg.norm(xy[:,None]-points[None,valid],axis=2)
    ok=(d<=2.)&(team[:,None]==truth[None,valid])
    linked=assign(np.where(ok,d,np.inf))
    series=np.full(len(points),-2,np.int32)
    series[valid]=-1
    error=np.zeros(len(observed),int)-1
    for a,b in linked:
        series[valid[b]]=int(observed[a,0])
        error[a]=int(valid[b])
    assert len(set(series[series>=0]))==len(linked)
    stats,n=geometry.snapshot(xy,team,geometry.REQUIRED)
    return series,stats,error,dict(tp=len(linked),ref=len(valid),pred=len(observed),unknown=len(observed)-n,
        projected=int(np.count_nonzero(observed[:,4])),projectedHits=sum(int(observed[i,4])for i,j in linked))


def identity(series):
    times,players=np.nonzero(series>=0)
    if not len(times):
        return 0
    matches=series[times,players]
    _,labels=np.unique(matches,return_inverse=True)
    matrix=np.zeros((series.shape[1],int(labels.max())+1),np.int32)
    np.add.at(matrix,(players,labels),1)
    a,b=linear_sum_assignment(matrix,maximize=True)
    return int(matrix[a,b].sum())


def windows(data,duration):
    slices=sliding_window_view(data,duration*HZ+1,axis=0)
    ok=(slices>=-1).all(2)
    ends=ok&(slices[:,:,0]>=0)&(slices[:,:,-1]>=0)
    same=ends&(slices[:,:,0]==slices[:,:,-1])
    good=same&(slices==slices[:,:,:1]).all(2)
    stats=dict(eligible=int(ok.sum()),ends=int(ends.sum()),same=int(same.sum()),full=int(good.sum()))
    assert stats["full"]<=stats["same"]<=stats["ends"]<=stats["eligible"]
    return stats,good


def assess(data,ground,labels,mode):
    linked=[]
    overlays=[]
    rows=[]
    totals=[]
    for d,points in zip(data,ground,strict=True):
        row,stats,matched,s=match(d[mode],points,labels)
        ref,_=geometry.snapshot(points,labels,11)
        errors=[]
        for g,p in zip(ref,stats,strict=True):
            if g is None or p is None:
                errors.append(None)
            else:
                errors.append([p["width"]-g["width"],p["length"]-g["length"],
                               float(np.linalg.norm(np.subtract(p["center"],g["center"])))])
        record=dict(truth=ref,estimate=stats,errors=errors)
        record["changes"]=geometry.pair_time(rows[-5*HZ],record)if len(rows)>=5*HZ else []
        rows.append(record)
        overlays.append([int(i>=0)for i in matched])
        linked.append(row)
        totals.append(s)
    ids=np.stack(linked)
    n={k:sum(v[k]for v in totals)for k in totals[0]}
    assert n["tp"]==int((ids>=0).sum())and n["ref"]==int((ids>=-1).sum())
    n["id"]=identity(ids)
    n["tracks"]=len({p[0]for q in data for p in q[mode]})
    n["switch"]=int(((ids[1:]!=ids[:-1]) & (ids[1:]>=0)&(ids[:-1]>=0)).sum())
    n["neighbors"]=int(((ids[1:]>=0)&(ids[:-1]>=0)).sum())
    assert 0<=n["id"]<=n["tp"]and n["projectedHits"]<=min(n["tp"],n["projected"])
    results={}
    flags={}
    for duration in DURATIONS:
        stats,good=windows(ids,duration)
        results[str(duration)]=stats
        flags[duration]=good
    return dict(counts=n,windows=results,frames=rows,detected=[q["tp"]for q in totals]),flags,overlays


def check_prior(meta,scores):
    prior=load(OUT/geometry.TAG/(meta["seq"]+".json"))["series"]["motion_vote"]
    same=scores["motion"]
    for t,r in enumerate(prior):
        row=same["frames"][3+t*6]
        assert row["truth"]==r["truth"] and row["estimate"]==r["estimate"]
        assert same["detected"][3+t*6]==r["link"]["joint"]
        assert row["changes"]==r["changes"]
    assert same["frames"]==scores["previous"]["frames"]
    assert same["detected"]==scores["previous"]["detected"]
    a,b=(scores[k]["counts"]for k in ("previous","motion"))
    assert all(a[k]==b[k]for k in ("ref","pred","tp","unknown"))
    for h in DURATIONS:
        assert len({v["windows"][str(h)]["eligible"]for v in scores.values()})==1


def pair_windows(flags):
    out={}
    for left,right in combinations(track.ARMS,2):
        info={}
        for h in DURATIONS:
            x,y=(flags[k][h]for k in (left,right))
            info[str(h)]=dict(both=int((x&y).sum()),first=int((x&~y).sum()),second=int((y&~x).sum()))
        out[left+"_"+right]=info
    return out


def evaluate(meta,doc,include=False):
    key=meta["seq"]
    xyz,times=reference.matrices(meta)
    labels=np.asarray(load(OUT/reference.TAG/(key+".json"))["index"][:22])//11
    assert labels.tolist()==[0]*11+[1]*11
    data=doc["records"]
    ids=np.asarray([r["i"]for r in data])
    assert len(ids)==N and np.array_equal([r["pts"]for r in data],times[ids])
    points=geometry.field(meta["camera"])(xyz[ids,:22])
    scores,flags,panels={},{},{}
    for k in track.ARMS:
        scores[k],flags[k],hit=assess(data,points,labels,k)
        if include:
            panels[k]=hit
    check_prior(meta,scores)
    common=np.asarray([[all(s["frames"][i]["errors"][j]is not None for s in scores.values())
                             for j in range(2)]for i in range(N)])
    for k,d in scores.items():
        for i,row in enumerate(d["frames"]):
            row["shared"]=common[i].tolist()
    return dict(key=key,split=meta["split"],camera=meta["camera"],scores=scores,comparison=pair_windows(flags),panels=panels)


def main():
    guard(TAG,[HERE/p for p in ("score_athlete.py","athlete_track.py","ATHLETE_TRACK.md","athlete_video.py",
                       "score_teams.py","matchers.py","aerial_reference.py","aerial_sensor.py")])
    rev=track.revision()
    sig=track.video.revision()
    rows=frames.source_list()
    if len(rows)!=38:
        raise ValueError("incomplete eval")
    prepared=[]
    for meta in rows:
        data=load(track.video.path(meta))
        track.video.check(meta,data,sig)
        doc=load(track.path(meta))
        track.check(doc,data,rev)
        prepared.append((meta,doc))
    seen=set()
    t=time.monotonic()
    for meta,doc in prepared:
        group=(meta["split"],meta["camera"])
        stats=evaluate(meta,doc,group not in seen)
        seen.add(group)
        save(OUT/TAG/(meta["seq"]+".json"),stats)
        print(meta["seq"],{k:(q["counts"]["id"],q["windows"]["5"]["full"])
                    for k,q in stats["scores"].items()},round(time.monotonic()-t,2),flush=True)
    assert rev==track.revision()and sig==track.video.revision()


if __name__=="__main__":
    main()

