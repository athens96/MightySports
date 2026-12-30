"""Keep observation geometry separate from attack/defence labels and pass sampling."""
from __future__ import annotations

import csv
from collections import Counter
import time
from pathlib import Path
import numpy as np

from common import HERE, OUT, CACHE, guard, file_hash, load, save
from feeds import BASE, SKILL
import phase_overlap as phases
import attack_features as motion

TAG = "block-clock"
KINDS = ("other", "low", "mid", "high")
SIDES = ("H", "A")
VIEWS = ("seen", "all")
FIELDS = ("ball", "edge", "players", "first", "second", "fourth", "centre", "front",
          "length", "width", "behind", "nearest", "secondNear", "near3", "near6", "near12")
KEYS = {s:i for i,s in enumerate(FIELDS)}


def check(ok, problem):
    if not ok:
        raise ValueError("Block study: " + str(problem))


def version():
    return guard(TAG, [HERE/name for name in ("block_inputs.py", "BLOCKS.md", "feeds.py",
                                               "attack_features.py", "phase_overlap.py")])


def packet(tag, key):
    return CACHE/tag/(key+".npz")


def receipt(tag, key):
    return OUT/tag/(key+".json")


def finish(tag, key, meta, fields):
    path = packet(tag, key)
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(".part")
    with partial.open("wb") as f:
        np.savez(f, **fields)
    partial.replace(path)
    record = {**meta, "sha": file_hash(path), "columns": list(fields)}
    save(receipt(tag,key), record)
    return record


def read(tag, key, identity):
    meta = load(receipt(tag,key))
    path = packet(tag,key)
    check(meta["signature"] == identity and file_hash(path) == meta["sha"], (tag, key, "signature"))
    with np.load(path, allow_pickle=False) as d:
        check(d.files == meta["columns"], "saved columns")
        return meta, {k:d[k] for k in d.files}


def dynamic(key):
    return SKILL/(key+"_dynamic_events.csv")


def signature(key, rev):
    return dict(engine=rev, key=key, meta=file_hash(BASE/(key+".json")), xy=file_hash(BASE/(key+".npz")),
                sequences=file_hash(SKILL/(key+"_phases_of_play.csv")), releases=file_hash(dynamic(key)))


def field(point):
    return np.isfinite(point).all(axis=-1) & ((point >= [0,0]) & (point <= [105,68])).all(axis=-1)


def compute(ball, players):
    """Fixed orientation, position in metres, no shirt IDs. Both arrays have time on axis 0."""
    n=len(ball)
    check(players.ndim==3 and players.shape[0]==n and players.shape[1]>=8 and
          players.shape[2]==2 and ball.shape==(n,2), "field vectors")
    ok=field(players)
    numbers=ok.sum(axis=1)
    contact=field(ball)
    valid=contact & (numbers>=8) & (numbers<=10)
    output=np.zeros((n,len(FIELDS)),dtype="<f4")
    a,b=players[valid],ball[valid]
    keep=ok[valid]
    counts=numbers[valid]
    if len(b):
        x,y=a.transpose(2,0,1)
        ordered=np.sort(np.where(keep,x,200.),axis=1)
        def ranked(indices):
            return ordered[np.arange(len(counts)),indices]
        mid=(ranked((counts-1)//2)+ranked(counts//2))/2
        left,right=ordered[:,0],ranked(counts-1)
        behind=((x<=b[:,0,None])&keep).sum(axis=1)
        wide=np.where(keep,y,0.).max(axis=1)-np.where(keep,y,68.).min(axis=1)
        distances=np.linalg.norm(a-b[:,None,:],axis=2)
        distances=np.sort(np.where(keep,distances,200.),axis=1)
        result=np.column_stack((b[:,0],np.abs(34-b[:,1]),counts,left,ordered[:,1],ordered[:,3],
                         mid,right,right-left,wide,behind,distances[:,0],distances[:,1],
                         *((distances<=radius).sum(axis=1) for radius in (3.,6.,12.))))
        check(np.isfinite(result).all() and result.shape[1]==len(FIELDS), "nonfinite geometry")
        output[valid]=result
    return output, numbers.astype("u1"), contact


def orient(meta, data, periods, side):
    ids=[i for i,p in enumerate(meta["players"],1) if p["side"]==side and not p["keeper"]]
    coords=data[:,[0,*ids]].astype("f8")
    # Rotation through 180 degrees keeps the absolute distance to a touchline invariant.
    for half in (1,2):
        sign=meta["directions"][half-1]*(1 if side=="H" else -1)
        check(sign in (-1,1), "orientation")
        if sign<0:
            coords[periods==half]=np.array([105.,68.])-coords[periods==half]
    return compute(coords[:,0],coords[:,1:])


def clocks(meta, ticks, epoch, labels):
    # -1 means either in possession or no active reference phase.
    y=np.full((2,len(ticks)),-1,dtype="i1")
    ids=np.full(len(ticks),-1,dtype="<i4")
    issues=[]
    for q in labels:
        start,end=q["start"],q["end"]
        i,j=np.searchsorted(ticks,[start,end])
        use=np.flatnonzero(epoch[i:j]==q["scene"])+i
        check(len(use)>0, "no in-period reference")
        a,b=int(use[0]),int(use[-1])+1
        wrong=int(j-i)-len(use)
        missing=end-start-int(j-i)
        check(0<=a<b<=len(ticks) and b-a==len(use) and ticks[a]>=start and
              ticks[b-1]<end and missing>=0 and (epoch[a:b]==q["scene"]).all() and
              (ids[a:b]<0).all(), "phase timestamps")
        if missing or wrong:
            issues.append(dict(index=q["index"],half=q["scene"],phase=q["phase"],
                       start=start,end=end,first=int(ticks[a]),last=int(ticks[b-1]),
                       wrong=wrong,missing=missing))
        defending=1-SIDES.index(q["owner"])
        kind=q["kind"] if q["kind"] in KINDS else "other"
        y[defending,a:b]=KINDS.index(kind)
        ids[a:b]=q["index"]
    check(((y>=0).sum(axis=0)==(ids>=0)).all(), "one defensive side per live moment")
    return y,ids,issues


def pass_index(rows, meta, ticks, epoch, y):
    release=np.zeros(len(ticks),bool)
    counts=Counter(dict.fromkeys(("total","time","inactive","other","used"),0))
    used=set()
    for q in rows:
        if q["event_type"]!="player_possession" or q["end_type"]!="pass":
            continue
        check(q["match_id"]==meta["key"] and q["event_id"] not in used, "pass identity")
        used.add(q["event_id"])
        counts["total"]+=1
        t=int(q["frame_end"])
        i=int(np.searchsorted(ticks,t))
        if i==len(ticks) or ticks[i]!=t or epoch[i]!=int(q["period"]):
            counts["time"]+=1
        elif max(y[:,i])<0:
            counts["inactive"]+=1
        elif y[1-SIDES.index(meta["sides"][q["team_id"]]),i]<0:
            counts["other"]+=1
        else:
            check(not release[i],"two passes at one time")
            release[i]=True
            counts["used"]+=1
    check(len(used)==counts["used"]+counts["time"]+counts["inactive"]+counts["other"],"pass population")
    return counts,release


def make(key, rev):
    sig=signature(key, rev)
    meta=load(BASE/(key+".json"))
    out={}
    with np.load(BASE/(key+".npz"),allow_pickle=False) as z:
        xy=z["xy"].astype("f8")
        seen=z["seen"]
        ticks=np.rint(z["t"]*10).astype("<i4")
        epoch=z["period"]
    check(meta["key"]==key and meta["rate"]==10 and (np.diff(ticks)>0).all() and
          (np.diff(ticks)[np.diff(epoch)==0]==1).all(),"clock order")
    for view in VIEWS:
        data=np.round(xy,3)
        if view=="seen":data[~seen]=np.nan
        samples=[orient(meta,data,epoch,team)for team in SIDES]
        check(np.array_equal(samples[0][2],samples[1][2]),"ball bounds")
        out[view]=np.stack([q[0]for q in samples])
        out[view+"N"]=np.stack([q[1]for q in samples])
        out[view+"Ball"]=samples[0][2]
        for s in range(2):
            x,n,contact=samples[s]
            check(np.array_equal(x[:,KEYS["players"]]>0,(n>=8)&(n<=10)&contact),"view eligibility")
            # A separate computation on only one row must give the same answer.
            for i in range(0,len(ticks),2003):
                a,b,c=orient(meta,data[i:i+1],epoch[i:i+1],SIDES[s])
                check(np.array_equal(x[i:i+1],a) and b[0]==n[i] and c[0]==contact[i],"past dependence")
    check((out["seenN"]<=out["allN"]).all() and not (out["seenBall"]&~out["allBall"]).any(),"subset")
    # Attach the comparison columns only now. They are never passed into compute().
    label_rows=phases.labels(key,meta)
    y,ids,issues=clocks(meta,ticks,epoch,label_rows)
    with dynamic(key).open(encoding="utf-8-sig",newline="") as stream:
        population,accepted=pass_index(csv.DictReader(stream),meta,ticks,epoch,y)
    out.update(tick=ticks,scene=epoch,truth=y,phase=ids,passed=accepted)
    report=dict(signature=sig, key=key, header=list(FIELDS), title=meta["title"], sides=meta["sides"],
                size=len(ticks),live=int((ids>=0).sum()), sequences=len(label_rows), passes=dict(population),
                boundaries=issues, expected=sum(q["end"]-q["start"] for q in label_rows))
    return finish(TAG,key,report,out)


def run():
    rev=version()
    start=time.monotonic()
    counts=Counter()
    for key in motion.keys():
        if not receipt(TAG,key).is_file():
            make(key,rev)
        doc,_=read(TAG,key,signature(key,rev))
        counts.update(doc["passes"])
        counts.update(size=doc["size"],live=doc["live"],raw=doc["expected"],segments=doc["sequences"],
                      wrong=sum(q["wrong"]for q in doc["boundaries"]),
                      missing=sum(q["missing"] for q in doc["boundaries"]))
        print(key,doc["size"],doc["passes"]["used"],round(time.monotonic()-start,2),flush=True)
    check(counts==Counter(total=16072,time=0,other=156,inactive=23,used=15893,size=1182244,live=630230,
                          wrong=741,missing=140,raw=631111,segments=8834),
          counts)
    check(rev==version(),"reader changed during run")


if __name__=="__main__":
    run()

