"""Pair original and modified contact inputs on the same annotated deliveries."""
from __future__ import annotations
from collections import Counter
from itertools import product
import time
import numpy as np

from common import OUT,HERE,guard,load,file_hash,save
import delivery_inputs as variants
import delivery_score as review
from delivery_score import labels,board,require,STYLES,WINDOWS

TAG="delivery-change"
METHODS=("native","first","wide","long")
PAIRED=(("native","first"),("native","wide"),("native","long"),("wide","long"),("first","long"))
FILE=OUT/TAG/"summary.json"
ITER=10000


def version():
    return guard(TAG,[HERE/k for k in ("DELIVERY_INPUTS.md","delivery_tuning.py","delivery_inputs.py",
        "delivery_board.py","delivery_score.py","delivery_truth.py","matchers.py","camera_inventory.py","common.py")])


def signature():
    return dict(code=version(),analysis=review.version(),experiment=variants.version(),generated=file_hash(variants.REPORT),
        original=file_hash(board.SUMMARY),ref=file_hash(labels.SUMMARY),
        benchmark={k:file_hash(review.path(k))for k in board.roster()})


def namesets():
    generated=load(variants.REPORT)
    require(generated["signature"]==variants.version()and len(generated["outputs"])==92,"all experimental inputs")
    return review.meta(),generated


def load_record(key,seen,mode,meta):
    source,changes=meta
    if mode in variants.ARMS:
        p=variants.path(key,seen,mode)
        require(file_hash(p)==changes["outputs"][p.name]["digest"],"same changed stream")
        events,out=variants.read(key,seen,mode,changes["signature"])
    else:
        rate=5 if mode=="first"else 10
        tag=next(t for t,h,v in board.trials(key)if v==seen and h==rate)
        require(source[2][key,tag]==file_hash(board.path(key,tag)),"same original trace")
        _,raw,out=board.read(key,tag,rate,seen,source[0]["app"],source[0]["code"])
        events=raw["events"]
    events=[e for e in events if e["type"]=="pass"]
    require([e["id"]for e in events]==[q["id"]for q in out["answers"]],"ordered stream")
    return events,out


def arm(key,method,seen,data,earlier,meta):
    events,replay=load_record(key,seen,method,meta)
    answers=replay["answers"]
    calls=[e["known"]-e["t"]for e in events]
    top=dict(n=len(events),prefix=replay["checks"],delay=sum(calls),immediate=sum(d<=.12+1e-6 for d in calls),
        slow=sum(d>.2+1e-6 for d in calls),auto=sum(bool(q["seen"]["direction"])for q in answers),
        correct=sum(q["seen"]["direction"]==q["sign"]for q in answers),ready=sum(q["seen"]["ready"]for q in answers),
        tied=sum(len(q["seen"]["best"])>1 for q in answers),ranked=sum(bool(q["seen"]["best"])for q in answers))
    board_labels=[dict(view=v,kind=k,**review.catalogue(answers,v,k)) for v,k in product(board.VIEWS,replay["names"])]
    results=[]
    supports={}
    native=method in ("native","first")
    if native:
        reference=next(c for c in earlier["results"]if c["rate"]==(5 if method=="first"else 10)and c["observed"]==seen)
        overlap=dict(n="n",prefix="prefix",auto="auto",correct="correct",ranked="choices",tied="joint",ready="ready")
        require(all(top[a]==reference["checks"][b]for a,b in overlap.items())and
                reference["catalogue"]==board_labels,"unchanged non-tuned replay")
    for window in WINDOWS:
        links=review.correspond(events,data,window)
        for view,kind in product(board.VIEWS,STYLES):
            c=Counter()
            for side in ("H","A"):
                counts=review.metrics(events,answers,data,links,view,kind,side)
                if native:
                    old=next(r for r in reference["rows"]if (r["view"],r["side"],r["kind"],r["gate"])==(view,side,kind,window))
                    require(counts=={k:old[k]for k in counts},"unchanged scored passes")
                c.update(counts)
            results.append(dict(gate=window,view=view,kind=kind,**c))
            if window=="600"and view=="seen":
                valid={data[j]["id"]for i,j in links.items()if kind in answers[i][view]["alone"]
                        and kind in answers[i][view]["eligible"]and data[j]["checks"]["actor"][kind]is True}
                require(len(valid)==c["tp"],"unique linked reference ids")
                supports[kind]=dict(items=valid,pred=c["qualified"],ref=c["ref"])
    return dict(method=method,summary=top,styles=board_labels,metrics=results),supports


def retention(a,b):
    require(a["ref"]==b["ref"],"common annotated pass scope")
    both=a["items"]&b["items"]
    return dict(ref=a["ref"],pred=a["pred"],later=b["pred"],same=len(both),loss=len(a["items"]-both),
            gain=len(b["items"]-both))


def evaluate(key,seen,meta,earlier,data):
    keep={}
    series=[]
    for method in METHODS:
        group,sets=arm(key,method,seen,data,earlier,meta)
        series.append(group)
        keep[method]=sets
    changes=[]
    for (base,other),k in product(PAIRED,STYLES):
        change=retention(keep[base][k],keep[other][k])
        changes.append(dict(base=base,other=other,kind=k,**change))
    return dict(key=key,sport=board.population(key),seen=seen,trials=series,changes=changes)


def delta(v,draws=None):
    # Counts in the array have matching game order for each arm.
    values=np.asarray([[q[k]for k in ("ref","pred","later","same","loss","gain")]for q in v],dtype="i8")
    require(len(values)==len(v)and np.all(values[:,3:].sum(axis=1)<=values[:,0]),"common reference bound")
    def calculate(items):
        f,p,q,s,l,g=items.T
        one=np.divide(2.*(s+l),p+f,out=np.full(len(f),np.nan),where=p+f>0)
        two=np.divide(2.*(s+g),q+f,out=np.full(len(f),np.nan),where=q+f>0)
        return two-one
    r=calculate(values.sum(axis=0,keepdims=True))[0]
    diff=round(float(r),7)if np.isfinite(r)else None
    games=calculate(values)
    mask=np.isfinite(games)
    low=high=None
    counted=0
    if draws is not None:
        outcomes=calculate(draws@values)
        ok=outcomes[np.isfinite(outcomes)]
        counted=len(ok)
        if counted:low,high=[round(float(x),7)for x in np.percentile(ok,[2.5,97.5])]
    return dict(games=len(v),known=int(mask.sum()),up=int(np.sum(games>1.e-9)),
        down=int(np.sum(games< -1.e-9)),change=diff,low=low,high=high,valid=counted)


def comparisons(items):
    output=[]
    boot=np.random.default_rng(281223).multinomial(20,np.repeat(1/20,20),size=ITER)
    for sport,seen in (("metrica",False),("elastic",False),("skill",True),("skill",False)):
        cases=[t for t in items if (t["sport"],t["seen"])==(sport,seen)]
        require(len(cases)==(20 if sport=="skill"else 3),"study size")
        for (first,after),k in product(PAIRED,STYLES):
            group=[r for trial in cases for r in trial["changes"]if (r["base"],r["other"],r["kind"])==(first,after,k)]
            require(len(group)==len(cases),"paired exposure")
            amounts={key:sum(r[key]for r in group)for key in ("ref","pred","later","same","loss","gain")}
            output.append(dict(sport=sport,seen=seen,base=first,other=after,kind=k,**amounts,
                       **delta(group,boot if sport=="skill"else None)))
    return output


def read():
    q=load(FILE)
    require(q["signature"]==signature(),"unchanged fixed operating points")
    require(len(q["items"])==46 and len(q["comparisons"])==100,"delivery populations")
    require(q["comparisons"]==comparisons(q["items"]),"repeatable game bands")
    return q["items"],q["comparisons"]


def main():
    start=time.monotonic()
    if not FILE.exists():
        meta=namesets()
        stamp=signature()
        items=[]
        for key in board.roster():
            earlier=review.read(key,stamp["analysis"],meta[0])
            data=labels.read(key,meta[0][1]["revision"])["rows"]
            for seen in variants.scopes(key):
                items.append(evaluate(key,seen,meta,earlier,data))
            print(key,len(items),round(time.monotonic()-start,2),flush=True)
        require(meta==namesets()and stamp==signature(),"unchanged trial logs")
        save(FILE,dict(signature=stamp,items=items,comparisons=comparisons(items)))
    items,summary=read()
    print(len(items),len(summary),flush=True)


if __name__=="__main__":main()

