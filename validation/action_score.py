"""Pair real pass trajectories with the exact events supporting live tactical criteria."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import csv
from itertools import pairwise
import math

from common import OUT,HERE,load,save,guard,file_hash
import action_trace as run
from combinations import FOLDER,variants
from feeds import SKILL,BASE,games,source
from matchers import pair
from phase_overlap import labels
from playback import path
from score_combinations import links,skill

TAG="actions"
GROUPS=("direct","switch","wing","tiki")
STEPS=("reference","matched","card","examined","qualified","top","single")
INDEX=("examined","qualified","top","single")


def opening(meta):
    key=meta["key"]
    phases=[r for r in labels(key,meta)if r["phase"]=="direct"]
    source=SKILL/f"{key}_dynamic_events.csv"
    at=defaultdict(list);by=defaultdict(list)
    with source.open(encoding="utf-8-sig",newline="")as stream:
        for q in csv.DictReader(stream):
            if q["event_type"]!="player_possession":
                continue
            by[int(q["phase_index"])].append(q)
            at[int(q["period"]),meta["sides"][q["team_id"]],int(q["frame_end"])].append(q)
    result={}
    outcomes=Counter()
    for r in phases:
        keys=at[r["scene"],r["owner"],r["start"]]
        group=by[r["index"]]
        if not keys:
            outcomes["later"if group else"absent"]+=1
            continue
        assert len(keys)==1
        x=keys[0]
        assert x in group and x["team_in_possession_phase_type"]=="direct"
        key=x["event_id"]
        kind=x["pass_outcome"]if x["end_type"]=="pass"else x["end_type"]
        assert kind in ("successful","unsuccessful","clearance","offside")
        outcomes[kind]+=1
        if kind=="successful":
            assert key not in result
            result[key]=r["index"]
    assert sum(outcomes.values())==len(phases)
    return result,dict(outcomes)


def lane(y):
    return -1 if y<68/3 else 1 if y>136/3 else 0


def profile(row,meta):
    if row['a']is None or row['b']is None:
        return None
    w,h=meta["pitch"]
    def scaled(p):
        return (p[0]*105/w+52.5,34-p[1]*68/h)
    a,b=scaled(row["a"]),scaled(row["b"])
    d=meta["directions"][row["scene"]-1]*(1 if row["side"]=="H"else -1)
    length=math.dist(a,b)
    forward=(b[0]-a[0])*d
    depth=d*(b[0]-52.5)
    duration=round(row["t"]-row["from"],6)
    lateral=abs(b[1]-a[1])
    flank=lane(a[1])*lane(b[1])
    return dict(length=length,advance=forward,width=lateral,duration=duration,
                direct=length>=25 and forward>=20 and(duration<=3 or depth>0),
                switch=flank==-1 and lateral>=28 and duration<=3,
                wing=flank==1 and(5<=length<=20 or min(b[1],68-b[1])<=12))


def candidates(refs,computed):
    for i,(r,q)in enumerate(zip(refs,computed,strict=True)):
        if q is None:
            continue
        for name in GROUPS[:3]:
            if q[name]:
                yield name,(i,)
        if i>=3:
            rows=refs[i-3:i+1]
            if (all(computed[i-3:i+1])and all(links(x,y)for x,y in pairwise(rows))and r["t"]-rows[0]["from"]<=8.000001
                    and max(p["length"]for p in computed[i-3:i+1])<=18
                    and len({j for v in rows for j in (v["track"],v["other"])})>=3):
                yield "tiki",tuple(range(i-3,i+1))


def key_for(row,kind):
    ids=row["ids"]
    if kind=="switch":
        return (row["cross"],)if row["cross"]else None
    if kind=="tiki":
        return tuple(ids[-4:])if len(ids)>=4 else None
    return (ids[-1],)if ids else None


def events_for(trace):
    outcomes={s:{}for s in GROUPS}
    for row in trace["actors"]:
        for k in GROUPS:
            word=key_for(row,k)
            level=row["levels"].get(k,0)
            if not word:
                assert not level
                continue
            assert len(set(word))==len(word)
            r=outcomes[k].setdefault(word,dict(level=-1,first=row["t"],qualifiedAt=None))
            if level>r["level"]:
                r.update(level=level,test=row["tests"][k],peak=row["t"])
            if level and r["qualifiedAt"]is None:
                r["qualifiedAt"]=row["t"]
    return outcomes


def checked_log(key,tag,hz,seen,signature):
    detail=load(run.where(key,hz,seen))
    frozen=path(key,hz,seen)
    snap=load(frozen)
    assert detail["version"]==dict(engine=snap["version"]["impl"],diagnostic=signature,
              events=file_hash(frozen),data=file_hash(BASE/(key+".npz")))
    cards=load(FOLDER/tag/f"{key}.json")
    assert cards["stamp"]["events"]==detail["version"]["events"]
    ids=[row for card in cards["cards"]for row in card["passes"]]
    assert len(ids)==len(set(ids))
    return detail,[e for e in snap["events"]if e["type"]=="pass"],set(ids)


def phases_of_action(record,any_match,is_card):
    level=record["level"]if record else -1
    if record:
        assert any_match
    return dict(reference=True,matched=any_match,card=is_card,
                **{x:level>=j for j,x in enumerate(INDEX)})


def score(key,tag,hz,seen,refs,n,opener,counts,stats,signature):
    trace,pred,cards=checked_log(key,tag,hz,seen,signature)
    joined=pair(pred,refs,times=("from","t"))
    link={j:pred[i]["id"]for i,j in joined}
    assert len(link)==len(joined)==len(set(link.values()))
    counts_by_kind={k:Counter(dict.fromkeys(STEPS,0))for k in GROUPS}
    display=events_for(trace)
    verified=Counter(dict.fromkeys(STEPS,0))
    initial={i:opener[q["id"]]for i,q in enumerate(refs)if q["id"]in opener}
    examples=[]
    unique=set()
    for kind,idx in candidates(refs,stats):
        labels=tuple(link.get(i)for i in idx)
        q=display[kind].get(labels)
        path_state=phases_of_action(q,None not in labels,all(v in cards for v in labels))
        counts_by_kind[kind].update(path_state)
        if path_state["matched"]:
            assert (kind,labels)not in unique
            unique.add((kind,labels))
        left,right=idx[0],idx[-1]
        a,b=refs[left],refs[right]
        direct=kind=="direct"and left in initial
        if direct:
            verified.update(path_state)
        if kind=="direct"or q and q["level"]>0:
            xy=stats[right]
            examples.append(dict(kind=kind,scene=a["scene"],side=a["side"],begin=a["from"],end=b["t"],
                       length=round(xy["length"],2),advance=round(xy["advance"],2),
                       opening=initial.get(left)if direct else None,state=path_state,
                       confirmed=q["qualifiedAt"]if q else None,conditions=q["test"]if q else None))
    counts_by_kind={k:dict(q)for k,q in counts_by_kind.items()}
    coverage={}
    for k,z in counts_by_kind.items():
        outputs=display[k]
        coverage[k]={name:sum(r["level"]>=i for r in outputs.values())for i,name in enumerate(INDEX)}
        assert z["reference"]>=z["matched"]>=z["examined"]>=z["qualified"]>=z["top"]>=z["single"]
        assert z["matched"]>=z["card"]
        assert all(z[tag]<=coverage[k][tag]for tag in INDEX)
    assert verified["reference"]<=len(initial)<=counts.get("successful",0)
    cuts=len(trace["sparse"])*2
    return dict(tag=tag,key=key,rate=hz,visible=seen,full=n,ready=len(refs),located=sum(q is not None for q in stats),detected=len(pred),both=len(link),
                clocks=len(trace["frames"])*2,cut=cuts,steps=counts_by_kind,outputs=coverage,
                opening=dict(types=counts,ready=len(initial),located=sum(stats[i]is not None for i in initial),steps=dict(verified)),examples=examples)


def prepare(key):
    meta=load(BASE/f"{key}.json")
    opener,counts=opening(meta)
    refs,n=skill(meta)
    computed=[profile(r,meta)for r in refs]
    return refs,n,opener,counts,computed


def run_all():
    p=argparse.ArgumentParser()
    p.add_argument("--keys",nargs="+")
    args=p.parse_args()
    sig=run.signature()
    guard(TAG,[HERE/"action_score.py",HERE/"ACTIONS.md",HERE/"ACTIONS_SCORE.md",HERE/"phase_overlap.py",
               HERE/"score_combinations.py",HERE/"reference.py",HERE/"matchers.py"])
    valid=[k for k in games()if source(k)=="skill"]
    for key in args.keys or valid:
        assert key in valid
        ref=prepare(key)
        for tag,hz,seen in variants(key):
            out=score(key,tag,hz,seen,*ref,sig)
            save(OUT/TAG/tag/(key+".json"),out)
            print(tag,key,out["ready"],out["both"],len(out["examples"]),flush=True)
    assert sig==run.signature()


if __name__=="__main__":
    run_all()
