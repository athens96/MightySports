"""Score both pass endpoints. Matching is one-to-one within half and directed player pair."""
from __future__ import annotations

from collections import Counter, defaultdict
import math

import numpy as np

from common import OUT, HERE, file_hash, guard, load, save, rates
from feeds import BASE
from matchers import pair
import playback
import pass_grid as grid
import pass_motion as motion
import endpoint_labels as labels

TAG="two-ends"
ORIGINAL={"native":10,"first":5,"raw":25}
ARMS=(*ORIGINAL,"wide","long")
TOL=(.2,.6,1.)
ENDS=("from","t")
PARTITION=("both","taken","start","end","sender","receiver","unlinked")
STAGES=("ref","left","right","both","ordered","chain")
EPS=1.e-6


def version():
    return guard(TAG,[HERE/x for x in ("ENDPOINTS.md","metrica12.py","endpoint_labels.py","endpoint_score.py",
                            "matchers.py","common.py","reference.py","dfl_retime.py","score_combinations.py",
                            "feeds.py","playback.py","pass_grid.py","pass_motion.py")])


def destination(key):
    return OUT/TAG/(key+".json")


def signature(key,rev):
    files=[*labels.inputs(key),BASE/(key+".npz"),BASE/(key+".json"),
           grid.destination(key,False),motion.target(key,False),
           *(playback.path(key,v,False)for v in ORIGINAL.values())]
    return dict(code=rev,inputs=[file_hash(p)for p in files])


def predictions(key,impl,prior,past):
    frames={}
    actors=load(BASE/(key+".json"))["players"]
    expected=dict(impl=impl,inputs=file_hash(BASE/(key+".json")),runner=file_hash(HERE/"playback.py"),
                  desk=file_hash(HERE/"desk.mjs"))
    methods={}
    for arm,rate in ORIGINAL.items():
        doc=load(playback.path(key,rate,False))
        if doc["version"]!=expected or (doc["key"],doc["visible"],doc["rate"])!=(key,False,rate):
            raise ValueError("playback signature")
        methods[arm]=[{k:r[k]for k in ("scene","side","track","other","from","t","known")}
                      for r in doc["events"]if r["type"]=="pass"]
        frames[arm]=doc["counts"]
    expanded=grid.read(key,False,prior)["methods"]
    alternate=motion.read(key,False,past)["runs"]
    for arm in ("native","first"):
        if methods[arm]!=expanded[arm]["passes"]:
            raise ValueError("not the same predictions")
    if expanded["wide"]["passes"]!=alternate["wide"]["passes"]:
        raise ValueError("radius changed with time")
    methods["wide"]=expanded["wide"]["passes"]
    methods["long"]=alternate["long"]["passes"]
    for arm,items in methods.items():
        if any(p["from"]>=p["t"] or p["t"]>=p["known"] or p["track"]==p["other"]
               or any(actors[p[field]-1]["side"]!=p["side"]for field in ("track","other"))for p in items):
            raise ValueError("wrong player or causal time")
        if any(a["known"]>b["known"]or a["scene"]>b["scene"]for a,b in zip(items,items[1:])):
            raise ValueError("out of order")
    return methods,frames


def distances(meta,refs):
    # Nominal frame and actual physical distance. Do not choose the closest point in a window.
    t,h,xy=playback.selected(meta,25,False)
    data={}
    for field,target in zip(ENDS,("track","other"),strict=True):
        moment=[q[field]for q in refs]
        idx=np.searchsorted(t,moment)
        if not (np.array_equal(t[idx],moment) and np.array_equal(h[idx],[q["scene"]for q in refs])):
            raise ValueError("annotated endpoint missing on native clock")
        actor=xy[idx,[q[target]for q in refs]]
        ball=xy[idx,0]
        err=np.linalg.norm(actor-ball,axis=1)
        data[field]=[round(float(v),4)if math.isfinite(v)else None for v in err]
    data["attached"]=sum(a==0 and b==0 for a,b in zip(*data.values(),strict=True))
    data["missing"]=sum(a is None or b is None for a,b in zip(data["from"],data["t"],strict=True))
    return data


def limits(meta):
    t,h,_=playback.selected(meta,25,False)
    return {i:(float(t[h==i][0]),float(t[h==i][-1]+.04)) for i in (1,2)}


def controls(meta,range_by_half,events):
    team=defaultdict(list)
    for j,q in enumerate(meta["players"],1):
        team[q["side"]].append(j)
    shift=[]
    wrong=[]
    for e in events:
        group=team[e["side"]]
        step=group.index(e["other"])
        candidate=next(v for v in group[step+1:]+group[:step]if v!=e["track"])
        wrong.append(dict(e,other=candidate))
        lo,hi=range_by_half[e["scene"]]
        delta=(e["from"]-lo+60)%(hi-lo)+lo-e["from"]
        shift.append({**e,**{key:e[key]+delta for key in ("from","t","known")}})
    return {"wrong":wrong,"shift":shift}


def partition(items,refs,pairs):
    chosen={i for i,_ in pairs}
    result=Counter(dict.fromkeys(PARTITION,0))
    by_actor=defaultdict(list)
    by_receiver=defaultdict(list)
    for q in refs:
        by_actor[q["scene"],q["side"],q["track"]].append(q)
        by_receiver[q["scene"],q["side"],q["other"]].append(q)
    for i,p in enumerate(items):
        if i in chosen:
            result["both"]+=1
            continue
        group=(p["scene"],p["side"])
        same=by_actor[group+(p["track"],)]
        person=[q for q in same if q["other"]==p["other"]]
        def close(q,k):
            return abs(q[k]-p[k])<=.6+EPS
        if any(close(q,"from") and close(q,"t")for q in person):
            reason="taken"
        elif any(close(q,"from")for q in person):
            reason="start"
        elif any(close(q,"t")for q in person):
            reason="end"
        elif any(close(q,"from")for q in same):
            reason="sender"
        elif any(close(q,"t")for q in by_receiver[group+(p["other"],)]):
            reason="receiver"
        else:
            reason="unlinked"
        result[reason]+=1
    if sum(result.values())!=len(items):
        raise ValueError("unexplained pass")
    return dict(result)


def sequences(refs,pairs):
    invert={j:i for i,j in pairs}
    counts=Counter(dict.fromkeys(STAGES,0))
    for j,(a,b)in enumerate(zip(refs,refs[1:])):
        if (a["scene"]!=b["scene"]or a["side"]!=b["side"]or a["other"]!=b["track"]
                or not -EPS<=b["from"]-a["t"]<=4+EPS or a["from"]>=a["t"]or b["from"]>=b["t"]):
            continue
        counts["ref"]+=1
        counts["left"]+=int(j in invert)
        counts["right"]+=int(j+1 in invert)
        if j not in invert or j+1 not in invert:
            continue
        counts["both"]+=1
        step=invert[j+1]-invert[j]
        counts["ordered"]+=int(step>0)
        counts["chain"]+=int(step==1)
    return dict(counts)


def clock_audit(items,refs):
    joined=[v for v in refs if v.get("join")=="common"]
    if not joined:
        return None
    controls={}
    for stamp in labels.METHODS:
        current=[{**v,"from":v[stamp]}for v in joined]
        close=pair(items,current,.6)
        hit=sorted(j for _,j in close)
        controls[stamp]=dict(hit=hit,raw=[round(e[stamp]-e["reviewed"],4)for e in joined],
                byTime={str(t):len(pair(items,current,t))for t in TOL})
    return dict(n=len(joined),scores=controls)


def compare(items,refs,others):
    at={}
    modes={"both":ENDS,"start":("from",),"end":("t",)}
    for label,times in modes.items():
        matches=[pair(items,refs,t,times=times)for t in TOL]
        counts=list(map(len,matches))
        if sorted(counts)!=counts:
            raise ValueError("unstable threshold")
        at[label]=counts
        if label=="both":
            pairs=matches[1]
    hit=sorted(j for _,j in pairs)
    cases=[]
    for i,j in pairs:
        u,v=items[i],refs[j]
        cases.append([j,round(u["from"]-v["from"],5),round(u["t"]-v["t"],5),round(u["known"]-u["t"],5)])
    if any(abs(s)>.6+EPS or abs(e)>.6+EPS or latency<=0 for _,s,e,latency in cases):
        raise ValueError("unexpected timing")
    negative={name:len(pair(q,refs,.6,times=ENDS))for name,q in others.items()}
    nonzero={i for i,e in enumerate(refs)if e["t"]>e["from"]}
    return dict(**rates(len(pairs),len(items),len(refs)),sensitivity=at,hits=hit,timing=cases,
                checks=negative,errors=partition(items,refs,pairs),linked=sequences(refs,pairs),
                simultaneousHits=len(set(hit)-nonzero),clock=clock_audit(items,refs))


def score(key,sig,readers):
    meta=load(BASE/(key+".json"))
    methods,counts=predictions(key,*readers)
    refs,quality=labels.fetch(meta)
    obs=distances(meta,refs)
    bounds=limits(meta)
    results={name:compare(items,refs,controls(meta,bounds,items))for name,items in methods.items()}
    if quality["passes"]!=len(refs) or not all(q["tp"]==q["errors"]["both"]for q in results.values()):
        raise ValueError("inconsistent result")
    return dict(key=key,title=meta["title"],group=labels.group(key),signature=sig,source=quality,counts=counts,
        extra=sum(map(len,meta.get("extra",{}).values())),positions=obs,methods=results)


def checked(key,revision):
    got=load(destination(key))
    if got["key"]!=key or got["signature"]!=signature(key,revision):
        raise ValueError("different match")
    return got


def main():
    revision=version()
    readers=playback.versions(),grid.version(),motion.version()
    for key in labels.KEYS:
        out=destination(key)
        if not out.is_file():
            sig=signature(key,revision)
            doc=score(key,sig,readers)
            if signature(key,revision)!=sig:
                raise ValueError("different inputs")
            save(out,doc)
        doc=checked(key,revision)
        print(key,doc["source"]["passes"],{k:[r["tp"],r["pred"]]for k,r in doc["methods"].items()},flush=True)


if __name__=="__main__":
    main()

