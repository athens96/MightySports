"""Match fixed alternative clocks to external passes; keep redundant conditions auditable."""
from __future__ import annotations

import argparse
from collections import Counter
from itertools import pairwise
import math
import time

import numpy as np

from common import HERE,RAW,OUT,guard,load,save,file_hash,rates
from feeds import BASE
from matchers import pair,rate
import dfl_retime as retime
import pass_grid as grid
import playback
import reference
import score_combinations as combos
from score_coordinates import variant

TAG="clock-score"
THRESHOLDS=(.3,.6,1.)
STAGES=("player","ball","radius","owner","contact")
FIELDS=("start","end","both")
METHODS=grid.ALL
EPS=1.e-6


def version():
    return guard(TAG,[HERE/f for f in ("score_pass_grid.py","pass_grid.py","PASS_GRID.md","dfl_retime.py",
                 "score_combinations.py","feeds.py","playback.py","score_coordinates.py","matchers.py","reference.py")])


def references(meta,seen):
    kind=meta["source"]
    master=reference.read(meta)["passes"]
    if kind=="dfl":
        external=retime.events(RAW/"sportec"/(meta["key"]+".parquet"))
        _,same=retime.connect(meta,master,external)
        groups={"utc":[a for a,b in same],"aligned":[b for a,b in same]}
    elif kind=="skill":
        full,n=combos.skill(meta)
        if n!=len(master) or {s["id"]for s in full}-{s["id"]for s in master}:
            raise ValueError("two-ended reference set changed")
        label="seen"if seen else"full"
        groups={label:master,label+"Ends":full}
    elif kind=="metrica":
        full,n=combos.metrica(meta)
        if n!=len(master)or len(full)!=len(master):
            raise ValueError("missing endpoints")
        groups={"metrica":full}
    else:
        raise ValueError(kind)
    for arm,refs in groups.items():
        if len(set(q["id"]for q in refs))!=len(refs):
            raise ValueError(("duplicate event",arm))
    return master,groups


def validate_native(meta,seen,master,signals):
    for name,hz,rad in (("native",10,"native"),("wide",10,"diagnostic"),("first",5,"native"),("firstNear",5,"diagnostic")):
        doc=signals[name]
        pred=doc["passes"]
        key=meta["key"]
        tag=variant(meta,hz,seen)
        known=load(OUT/"sensitivity"/tag/(key+".json"))[rad]
        times=("from","t")if meta["source"]=="metrica"else ("from",)
        q=rate(pred,master,pair(pred,master,times=times))
        if any(known[k]!=v for k,v in q.items())or known["owner"]!=doc["owners"]:
            raise ValueError(("previous detector disagreement",key,name,q,known))


def endpoints(times,halves,coords,active,refs,trace,radius):
    """Inspect only after the event sequence is frozen. Counts are nested per endpoint."""
    # Coordinates are the same rounded doubles as playback.observations.
    t=times[active]
    per=halves[active]
    people=coords[active]
    b=people[:,0]
    valid=np.isfinite(b).all(axis=1)&(b[:,0]>=0)&(b[:,0]<=105)&(b[:,1]>=0)&(b[:,1]<=68)
    contacts={(int(scene),float(tick)):actor for scene,tick,actor,known in trace["contacts"]}
    if len(contacts)!=len(trace["contacts"]):
        raise ValueError("reused contact")
    n=len(t)
    owners=np.zeros(n,dtype=np.int32)
    checked=np.zeros(n,dtype=np.int32)
    # Use the product method for any decision close enough for rounding to matter.
    xy=people[:,1:]
    distances=np.hypot(xy[:,:,0]-b[:,None,0],xy[:,:,1]-b[:,None,1])
    diffs=np.where(np.isfinite(distances),distances,np.inf)
    near=diffs.argmin(axis=1)
    closest=diffs[np.arange(n),near]
    diffs[np.arange(n),near]=np.inf
    second=diffs.min(axis=1)
    ok=valid&(closest<=radius)&(second>=closest+.25)
    owners[ok]=near[ok]+1
    finite=valid & np.isfinite(closest)
    with np.errstate(invalid="ignore"):
        border=finite & ((np.abs(closest-radius)<1.e-9)|(np.abs(second-closest-.25)<1.e-9))
    for j in np.flatnonzero(border):
        p=[[a,None,None,0,0,0,0,x,y]for a,(x,y)in enumerate(people[j,1:].tolist(),1)if math.isfinite(x)]
        owners[j]=playback.identified(p,b[j].tolist(),radius,.25) or 0
    if np.sum(owners!=0)!=trace["owners"]or n!=trace["frames"]:
        raise ValueError("different contact candidates")
    for i,(h,v)in enumerate(zip(per.tolist(),t.tolist(),strict=True)):
        checked[i]=contacts.get((h,v),0)
    if np.sum(checked!=0)!=len(contacts)or np.any((checked!=0)&(owners!=checked)):
        raise ValueError("contact without a candidate")
    result=[]
    for q in refs:
        row=[]
        for tkey,who in (("from","track"),("t","other")):
            x=q[tkey]
            k=q[who]
            left,right=np.searchsorted(t,[x-.6-EPS,x+.6+EPS])
            actor=people[left:right,k]
            has=np.isfinite(actor).all(axis=1)&(per[left:right]==q["scene"])
            ball=has&valid[left:right]
            same=owners[left:right]==k
            # The actor need not be closest to pass the radius-only check.
            distance=any(math.dist(a,c)<=radius for a,c,mask in zip(
                         actor.tolist(),b[left:right].tolist(),ball.tolist(),strict=True)if mask)
            values=[bool(has.any()),bool(ball.any()),distance,bool((same&has).any()),
                    bool(((checked[left:right]==k)&has).any())]
            if values!=sorted(values,reverse=True):
                raise ValueError("non-nested contact steps")
            row.append(sum(values))
        result.append([*row,min(row)])
    return result


def traces(meta,seen,refs,signals):
    t,p,m=playback.selected(meta,10,seen)
    values=np.round(m.astype("f8"),3)
    a=grid.first_in_bucket(t)
    masks={"first":a,"second":~a,"full":np.ones(len(a),bool)}
    out={}
    for name,(hz,r)in grid.TIMERS.items():
        kind="full"if hz==10 else name.removesuffix("Near")
        out[name]=endpoints(t,p,values,masks[kind],refs,signals[name],r)
    return out


def score_method(signal,refs,with_ends,windows,levels=None):
    predictions=signal["passes"]
    times=("from","t")if with_ends else ("from",)
    sets={u:pair(predictions,refs,tol=u,times=times)for u in THRESHOLDS}
    matched=sets[.6]
    q=rate(predictions,refs,matched)
    if not len(sets[.3])<=q["tp"]<=len(sets[1.]):
        raise ValueError("timing tolerance")
    matches={j:i for i,j in matched}
    latency=[round(x["known"]-x["t"],5)for x in predictions]
    if any(x<=0 or x>1.1 for x in latency):
        raise ValueError("noncausal display")
    out=dict(score=q,tight=len(sets[.3]),loose=len(sets[1.]),
             hits="".join("1"if i in matches else"0"for i in range(len(refs))),
             delays=dict(Counter(str(round(v*1000))for v in latency)),
             foundDelays=dict(Counter(str(round(latency[i]*1000))for i,j in matched)))
    if levels is not None:
        if any(levels[j][2]!=len(STAGES) for j in matches):
            raise ValueError("pass without both contacts")
        out["levels"]=["".join(str(x[a])for x in levels)for a in range(3)]
    if with_ends:
        bins={key:dict(n=0,all=0,chain=0)for key in combos.GROUPS}
        for group,ids,_ in windows:
            bucket=bins[group]
            bucket["n"]+=1
            if all(k in matches for k in ids):
                bucket["all"]+=1
                bucket["chain"]+=int(all(matches[b]==matches[a]+1 for a,b in pairwise(ids)))
        out["windows"]=bins
    return out


def dest(key,seen):
    return OUT/TAG/(grid.tag(key,seen)+".json")


def check_sample(meta,seen,tag,row,ends):
    key=meta["key"]
    for kind,hz in grid.LIVE.items():
        q=row["methods"][kind]
        if ends:
            past=load(OUT/combos.TAG/variant(meta,hz,seen)/(key+".json"))
            if (past["matches"],past["verified"],past["pred"])!=(q["score"]["tp"],row["labels"],q["score"]["pred"]):
                raise ValueError("changed endpoint labels")
            for k,ratio in q["windows"].items():
                b=past["bins"][k]
                if (b["ref"],b["matched"])!=(ratio["n"],ratio["all"])or b["ordered"]>ratio["chain"]:
                    raise ValueError("changed reference chains")
        elif meta["source"]=="dfl":
            comparator=load(OUT/retime.TAG/(key+".json"))["byRate"][str(hz)]["all"][tag]
            if any(comparator[k]!=v for k,v in q["score"].items()):
                raise ValueError("unexpected DFL release")
        else:
            comparator=load(OUT/"passes"/variant(meta,hz,seen)/(key+".json"))["primary"]
            if comparator!=q["score"]:
                raise ValueError("changed pass population")


def assess(key,seen,run_rev,sig):
    meta=load(BASE/(key+".json"))
    doc=grid.read(key,seen,run_rev)
    signals=doc["methods"]
    master,groups=references(meta,seen)
    validate_native(meta,seen,master,signals)
    details={}
    for kind,d in signals.items():
        detail={k:v for k,v in d.items()if k not in ("passes","contacts")}
        if "contacts"in d:
            detail["contacts"]=len(d["contacts"])
        details[kind]=detail
    data={}
    for tag,refs in groups.items():
        ends=tag.endswith("Ends")or tag=="metrica"
        counts=traces(meta,seen,refs,signals)if ends else {}
        windows=list(combos.windows(refs))if ends else None
        scores={k:score_method(s,refs,ends,windows,counts.get(k))for k,s in signals.items()}
        labels="".join({"flat":"f","high":"h"}.get(r.get("height"),"-")for r in refs)
        line="".join({True:"Y",False:"N",None:"-"}.get(r.get("line"),"-")for r in refs)
        row=dict(labels=len(refs),heights=labels,line=line,methods=scores,ends=ends)
        check_sample(meta,seen,tag,row,ends)
        data[tag]=row
    return dict(key=key,seen=seen,title=doc["title"],version=sig,results=data,conditions=details,
                input=file_hash(grid.destination(key,seen)))


def checked(key,seen,rev):
    q=load(dest(key,seen))
    if q["version"]!=rev or (q["key"],q["seen"])!=(key,seen)or q["input"]!=file_hash(grid.destination(key,seen)):
        raise ValueError("source changed")
    for part in q["results"].values():
        for name,s in part["methods"].items():
            if len(s["hits"])!=part["labels"]or set(s["hits"])-set("01")or s["hits"].count("1")!=s["score"]["tp"]:
                raise ValueError("different hit counts")
            if any(sum(s[k].values())!=s["score"][r] for k,r in (("delays","pred"),("foundDelays","tp"))):
                raise ValueError("latency sample size")
            if rates(*(s["score"][k]for k in ("tp","pred","ref")))!=s["score"]:
                raise ValueError("incorrect rates")
            if name in grid.TIMERS and part["ends"]:
                rows=s["levels"]
                if len(rows)!=3 or any(len(a)!=part["labels"]or set(a)-set("012345")for a in rows):
                    raise ValueError("contact counts")
                if any(min(a,b)!=c for a,b,c in zip(*rows,strict=True)):
                    raise ValueError("pair stage")
    return q


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("keys",nargs="*")
    keys=cli.parse_args().keys
    if set(keys)-set(grid.games()):
        raise ValueError("unknown input")
    rev=version()
    run_rev=grid.version()
    start=time.monotonic()
    for key,seen in grid.variants():
        if keys and key not in keys:
            continue
        where=dest(key,seen)
        if not where.is_file():
            save(where,assess(key,seen,run_rev,rev))
        q=checked(key,seen,rev)
        for name,s in q["results"].items():
            print(key,name,*(s["methods"][k]["score"]["tp"]for k in grid.ALL),
                  round(time.monotonic()-start,1),flush=True)
    assert rev==version()and run_rev==grid.version()


if __name__=="__main__":
    run()

