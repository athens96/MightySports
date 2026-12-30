"""Time-ordered filtering of the supplied lists. No access to match labels during the hold."""
from __future__ import annotations

from collections import Counter
import math

from common import HERE, OUT, guard, load, save
import footpass_clock as clock
from footpass_clock import need
import footpass_score as score

TAG="footpass-hold"
LEVELS=(1,5,10)
TYPES=("events","pass",*score.SEQUENCES)


def revision():
    return guard(TAG,[HERE/name for name in ("footpass_gap.py","FOOTPASS_GAP.md","footpass_score.py",
                                             "FOOTPASS_SCORE.md","footpass_clock.py")])


def spans(ref):
    values=sorted(b[0]-a[0]for h in ref.values()for a,b in zip(h,h[1:]))
    need(values and values[0]>0,"strict reference clock")
    return dict(n=len(values),sizes={str(p):values[math.ceil(p*len(values)/100)-1]for p in LEVELS})


def settings(info):
    q=info["sizes"]
    t=q["5"]
    return dict(raw=(0,.15,False),low=(0,.5,False),high=(0,.75,False),now=(t,.15,False),
                hold=(t,.15,True),halfNow=(t,.5,False),halfHold=(t,.5,True),
                short=(q["1"],.15,True),long=(q["10"],.15,True))


def stream(packets,span,minimum,wait):
    """Only earlier events are visible at yield, including the complete winning frame."""
    active=None
    best=None
    last=-1
    for frame,rows in packets:
        need(frame>last and all(r[0]==frame for r in rows),"stream clock")
        last=frame
        if active is not None and frame>=active:
            if wait:
                yield best,active
            active=None
        selected=[r for r in rows if r[4]>=minimum]
        if not selected:
            continue
        if span==0:
            for r in selected:
                yield r,frame
            continue
        r=max(selected,key=lambda z:z[4])
        if active is None:
            best=r
            active=frame+span
            if not wait:
                yield r,frame
        elif wait and r[4]>best[4]:
            best=r
    if active is not None and wait:
        yield best,active


def batch(raw,span,minimum,wait):
    rows=sorted([r for r in raw if r[4]>=minimum],key=lambda v:v[0])
    if span==0:
        return [(r,r[0])for r in rows]
    result=[]
    i=0
    while i<len(rows):
        start=rows[i][0]
        j=i+1
        while j<len(rows) and rows[j][0]<start+span:
            j+=1
        v=rows[i:j]
        top=max((r for r in v if wait or r[0]==start),key=lambda r:r[4])
        result.append((top,start+span if wait else start))
        i=j
    return result


def barrier(links,rows,actual,matched):
    inv={b:a for a,b in links.items()}
    anchors=Counter(p[0]for p in rows)
    by_reason=Counter(reverse=0,tie=0,between=0,gap=0)
    for a,b in actual-matched:
        if a not in inv or b not in inv:
            continue
        i,j=inv[a],inv[b]
        x,y=rows[i][0],rows[j][0]
        if x>y:
            by_reason["reverse"]+=1
        elif anchors[x]>1 or anchors[y]>1:
            by_reason["tie"]+=1
        elif j!=i+1:
            by_reason["between"]+=1
        else:
            need(y-x>3*clock.FPS,"other interruption")
            by_reason["gap"]+=1
    return by_reason


def evaluate(key,truth,raw,options,base):
    expected=score.chains(truth)
    stamps={}
    for item in raw:
        stamps.setdefault(item[0],[]).append(item)
    packets=sorted(stamps.items())
    result={}
    baseline=None
    for method,option in options.items():
        series=list(stream(packets,*option))
        need(series==batch(raw,*option),"prefix parity")
        # Preserve original file order for equal-score ties in the published primary evaluation.
        positions={id(e):i for i,e in enumerate(raw)}
        ordered=sorted((r for r,t in series),key=lambda r:positions[id(r)])
        pairs,metrics=score.match_scores(truth,ordered,score.SETTINGS["actor"])
        rows=[e for e,t in series]
        loc={id(e):i for i,e in enumerate(rows)}
        links={loc[id(ordered[i])]:j for i,j in pairs.items()}
        calls=score.chains(rows)
        quality,combined=score.sequence_scores(truth,rows,links,expected,calls)
        if method=="raw":
            need(quality==base["chains"] and metrics==base["events"]["actor"],"published replay")
            baseline=combined["carry"]
        blocked=barrier(links,rows,expected["carry"],combined["carry"])
        need(blocked.total()==quality["carry"]["interrupted"],"all interruptions partitioned")
        use=combined["carry"]
        wait=Counter(str(t-e[0])for e,t in series)
        need(sum(wait.values())==len(rows) and all(0<=int(k)<=option[0]for k in wait),"wait scope")
        result[method]=dict(counts=dict(events=clock.add(metrics.values()),**{"pass":metrics["pass"]},**quality),
                            barrier=blocked,wait=dict(wait),
                            delta=dict(kept=len(use&baseline),new=len(use-baseline),lost=len(baseline-use),
                                       neither=len(expected["carry"])-len(use|baseline)))
    return result


def run():
    doc=clock.originals()
    info=spans(doc["train"]["events"])
    cfg=settings(info)
    results={}
    for game in score.read():
        for period in game["halves"]:
            key=f'game_{game["game"]}_H{period["period"]}'
            actual=doc["val"]["events"][key]
            values={}
            for name in clock.MODELS:
                values[name]=evaluate(key,actual,doc[name]["events"][key],cfg,period["models"][name])
            results[key]=values
    save(OUT/TAG/"wait.json",dict(revision=revision(),scores=score.revision(),info=info,halves=results))


def read():
    d=load(OUT/TAG/"wait.json")
    need(d["revision"]==revision() and d["scores"]==score.revision() and len(d["halves"])==6,"hold revision")
    return d


if __name__=="__main__":
    run()
    d=read()
    print(d["info"])
    for model in clock.MODELS:
        for label in settings(d["info"]):
            rows=[r[model][label]for r in d["halves"].values()]
            b=clock.add(r["counts"]["carry"]for r in rows)
            print(model,label,b["tp"],b["pred"],b["ref"],b["interrupted"],clock.add(r["delta"]for r in rows))
