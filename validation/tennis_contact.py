"""Lock the exploratory method and score the two chronologically or officially separated sets."""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json

import numpy as np

from common import HERE,OUT,STUDIO,guard,load,save,summarize
import tennis_events as events
import tennis_motion as model

TAG="contact-timing"
CONTROLS={"uniform":.30,"camera":.20,"screen":.20}
TRIALS=tuple(range(10,81,5))


def stamp():
    return guard(TAG,[HERE/"CONTACT.md",HERE/"CONTACT_VERSION.md",HERE/"tennis_events.py",
           HERE/"tennis_motion.py",HERE/"tennis_contact.py",*(STUDIO/"courts").glob("*.py"),
           STUDIO/"web/court-tennis.mjs"])


def check_data():
    names={}
    for source,n in (("rallybench",42),("paris25",314)):
        files=load(OUT/f"{source}-inputs.json")
        assert len(files)==n
        for path,f in files.items():
            data=(events.RAW/path).read_bytes()
            sha=hashlib.sha1(f"blob {len(data)}\0".encode()+data).hexdigest()
            assert f["size"]==len(data) and sha==f["digest"]
        names[source]=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()
    return names


def pooled(rows):
    return {label:summarize([r[label]for r in rows]) for label in events.KINDS}


def cuts(views):
    scores={}
    for x in TRIALS:
        totals=[]
        for r,rows in views:
            radius=round(.15*r.track.fps) if r.track.fps else 5
            totals.append(events.score(model.classify(rows,x/100),r.events,radius))
        summary=pooled(totals)
        scores[str(x)]=dict(**summary,mean=round(sum(r["f1"]for r in summary.values())/2,8))
    best=max(TRIALS,key=lambda k:scores[str(k)]["mean"])
    return dict(table=scores,best=best)


def validate_exclusion(d,rows):
    """All inputs inside this real hidden block change. Its prediction must stay identical."""
    if not rows:
        return 0
    track=d.track
    step=(track.fps or 60)/60
    checked=0
    for q in (rows[0],rows[len(rows)//2],rows[-1]):
        block=np.abs(track.frame-q.frame)<=q.half
        assert int(block.sum())==2*q.half+1
        v=track.visible[block].copy()
        original=track.xy[block].copy()
        first,last=next((int(track.frame[s[0]]),int(track.frame[s[-1]]))for s in track.segments
                        if track.frame[s[0]]<=q.frame<=track.frame[s[-1]])
        try:
            track.visible[block]=False
            track.xy[block]=np.nan
            assert q==model.window(track,q.frame,first,last,q.half,step)
            track.visible[block]=True
            track.xy[block]=(2,1078)
            assert q==model.window(track,q.frame,first,last,q.half,step)
            checked+=1
        finally:
            track.visible[block]=v
            track.xy[block]=original
    return checked


def observe(net,d):
    rows=model.samples(d.track)
    n=validate_exclusion(d,rows)
    logits=model.estimates(net,rows)
    return logits,n


def note(d):
    t=d.track
    assert d.meta.get("n",t.frames)==t.frames
    return dict(d.meta,key=t.key,n=t.frames,detected=int(t.visible.sum()))


def paris(net,split):
    out=[]
    curve=[]
    for raw,masked in zip(events.by_time(split),events.by_time(split,True),strict=True):
        assert masked.events==raw.events and raw.track.key==masked.track.key
        detail=dict(**note(raw),labels={k:sum(e["label"]==k for e in raw.events)for k in events.KINDS})
        if split!="train":
            for tag,item in (("uniform",raw),("redacted",masked)):
                rows,n=observe(net,item)
                if tag=="uniform" and split=="dev":
                    curve.append((raw,rows))
                calls=model.classify(rows,CONTROLS["uniform"])
                assert all(q["known"]==q["frame"]+model.CONTEXT for q in calls)
                score=events.score(calls,item.events,model.WIDTH)
                assert not score["ignored"]
                samples=Counter(r["label"] for r in item.events if
                     any(abs(r["frame"]-s["frame"])<=model.WIDTH for s in rows))
                for k in events.KINDS:
                    assert score[k]["ref"]==detail["labels"][k]
                    assert score[k]["tp"]<=samples[k]
                detail[tag]=dict(scores=score,n=len(rows),tested=n,possible={k:samples[k] for k in events.KINDS})
        out.append(detail)
    return out,cuts(curve) if curve else None


def published(net,split):
    data=events.crosscheck(split)
    out=[]
    curve=[]
    for key,d in data.items():
        t=d.track
        radius=round(.15*t.fps)
        half=round(model.WIDTH*t.fps/60)
        flags,records,(level,when)=events.diagnostics(d)
        rows,n=observe(net,d)
        if split=="dev":
            curve.append((d,rows))
        ready=np.flatnonzero(level==5)
        result=dict(**note(d),fps=t.fps,checks=n,radius=radius,half=half,delay=round(model.CONTEXT*t.fps/60),
                    view=flags,reference=records,exclusion=sorted(events.REMOVE),scores={},calls={})
        for tag,threshold in CONTROLS.items():
            calls=model.classify(rows,threshold)
            if tag=="screen":
                calls=[q for q in calls if q["label"]=="B" or
                       np.any((abs(ready-q["frame"])<=half)&(when[ready]<=q["known"]))]
            match=events.assignment(calls,d.events,radius)
            saved=[]
            for i,q in enumerate(calls):
                idx=match.get(i)
                assert q["frame"]+result["delay"]==q["known"]<t.frames
                saved.append(dict(frame=q["frame"],known=q["known"],label=q["label"],link=idx))
            result["calls"][tag]=saved
            result["scores"][tag]={v:events.score(calls,d.events,radius,restricted)
                       for v,restricted in (("rally",True),("raw",False))}
        assert all(len(set(x["link"]for x in a if x["link"]is not None))==
                   sum(r["link"]is not None for r in a)for a in result["calls"].values())
        out.append(result)
    return out,cuts(curve) if curve else None


def run(development):
    signature=None if development else stamp()
    keys=check_data()
    target=OUT/TAG/"evaluation.json"
    if not development and target.exists():
        prior=load(target)
        if prior["inputs"]!=keys or prior["version"]!=signature:
            raise ValueError("held-out study needs a new directory and version")
        return prior
    x,y=model.prepare(events.by_time("train"))
    forest=model.fit(x,y)
    train=dict(rows=len(x),variables=x.shape[1],classes=np.bincount(y).tolist(),
               digest=hashlib.sha256(x.tobytes()+y.tobytes()).hexdigest())
    bundle=dict(version=signature,inputs=keys,train=train,paris={},external={},tuning={})
    for split in (("train","dev")if development else ("train","dev","test")):
        p,settings=paris(forest,split)
        bundle["paris"][split]=p
        if split!="train":
            r,outer=published(forest,split)
            bundle["external"][split]=r
            if split=="dev":
                assert settings["best"]==30 and outer["best"]==20
                bundle["tuning"]=dict(internal=settings,external=outer)
            print(split,"complete",len(p),len(r),flush=True)
    if not development:
        assert stamp()==signature
        save(target,bundle)
    return bundle


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--development",action="store_true")
    data=run(cli.parse_args().development)
    print(data["train"],flush=True)
    for split,r in data["external"].items():
        for k in CONTROLS:
            q=pooled([u["scores"][k]["rally"]for u in r])
            print(split,k,[(z["tp"],z["pred"],z["ref"])for z in q.values()])
        for k in ("uniform","redacted"):
            q=pooled([u[k]["scores"]for u in data["paris"][split]])
            print("Paris",split,k,[(z["tp"],z["pred"],z["ref"])for z in q.values()])

