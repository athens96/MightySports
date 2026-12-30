"""Measure selected attack windows separately from complete matches with pass proxies."""
from __future__ import annotations

from collections import Counter
import math

import numpy as np

from common import OUT, HERE, file_hash, guard, load, save
from feeds import BASE
from matchers import grouped, rate
import endpoint_labels as labels
import playback
import transfer_echo as ext
import transfer_signals as alarm
import transfer_training as training
import ussf_score as us

TAG="external-score"
VARIANTS=("inside","wide","restarts","extended","release","opposite","shift")
CLIP_VIEWS=("shape","flag","reverse","opponent")
MASKS=("all","clean","warnings")
TYPES=("ordinary","tooShort","switch","restart","forward")
EPS=1.e-6


def version():
    return guard(TAG,[HERE/k for k in ("TRANSFER.md","ENDPOINTS.md","transfer_score.py","transfer_signals.py",
                 "transfer_echo.py","transfer_training.py","endpoint_labels.py","reference.py","playback.py",
                 "ussf_score.py","ussf_quality.py","ussf_desk.py","matchers.py","dfl_retime.py","score_combinations.py")])


def record(k):
    return OUT/TAG/f"{k}.json"


def signature(k,rev):
    paths=[alarm.target(k),ext.record(k),training.PATH]
    if k in labels.KEYS:
        paths.extend(labels.inputs(k))
    elif k in ext.clips.GROUPS:
        paths.append(OUT/us.TAG/(k+".json"))
    return dict(rev=rev,files=[file_hash(p)for p in paths])


def class_for(a,b,sign,duration,method):
    if sign not in (-1,1)or not np.isfinite([a,b]).all()or duration<-EPS:
        raise ValueError("invalid recorded delivery")
    if duration<=EPS:
        return "tooShort"
    if (a[0]-52.5)*sign>=-EPS or (b[0]-a[0])*sign<32.-EPS:
        return "ordinary"
    if method not in ("pass","cross"):
        return "restart"
    if min(a[1],b[1])<68./3 and max(a[1],b[1])>2*68./3:
        return "switch"
    return "forward"


def reference_windows(key):
    if key not in labels.KEYS:
        raise ValueError("no timed reception")
    meta=load(BASE/(key+".json"))
    records,_=labels.fetch(meta)
    size=Counter(dict.fromkeys(TYPES,0))
    data=[]
    if key in labels.REREAD:
        t,h,xy=playback.selected(meta,25,False)
        def spot(row,stamp):
            j=np.searchsorted(t,row[stamp])
            if t[j]!=row[stamp]or h[j]!=row["scene"]:
                raise ValueError("misaligned match")
            return xy[j,0].astype(np.float64)
    for row in records:
        scene=row["scene"]
        side=row["side"]
        sign=meta["directions"][scene-1]*(1 if side=="H"else -1)
        if key in labels.REREAD:
            x,y=(spot(row,k)for k in ("from","t"))
        else:
            x,y=row["a"],row["b"]
        a,b=row["from"],row["t"]
        rule=class_for(x,y,sign,b-a,row["method"])
        size[rule]+=1
        if rule in ("forward","switch","restart"):
            data.append(dict(scene=scene,side=side,start=a,end=b,kind=rule,number=row["id"]))
    return data,dict(size)


def timed_match(calls,refs,rule):
    if rule not in VARIANTS:
        raise ValueError(rule)
    def cost(p,q):
        t=p["time"]
        end=q["end"]
        if rule=="extended":
            end+=.6
        if rule=="release":
            if abs(t-q["start"])>.6+EPS:
                return math.inf
            return abs(t-q["start"])
        if t<q["start"]-EPS or t>=end-EPS:
            return math.inf
        return t-q["start"]
    return grouped(calls,refs,("scene","side"),cost)


def active(events,spans):
    result=[]
    for half,t,side,_ in events:
        a,b=spans[half-1]
        if not a-EPS<=t<b or side not in ("H","A"):
            raise ValueError("alert outside period")
        result.append(dict(scene=half,time=t,side=side))
    return result


def support(events,spans,windows):
    actions=active(events,spans)
    stats={}
    for rule in VARIANTS:
        calls=actions
        if rule=="opposite":
            calls=[dict(v,side="A"if v["side"]=="H"else "H")for v in actions]
        if rule=="shift":
            calls=[]
            for v in actions:
                a,b=spans[v["scene"]-1]
                calls.append(dict(v,time=(v["time"]-a+60)%(b-a)+a))
        include={"forward"}
        if rule=="wide":
            include.add("switch")
        if rule=="restarts":
            include.update(("switch","restart"))
        refs=[r for r in windows if r["kind"]in include]
        links=timed_match(calls,refs,rule)
        stats[rule]=rate(calls,refs,links)
        if rule=="inside":
            lag=[round(calls[i]["time"]-refs[j]["start"],4)for i,j in links]
            left=[round(refs[j]["end"]-calls[i]["time"],4)for i,j in links]
            hits=sorted(j for _,j in links)
    if any(stats[k]["tp"]<stats["inside"]["tp"]for k in ("wide","restarts","extended")):
        raise ValueError("lost permissive pairing")
    return dict(scores=stats,lag=lag,left=left,hits=hits)


def full(doc):
    key=doc["key"]
    spans=doc["description"]["spans"]
    ready=key in labels.KEYS
    if ready:
        windows,counts=reference_windows(key)
    else:
        windows=counts=None
    arms={}
    for arm,v in doc["signals"]["native"].items():
        volume={}
        for kind,run in v.items():
            calls=active(run["events"],spans)
            volume[kind]=dict(n=len(calls),home=sum(p["side"]=="H"for p in calls),
                first=sum(p["time"]<spans[p["scene"]-1][0]+5 for p in calls))
        arms[arm]=dict(volume=volume,analysis=support(v["direct"]["events"],spans,windows)if ready else None)
    return dict(seconds=round(sum(b-a for a,b in spans),4),counts=counts,arms=arms)


def clip_slots(settings,shape,lengths,arm,kind):
    summaries={}
    for setting in ext.ASSIGNMENTS:
        rows=settings[setting][arm][kind]["events"]
        first=np.full((len(shape),2),10000,dtype="i4")
        for scene,t,side,_ in rows:
            tick=round(t*10)
            if (not 1<=scene<=len(shape) or tick%2 or not 2<=tick<lengths[scene-1] or side not in ("H","A")):
                raise ValueError("alert outside selected clip")
            column=int(side=="A")
            first[scene-1,column]=min(first[scene-1,column],tick)
        summaries[setting]=first
    selected=np.where(shape[:,None]==1,summaries["one"],summaries["zero"])
    reverse=np.where(shape==1,summaries["zero"][:,0],summaries["one"][:,0])
    return dict(shape=selected[:,0],flag=summaries["one"][:,0],reverse=reverse,opponent=selected[:,1])


def sequences(doc):
    key=doc["key"]
    a,z,x,t=ext.clips.play(key)
    shape=(ext.clips.direction(x[a],t[a])>=0).astype("i1")
    with np.load(ext.target(key),allow_pickle=False)as source:
        if not (np.array_equal(shape,source["shape"])and np.array_equal(z-a,source["duration"])):
            raise ValueError("misaligned clip")
    flags=us.mask(x,a)
    masks=dict(all=np.ones(len(shape),dtype=bool),clean=~flags,warnings=flags)
    before=us.read(key,us.version())["arms"]
    originals={mode:us.d.complete(key,mode,us.d.version())for mode in us.SETTINGS}
    if not all(np.array_equal([d["attack"]for d in rows],shape)for rows in originals.values()):
        raise ValueError("attacking orientation changed")
    baseline={mode:np.array([us.inspect(q,"shape",999)[us.FEATURES.index("only")]for q in rows],dtype=bool)
              for mode,rows in originals.items()}
    groups={}
    for arm in ext.f.ARMS:
        kinds={}
        for kind in training.m.KINDS:
            views=clip_slots(doc["signals"],shape,z-a,arm,kind)
            rows={}
            for scope,idx in masks.items():
                signals={}
                for v,first in views.items():
                    active=first[idx]
                    unique=active[active<999]
                    bins={str(c):int(np.sum(active<=c))for c in us.CUTS}
                    if bins["999"]!=len(unique):
                        raise ValueError("late alerts")
                    signals[v]=dict(count=bins,median=float(np.median(unique))/10 if len(unique)else None)
                rows[scope]=dict(n=int(idx.sum()),views=signals,positive=int(np.sum(shape[idx]==1)))
                if kind=="counter":
                    results={}
                    fired=(views["shape"]<=999)&idx
                    for mode,b in baseline.items():
                        source=b&idx
                        if int(source.sum())!=before[mode]["cells"][scope]["views"]["shape"]["999"]["only"]:
                            raise ValueError("different existing alert")
                        results[mode]=dict(both=int((fired&source).sum()),additional=int((fired&~source).sum()),
                             absent=int((~fired&source).sum()),neither=int((idx&~fired&~source).sum()))
                    rows[scope]["legacy"]=results
            kinds[kind]=rows
        groups[arm]=kinds
    return dict(arms=groups,warnings=int(flags.sum()),length=len(shape))


def score(doc,rev):
    key=doc["key"]
    sig=signature(key,rev)
    results=sequences(doc)if key in ext.clips.GROUPS else full(doc)
    details=[d for block in doc["signals"].values()for types in block.values()for d in types.values()]
    if sig!=signature(key,rev):
        raise ValueError("changed input signature")
    return dict(key=key,source=doc["description"],signature=sig,results=results,
       probes=sum(d["probes"]for d in details),compared=sum(d["compared"]for d in details))


def checked(key,rev):
    q=load(record(key))
    if q["signature"]!=signature(key,rev) or q["key"]!=key:
        raise ValueError("different external result")
    return q


def main():
    rev=version()
    prior=alarm.version()
    models=training.read()["models"]
    docs={k:alarm.checked(k,prior)for k in ext.ALL}
    for s in docs.values():
        for block in s["signals"].values():
            for arm,group in block.items():
                for task,r in group.items():
                    if r["cut"]!=models[arm][task]["cut"]:
                        raise ValueError("unexpected threshold")
    for k,doc in docs.items():
        if not record(k).is_file():
            save(record(k),score(doc,rev))
        r=checked(k,rev)
        print(k,r["probes"],r["compared"],r["results"].get("counts"),flush=True)


if __name__=="__main__":
    main()

