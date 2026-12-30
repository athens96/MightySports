"""Causal replay of the application's event history. See TAC_EVENT.md; no raw annotations exported."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import numpy as np

from common import HERE, OUT, SOCCER, guard, file_hash, load, save
from football.game import PlayLog
import tac_run as app
import tac_fit as model
import tac_cues as images
import tac_cue_score as gate
import tac_score as score
import tac_source as src

TAG = "tac-event"
ACT = app.ACTIONS
RULES = ("base", "model", "strict", "hold", "oracle")
CLOCKS = ("paper","zero","trim")
STATES = ("live","replay","unmarked")
EDGES = ("from","t","known")
CUTOFF = 39


def require(ok, name):
    if not ok:
        raise ValueError("TACDEC events: "+name)


def version():
    return guard(TAG,[HERE/f for f in ("tac_event.py","tac_run.py","tac_clock.py","tac_score.py","tac_source.py",
                                        "tac_cue_score.py","tac_fit.py","tac_cues.py","TAC_EVENT.md","TAC_CUES.md",
                                        "TACDEC.md")]+[SOCCER/"src/football/game.py"])


def digest():
    _,p = model.restore()
    require(p["selection"]["combined3"]["minimum"]==CUTOFF, "fixed threshold")
    return file_hash(model.PLAN)


def restore(frames,allowed):
    log = PlayLog()
    for f,accept in zip(frames,allowed,strict=True):
        item = {**f,"state":"repeat"} if not accept and f["state"]=="play" else f.copy()
        before=len(log.events)
        log.step(item)
        for new in log.events[before:]:
            require(new["known"] == f["t"] and new["known"]>=new["t"] and accept,"confirmation time")
    return sorted(log.events,key=lambda q:q["t"])


def mark(ids,meta,clock):
    lab = ["unmarked"]*len(ids)
    for idx,x,y,k,*_ in score.labelled(meta,clock):
        for j,t in enumerate(ids):
            if x<=t<=y:
                require(lab[j]=="unmarked","overlap")
                lab[j]=k
    return lab


def cooldown(gate6):
    outcome = []
    last = -100
    for i,v in enumerate(gate6):
        if not v:
            last = i
        # Require a full second of new passes since the most recent veto.
        outcome.append(i-last>=images.HZ)
    return np.array(outcome,dtype=bool)


def transport(n,rate):
    if rate not in app.MODES.values():
        raise ValueError("unknown rate")
    ids=score.indices(n,rate)
    six=score.indices(n,images.HZ)
    pos=np.arange(len(ids),dtype=int)*images.HZ//rate
    require(len(six)>max(pos) and images.HZ==6,"coverage")
    for j,i in enumerate(pos):
        require(i*rate<=j*6<(i+1)*rate and six[i]<=ids[j], "future input")
    return pos


def fingerprint(e):
    return tuple(e.get(k)for k in ("type","track","other","side","from","t","known","scene"))


def masks(row,votes,mode,tags):
    ids=transport(row["n"],app.MODES[mode])
    means=model.recent(votes["combined"],3)
    allowed=means>=CUTOFF
    states=dict(base=np.ones(len(ids),dtype=bool),model=allowed[ids],strict=means[ids]>=48,hold=cooldown(allowed)[ids],
                oracle=np.array([label!="replay"for label in tags["paper"]]))
    require(not np.any(states["hold"]&~states["model"]) and not np.any(states["strict"]&~states["model"]),
            "filter nesting")
    return states,means[ids]


def count_frames(ff,masks,states):
    u=np.array([f["state"]=="play"for f in ff])
    return {arm:{k:int(np.sum(u & m & np.array([s==k for s in states])))for k in STATES}
            for arm,m in masks.items()}


def describe(e,ix,frames,tags,flags,means,hz):
    a,b,c=[ix.get(e.get(s))for s in EDGES]
    start=a if a is not None else b
    require(0<=start<=b<=c<len(frames),"inverted timeline")
    window=list(range(max(0,b-hz),min(len(frames),b+hz+1)))
    # Only app-derived features and scores. Never publish interval boundaries or crops.
    series=[]
    for j in window:
        f=frames[j]
        ball=f.get("b")
        method=(2 if len(ball)>=6 and ball[3]not in("flow","air")else 1)if ball else 0
        series.append([j-b,int(f["state"]=="play"),len(f["p"]),method,int(f["owner"] is not None),
                       round(float(means[j]),3),int(flags["hold"][j]),int(f["scene"]==e["scene"])])
    def phase(t):
        return {s:None if i is None else t[i] for s,i in zip(EDGES,(a,b,c),strict=True)}
    info = {clock:phase(what)for clock,what in tags.items()}
    item=dict(action=e["type"], timing=info, start=a-b if a is not None else None,
              at=e["t"], wait=c-b, threshold=round(float(means[b]),3),
              low=round(float(min(means[i]for i in window)),3), high=round(float(max(means[i]for i in window)),3),
              available=len(window),sameScene=sum(f[-1] for f in series),series=series,
              shown=bool(flags["model"][b]),known=bool(flags["model"][c]),
              path=bool(flags["model"][start:c+1].all()))
    require((item["action"]=="shot")==(a is None),"start time semantics")
    return item


def run_clip(row,ref,mode,rev,model_id):
    d=app.read(row,mode,rev)
    ff=d["frames"]
    hz=app.MODES[mode]
    indices=score.indices(row["n"],hz)
    ix={x["t"]:j for j,x in enumerate(ff)}
    require(len(ix)==len(indices)==len(ff),"unique clock")
    tags={k:mark(indices,ref,k) for k in CLOCKS}
    signals,averages=masks(row,model.read(row,model_id),mode,tags)
    require(not restore(ff,np.zeros(len(ff),bool)), "closed gate did not stop all events")
    with_no_id=[{k:v for k,v in e.items() if k!="id"}for e in d["events"]]
    observed={k:restore(ff,mask) for k,mask in signals.items()}
    require(observed["base"]==with_no_id,"full baseline event playback")
    union={}
    for arm in RULES:
        keys=set()
        for e in observed[arm]:
            key=fingerprint(e)
            require(key not in keys,"duplicate event fingerprint")
            keys.add(key)
            if key not in union:
                union[key]=dict(rules=[],**describe(e,ix,ff,tags,signals,averages,hz))
            union[key]["rules"].append(arm)
    raw=load(score.dest(row,mode))
    for clock in CLOCKS:
        for kind in score.KINDS:
            base=Counter(e["action"] for e in union.values() if "base" in e["rules"] and e["timing"][clock]["t"]==kind)
            q=[x for x in raw["clocks"][clock] if x["kind"]==kind]
            for action in ACT:
                require(base[action]==sum(x[action]for x in q),"previous event counts")
    for e in union.values():
        if "oracle" in e["rules"]:
            require(e["timing"]["paper"]["t"]!="replay" and e["timing"]["paper"]["known"]!="replay",
                    "oracle leaked a replay")
    counts=count_frames(ff,signals,tags["paper"])
    if mode=="standard":
        joint=load(gate.dest(row,"joint"))["records"]
        for k in ("live","replay"):
            expected=[e for e in joint if e["kind"]==k]
            for arm,cut in (("model","preserve"),("strict","half")):
                total=sum(q["predictions"][cut]["combined3"]["keep"]for q in expected)
                require(counts[arm][k]==total,"different filter decisions")
    return dict(game=row["game"],n=len(ff),counts=counts,events=list(union.values()))


def summarize(clips):
    groups=defaultdict(list)
    for i,q in enumerate(clips):
        groups[q["game"]].append(q)
        for j,r in enumerate(q["events"]):
            r.update(clip=i+1,id=j+1,game=q["game"])
    return dict(games=len(groups),clips=len(clips),samples=sum(q["n"]for q in clips),
                rows=[dict(game=game,clips=len(rows),samples=sum(q["n"]for q in rows),
                       kept={arm:{k:sum(r["counts"][arm][k]for r in rows)for k in STATES}for arm in RULES})
                      for game,rows in sorted(groups.items())],
                events=[e for q in clips for e in q["events"]])


def validate(data):
    events=data["events"]
    require((data["clips"],data["games"])==(333,176) and data["samples"]==sum(r["samples"] for r in data["rows"]),
            "sample split")
    require(len({(r["clip"],r["id"]) for r in events})==len(events),"event ids")
    if data["mode"]=="standard":
        base=[e for e in events if "base" in e["rules"]]
        require(Counter(r["timing"]["paper"]["t"] for r in base)==Counter(live=12,replay=3,unmarked=88),"known controls")
    return data


def run(mode):
    code, pipeline, checked, model_id=version(),app.revision(),score.revision(),digest()
    inputs=images.groups()["test"]
    refs=src.labels()
    group=[run_clip(row,refs[row["key"]],mode,pipeline,model_id) for row in inputs]
    data=validate(dict(code=code,model=model_id,pipeline=pipeline,checked=checked,mode=mode,hz=app.MODES[mode],
                       **summarize(group)))
    save(OUT/TAG/(mode+".json"),data)
    for a in RULES:
        rows=[r for r in data["events"]if a in r["rules"]]
        print(mode,a,len(rows),"new",sum("base" not in r["rules"]for r in rows),
              Counter((r["timing"]["paper"]["t"],r["timing"]["paper"]["known"])for r in rows),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--mode",nargs="+",choices=app.MODES,default=list(app.MODES))
    for m in p.parse_args().mode:
        run(m)

