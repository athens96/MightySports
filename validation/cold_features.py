"""Replay 12-second sections, without using attack times to choose boundaries."""
from __future__ import annotations

from time import monotonic
import numpy as np

from common import CACHE, OUT, HERE, load, save, file_hash, guard
import attack_features as f

TAG="clip-history"
WIDTH=120
WINDOW=80
SEED=446127


def version():
    return guard(TAG,[HERE/x for x in ("COLD_START.md","cold_features.py","attack_features.py","ATTACK_LAB.md","feeds.py")])


def target(key):
    return CACHE/TAG/(key+".npz")


def record(key):
    return OUT/TAG/(key+".json")


def signature(key,rev):
    return dict(rev=rev,primary=file_hash(f.result(key,"all")),positions=file_hash(f.BASE/(key+".npz")),
            metadata=file_hash(f.BASE/(key+".json")))


def layout(tick,scene):
    if len(tick)!=len(scene)or set(scene)!={1,2} or np.any(np.diff(scene)<0):
        raise ValueError("two ordered periods needed")
    half=np.flatnonzero(scene==2)[0]
    begin=np.r_[np.arange(0,half,WIDTH),np.arange(half,len(scene),WIDTH)]
    stop=np.r_[begin[1:],len(scene)]
    if ((np.diff(tick)[np.diff(scene)==0]!=1).any()or (tick[begin]%2!=0).any()or np.any(np.diff(tick)<=0)):
        raise ValueError("unpaired time grid")
    return list(zip(begin.tolist(),stop.tolist(),strict=True))


def changed(key,n):
    return np.random.default_rng([SEED,int(key)]).integers(0,2,size=n,dtype="i1").astype(bool)


def build(key,rev,base):
    sig=signature(key,rev)
    meta=load(f.BASE/(key+".json"))
    team=np.array([p["side"]for p in meta["players"]])
    info=f.read(key,"all",base)
    with np.load(f.BASE/(key+".npz"),allow_pickle=False)as raw:
        xy=raw["xy"]
        half=raw["period"]
        tick=np.rint(raw["t"]*10).astype("i4")
    with np.load(f.output(key,"all"),allow_pickle=False)as main:
        old=main["x"]
        ready=main["ready"]
        timeline=main["tick"]
        scene=main["scene"]
        if (not np.array_equal(tick[tick%2==0],timeline) or not np.array_equal(half[tick%2==0],scene)
                or old.shape!=(2,len(timeline),144)):
            raise ValueError("different reference clock")
    split=layout(tick,half)
    result=np.empty_like(old)
    valid=np.zeros_like(ready)
    age=np.empty(len(timeline),dtype="i2")
    group=np.zeros(len(timeline),dtype="i4")
    probes=0
    last=0
    for i,(start,stop)in enumerate(split,1):
        if stop-start>WIDTH or not np.all(half[start:stop]==half[start]):
            raise ValueError("boundary mismatch")
        where=np.arange(start,stop,2)
        target_rows=slice(last,last+len(where))
        if not np.array_equal(tick[where],timeline[target_rows]):
            raise ValueError("not the original sampling")
        period=half[start]
        part=xy[start:stop]
        age[target_rows]=np.arange(0,len(part),2)
        group[target_rows]=i
        for j,side in enumerate(f.SIDES):
            sign=meta["directions"][period-1]*(1 if j==0 else -1)
            z,ok,header,k=f.compute(part,team,sign,side)
            if info["header"]!=dict(names=list(header),ballCount=k):
                raise ValueError("different model columns")
            result[j,target_rows]=z[::2]
            if j and not np.array_equal(valid[target_rows],ok[::2]):
                raise ValueError("readiness changed with the side")
            valid[target_rows]=ok[::2]
            if i%47==1:
                for t in np.unique(np.minimum([0,12,50,79,82],len(part)-1)):
                    check,mask,_,_=f.compute(part[:t+1],team,sign,side)
                    if not np.allclose(check[-1],z[t],atol=1.e-6,rtol=2.e-6)or mask[-1]!=ok[t]:
                        raise ValueError("future before cut")
                    probes+=1
        last+=len(where)
    if last!=len(timeline)or len(set(group))!=len(split)or np.any(group==0):
        raise ValueError("gap in recovered array")
    mature=age>=WINDOW
    drift=np.abs(result[:,mature]-old[:,mature])
    if (not np.allclose(result[:,mature],old[:,mature],rtol=2.e-6,atol=1.e-6)
            or not np.array_equal(ready[mature],valid[mature])or np.any(valid&~ready)):
        raise ValueError("more than 8 seconds affects features")
    different=int(np.count_nonzero(drift))
    candidate=changed(key,len(timeline))&~mature&valid
    out=target(key)
    out.parent.mkdir(exist_ok=True,parents=True)
    temp=out.with_suffix(".temp")
    with temp.open("wb")as fp:
        np.savez(fp,x=result,ready=valid,age=age,group=group,replace=candidate)
    temp.replace(out)
    if sig!=signature(key,rev):
        raise ValueError("inputs changed")
    save(record(key),dict(key=key,version=sig,digest=file_hash(out),points=len(timeline),pieces=len(split),
                        late=int(mature.sum()),ready=int(valid.sum()),moved=int(candidate.sum()),
                        probes=probes,tiny=different,maximum=float(drift.max())))


def checked(key,rev):
    q=load(record(key))
    if q["version"]!=signature(key,rev)or q["digest"]!=file_hash(target(key)):
        raise ValueError("old segment features")
    return q


def main():
    started=monotonic()
    base=f.version()
    rev=version()
    for k in f.keys():
        if not record(k).exists():
            build(k,rev,base)
        q=checked(k,rev)
        print(k,q["pieces"],q["points"],q["ready"],q["late"],q["tiny"],q["maximum"],round(monotonic()-started,1))


if __name__=="__main__":
    main()

