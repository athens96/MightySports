"""Disentangle the start of an alert, coverage in a period and evidence gates."""
from __future__ import annotations

import argparse
from collections import Counter
import time

import numpy as np

from common import HERE, OUT, file_hash, guard, load, save
from feeds import BASE, SKILL
from matchers import rate
import counter_board as b
import phase_overlap as phase

TAG="tactical-limits"
CADENCE=(1,5,10)
RANKS=("eligible","top","only")
TIMES=("inside","plus3","plus6","opposite","late")
GATES=("sample","assessed","firstKnown","first","nextKnown","both","eligible","top","only","onset")
SIDES=("H","A")
KINDS=phase.KINDS
SCORES=np.array([i.bit_count()for i in range(16)],dtype=np.uint8)


def version():
    return guard(TAG,[HERE/f for f in ("COUNTER_BOARD.md","counter_score.py","counter_board.py","phase_overlap.py",
                                      "matchers.py","PHASES.md")])


def path(key,arm):
    return OUT/TAG/arm/(key+".json")


def signature(key,arm,rev):
    return dict(engine=rev,trace=file_hash(b.target(key,arm)),labels=file_hash(SKILL/f"{key}_phases_of_play.csv"))


def decode(rows,menu):
    # Number of timestamps × two teams × all styles. Zero masks can mean
    # four explicit negatives. Keep unassessed timestamps separate.
    index=np.array([r[:2] for r in rows],dtype=np.int32)
    scene,tick=index.T
    if np.any(np.diff(tick)<=0) or np.any(np.diff(scene)<0) or set(scene)!={1,2}:
        raise ValueError("invalid clock")
    if len(set(menu))!=len(menu) or not set(KINDS)<=set(menu):
        raise ValueError("invalid tactical menu")
    n=len(rows)
    size=len(menu)
    scored=np.zeros((n,2),dtype=bool)
    raw=bytearray()
    blanks=bytes(size)
    leads=np.zeros((n,2,size),dtype=bool)
    best=np.zeros((n,2),dtype=np.uint8)
    for i,row in enumerate(rows):
        for side,(_,_,score,names,flags) in enumerate(row[2:]):
            valid=bool(flags)
            scored[i,side]=valid
            if valid and len(flags)!=2*size or sorted(set(names))!=names:
                raise ValueError("ambiguous encoding")
            raw.extend(bytes.fromhex(flags) if valid else blanks)
            best[i,side]=score
            for k in names:
                leads[i,side,menu.index(k)]=True
    code=np.frombuffer(raw,dtype=np.uint8).reshape(n,2,size)
    ok=code&15
    unknown=code>>4
    if np.any(ok&unknown):
        raise ValueError("missing evidence counted as true")
    qualified=((ok&3)==3)&((ok&12)>0)
    scores=SCORES[ok]*qualified
    calculated=scores.max(axis=-1)
    if not np.array_equal(best,calculated) or not np.array_equal(leads,qualified&(scores==calculated[:,:,None])):
        raise ValueError("changed style rules")
    only=leads&(leads.sum(axis=2,keepdims=True)==1)
    return dict(scene=scene,tick=tick,assessed=scored,yes=ok,unknown=unknown,eligible=qualified,top=leads,only=only)


def runs(scene,tick,flags,kind,step):
    if flags.shape!=(len(tick),2) or not len(tick):
        raise ValueError("invalid episode shape")
    boundary=np.r_[True,(np.diff(scene)!=0)|(np.diff(tick)!=step)]
    begin=flags.copy()
    begin[1:]&=boundary[1:,None]|~flags[:-1]
    stop=flags.copy()
    stop[:-1]&=boundary[1:,None]|~flags[1:]
    series=[]
    for side,name in enumerate(SIDES):
        opened=np.flatnonzero(begin[:,side])
        closed=np.flatnonzero(stop[:,side])
        if np.any(closed<opened) or np.any(scene[opened]!=scene[closed]):
            raise ValueError("bad episode")
        series.extend(dict(kind=kind,scene=int(scene[i]),side=name,t=int(tick[i]),last=int(tick[j]))
                      for i,j in zip(opened,closed,strict=True))
    series.sort(key=lambda r:r["t"])
    if sum((q["last"]-q["t"])//step+1 for q in series)!=int(flags.sum()):
        raise ValueError("episode count")
    return series


def evaluate(calls,refs,bounds,step):
    def drift(r):
        a,z=bounds[r["scene"]]
        return dict(r,t=a+(r["t"]-a+600)%(z+step-a))
    versions={"inside":(calls,0),"plus3":(calls,30),"plus6":(calls,60),
              "opposite":([dict(c,side=phase.OTHER[c["side"]]) for c in calls],0),
              "late":([drift(c)for c in calls],0)}
    scores={}
    strict={}
    for mode,(pred,slack)in versions.items():
        matched=phase.pairing(pred,refs,slack)
        scores[mode]=rate(pred,refs,matched)
        if mode=="inside":
            strict={j:calls[i]["t"] for i,j in matched}
            for j,t in strict.items():
                if not refs[j]["start"]<=t<refs[j]["end"]:
                    raise ValueError("early alert")
    if not scores["inside"]["tp"]<=scores["plus3"]["tp"]<=scores["plus6"]["tp"]:
        raise ValueError("relaxed timing lost matches")
    lengths=[(q["last"]-q["t"])//step+1 for q in calls]
    return dict(scores=scores,one=sum(n==1 for n in lengths),longest=max(lengths,default=0),
                duration=sum(lengths)),strict


def stages(valid,yes,unknown,eligible,top,only):
    first=valid&((yes&1)>0)
    both=first&((yes&2)>0)
    if not np.array_equal(eligible,both&((yes&12)>0)):
        raise ValueError("evidence from different samples")
    return np.stack([np.ones_like(first),valid,valid&((unknown&1)==0),first,
                     first&((unknown&2)==0),both,eligible,top,only],axis=-1)


def audit(data,menu,refs,kind,step):
    scene=data["scene"]
    tick=data["tick"]
    bounds={}
    for scene_id in (1,2):
        periods=tick[scene==scene_id]
        if np.any(np.diff(periods)!=step):
            raise ValueError("missing tactical time")
        bounds[scene_id]=(int(periods[0]),int(periods[-1]))
    at=menu.index(kind)
    ranks={}
    starts={}
    for name in RANKS:
        calls=runs(scene,tick,data[name][:,:,at],kind,step)
        ranks[name],starts[name]=evaluate(calls,refs,bounds,step)
    trial=stages(data["assessed"],*(data[name][:,:,at]for name in ("yes","unknown",*RANKS)))
    total=Counter()
    records=[]
    for j,r in enumerate(refs):
        side=SIDES.index(r["side"])
        # Some reference intervals cross the halftime cut in the tracking
        # file. The caller's original label stays in the denominator.
        left,right=bounds[r["scene"]]
        a=max(left,r["start"])
        z=min(right+1,r["end"])
        lo,hi=np.searchsorted(tick,[a,max(a,z)])
        if not np.all(scene[lo:hi]==r["scene"]):
            raise ValueError("period mismatch")
        cell=trial[lo:hi,side,:]
        present=[int(v)for v in cell.any(axis=0)]+[int(j in starts["only"])]
        if len(present)!=len(GATES)or present!=sorted(present,reverse=True):
            raise ValueError("nonmonotone conditions")
        total.update(dict(zip(GATES,present,strict=True)))
        source=[starts[n].get(j) for n in RANKS]
        if any(t is not None and not present[i+6] for i,t in enumerate(source)):
            raise ValueError("misplaced alert")
        hit=cell[:,6]
        first=int(tick[lo+hit.argmax()]) if hit.any() else None
        records.append([r["index"],sum(present),first,*source])
    gates={k:total[k]for k in GATES}
    if gates["onset"]!=ranks["only"]["scores"]["inside"]["tp"]:
        raise ValueError("gates vs overlap")
    return dict(ranks=ranks,gates=gates,cases=records)


def compare_old(key,arm,audits):
    previous=load(OUT/phase.TAG/(key+".json"))
    label="seen" if arm=="native" else "all"
    for k,v in audits.items():
        old=previous["arms"][label]["results"][k]["stats"]
        if v["ranks"]["only"]["scores"]!={x:old[x]for x in TIMES} or v["ranks"]["top"]["scores"]["inside"]!=old["ties"]:
            raise ValueError("different 1 Hz comparison")


def analyse(key,arm,revision,engine):
    q=b.read(key,arm,engine)
    seen,hz=b.trial(arm)
    bins=decode(q["rows"],q["menu"])
    meta=load(BASE/f"{key}.json")
    labels=phase.labels(key,meta)
    refs={kind:[r for r in labels if r["kind"]==kind] for kind in KINDS}
    cells={}
    for clock in CADENCE:
        if clock>hz:
            continue
        # The 5 Hz input retains the first available frame in each bin.
        # Drop a partial first bin here so all arms use exactly the same t.
        step=10//clock
        choose=bins["tick"]%step==0
        d={field:x[choose] for field,x in bins.items()}
        counts={k:{name:int(d[name][:,:,i].sum()) for name in RANKS} for i,k in enumerate(q["menu"])}
        detail={kind:audit(d,q["menu"],refs[kind],kind,step)for kind in KINDS}
        if clock==1 and arm in ("native","complete"):
            compare_old(key,arm,detail)
        cells[str(clock)]=dict(timestamps=len(d["tick"]),assessed=int(d["assessed"].sum()),counts=counts,detail=detail)
    return dict(version=signature(key,arm,revision),key=key,arm=arm,seen=seen,hz=hz,frames=len(q["rows"]),
        checks=len(q["checks"])*2,verified=q["verified"],owners=q["owners"],
        passes=sum(e["type"]=="pass" for e in q["events"]),turnovers=sum(e["type"]=="turnover" for e in q["events"]),
        cells=cells)


def checked(key,arm,revision):
    data=load(path(key,arm))
    if (data["key"],data["arm"],data["version"])!=(key,arm,signature(key,arm,revision)):
        raise ValueError("different tactical diagnosis")
    return data


def main():
    p=argparse.ArgumentParser()
    p.add_argument("keys",nargs="*")
    p.add_argument("--arm",choices=b.ARMS,action="append")
    args=p.parse_args()
    selected=args.keys or b.keys()
    if set(selected)-set(b.keys()):
        raise ValueError("invalid key")
    start=time.monotonic()
    revision,engine=version(),b.version()
    for arm in args.arm or b.ARMS:
        for k in selected:
            if not path(k,arm).exists():
                save(path(k,arm),analyse(k,arm,revision,engine))
            data=checked(k,arm,revision)
            print(arm,k," ".join(str(r["detail"]["counter"]["gates"]["onset"])for r in data["cells"].values()),
                  round(time.monotonic()-start,1),flush=True)
    if (revision,engine)!=(version(),b.version()):
        raise ValueError("diagnostic changed")


if __name__=="__main__":
    main()

