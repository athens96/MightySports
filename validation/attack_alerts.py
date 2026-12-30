"""Set per-fold vote cutoffs exclusively on calibration matches; keep episode onsets causal."""
from __future__ import annotations

import argparse
from fractions import Fraction
from functools import lru_cache
import time
import numpy as np

from common import HERE,CACHE,file_hash,guard,load,save
import attack_features as f
import attack_models as m
import phase_overlap as phase

TAG="attack-alerts"
RULES=("balanced","selective")


def version():
    return guard(TAG,[HERE/k for k in ("ATTACK_LAB.md","attack_features.py","attack_models.py","attack_alerts.py",
                                      "feeds.py","phase_overlap.py")])


def alerts(tick,scene,votes,threshold):
    if votes.shape!=(2,len(tick)) or len(scene)!=len(tick):
        raise ValueError("unexpected vote layout")
    if threshold is None:
        return np.array([],dtype=int),np.array([],dtype=int)
    if not 1<=threshold<=m.TREES:
        raise ValueError("invalid vote threshold")
    high=(votes>=threshold)&(votes>votes[::-1])
    adjacent=(np.diff(tick)==2)&(scene[:-1]==scene[1:])
    sustained=high[:,1:]&high[:,:-1]&adjacent
    positions=[]
    sides=[]
    for team in (0,1):
        # The second sample can be used when it arrives. A gap opens
        # a new candidate after >1 s, subject to the 4 s cooldown.
        ok=np.flatnonzero(sustained[team])+1
        if not len(ok):
            continue
        begin=np.r_[True,(np.diff(tick[ok])>10)|(np.diff(scene[ok])!=0)]
        selected=[]
        last=-100
        half=None
        for j in ok[begin]:
            if scene[j]!=half or tick[j]-last>=40:
                selected.append(j)
                half=scene[j]
                last=tick[j]
        positions.extend(selected)
        sides.extend([team]*len(selected))
    positions=np.asarray(positions,dtype=int)
    order=np.argsort(positions)
    return positions[order],np.asarray(sides,dtype=int)[order]


@lru_cache(maxsize=20)
def stamps(key):
    with np.load(f.BASE/(key+".npz"),allow_pickle=False)as data:
        clock=np.rint(data["t"]*10).astype("i4")
        chosen=clock%2==0
        return clock[chosen],data["period"][chosen]


@lru_cache(maxsize=40)
def truth(key,kind):
    tick,scene=stamps(key)
    reference=phase.labels(key,load(f.BASE/f"{key}.json"))
    all_rows=[r for r in reference if r["kind"]==kind]
    mark=np.full((2,len(tick)),-1,dtype=int)
    for i,r in enumerate(all_rows):
        a,z=np.searchsorted(tick,[r["start"],r["end"]])
        local=mark[f.SIDES.index(r["side"]),a:z]
        if np.any(local!=-1):
            raise ValueError("overlapping reference intervals")
        local[scene[a:z]==r["scene"]]=i
    return all_rows,mark


def precision(entry):
    return Fraction(entry[0],max(entry[1],1))


def select(grid,rule):
    if rule not in RULES:
        raise ValueError("unknown criterion")
    candidates=[]
    for i,row in enumerate(grid):
        tp,pred,ref=map(int,row)
        if not 0<=tp<=min(pred,ref):
            raise ValueError("bad matching")
        p=precision((tp,pred,ref))
        if rule=="balanced" or pred>=4 and 2*tp>=pred:
            candidates.append((Fraction(2*tp,max(pred+ref,1)),p,i+1))
    return max(candidates)[2] if candidates else None


def validate(clock,scene,votes):
    if votes.shape!=(2,len(clock)) or votes.dtype!=np.dtype("i1") or len(scene)!=len(clock):
        raise ValueError("unexpected matrix")
    if (votes.min()<-1 or votes.max()>m.TREES or np.any((votes[0]<0)!=(votes[1]<0))
        or np.any(np.diff(clock)<=0)or np.any((np.diff(clock)!=2)&(np.diff(scene)==0))):
        raise ValueError("unexpected time or votes")


def sweep(key,kind,votes,subset):
    if key not in subset:
        raise ValueError("blocked calibration")
    clock,scene=stamps(key)
    validate(clock,scene,votes)
    rows,bucket=truth(key,kind)
    out=np.empty((m.TREES,3),dtype=int)
    for i in range(m.TREES):
        ix,side=alerts(clock,scene,votes,i+1)
        hit=bucket[side,ix]
        # Provider intervals are disjoint, so that each onset has at most
        # one admissible match and maximum cardinality follows by deduplication.
        count=len(np.unique(hit[hit>=0]))
        out[i]=(count,len(ix),len(rows))
    return out


def events(key,kind,votes,threshold):
    clock,scene=stamps(key)
    validate(clock,scene,votes)
    ix,teams=alerts(clock,scene,votes,threshold)
    if len(ix)!=len(np.unique(ix)):
        raise ValueError("two alerts on one timestamp")
    checks=0
    for i in ix[::7]:
        pos,side=alerts(clock[:i+1],scene[:i+1],votes[:,:i+1],threshold)
        stop=np.searchsorted(ix,i,side="right")
        if not np.array_equal(pos,ix[:stop])or not np.array_equal(teams[:stop],side):
            raise ValueError("future alarm affected historical record")
        checks+=1
    shown=[dict(t=int(clock[j]),scene=int(scene[j]),kind=kind,side=f.SIDES[t],vote=int(votes[t,j]))
           for j,t in zip(ix,teams,strict=True)]
    return dict(checks=checks,events=shown)


def target(arm,kind,fold):
    return CACHE/TAG/(m.stem(arm,kind,fold)+".json")


def signature(arm,kind,fold,rev):
    return dict(code=rev,source=file_hash(m.record(arm,kind,fold)),model=arm,kind=kind,
                validation={k:file_hash(phase.SKILL/f"{k}_phases_of_play.csv") for k in fold["tune"]})


def prepare(arm,kind,fold,rev,model):
    m.read(arm,kind,fold,model)
    if set(fold["fit"]+fold["test"])&set(fold["tune"]) or len(fold["tune"])!=3:
        raise ValueError("mixed validation samples")
    with np.load(m.target(arm,kind,fold),allow_pickle=False)as p:
        if set(p.files)!={"game"+k for k in fold["tune"]+fold["test"]}:
            raise ValueError("unexpected vote streams")
        grid=np.sum([sweep(k,kind,p["game"+k],fold["tune"])for k in fold["tune"]],axis=0)
        thresholds={k:select(grid,k)for k in RULES}
        test={key:{name:events(key,kind,p["game"+key],cut)for name,cut in thresholds.items()}for key in fold["test"]}
    return dict(version=signature(arm,kind,fold,rev),fold=fold,grid=grid.tolist(),cuts=thresholds,test=test)


def checked(arm,kind,fold,rev):
    doc=load(target(arm,kind,fold))
    if (doc["version"]!=signature(arm,kind,fold,rev)or doc["fold"]!=fold or sorted(doc["test"])!=sorted(fold["test"])
        or len(doc["grid"])!=m.TREES or doc["cuts"]!={name:select(doc["grid"],name)for name in RULES}):
        raise ValueError("mismatched thresholds")
    return doc


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--arm",choices=f.ARMS,action="append")
    p.add_argument("--kind",choices=m.KINDS,action="append")
    p.add_argument("--fold",type=int,action="append")
    args=p.parse_args()
    rev,model=version(),m.version()
    start=time.monotonic()
    for arm in args.arm or f.ARMS:
        for kind in args.kind or m.KINDS:
            for i,fold in enumerate(m.folds(),1):
                if args.fold and i not in args.fold:
                    continue
                out=target(arm,kind,fold)
                if not out.is_file():
                    save(out,prepare(arm,kind,fold,rev,model))
                doc=checked(arm,kind,fold,rev)
                print(arm,kind,i,*doc["cuts"].values(),round(time.monotonic()-start,1),flush=True)
    if rev!=version()or model!=m.version():
        raise ValueError("code changed during experiment")


if __name__=="__main__":
    main()

