"""Run the locked operating points on all eligible photos. Use a paired game resample."""
from __future__ import annotations
from collections import Counter
from dataclasses import dataclass
import time
import numpy as np
import cv2 as cv

from common import HERE,OUT,guard,save,load,file_hash,ratio
import wall_fit as learned
from wall_fit import views,cues,require,TREES

TAG="wall-photos"
PARTS=("valid","test")
SOURCES=("all","actions","replays")
REPEATS=10000
MODEL_KEYS=tuple(cues.VARIANTS)
BASE_KEYS=tuple(u+"-"+k for u in views.ARMS for k in views.TAKERS)


def version():
    return guard(TAG,[HERE/n for n in ("SPATIAL_WALL.md","SPATIAL_INTERVALS.md","wall_compare.py",
                         "wall_fit.py","wall_views.py","wall_image.py","common.py")])


def path(part):return OUT/TAG/(part+".json")


def signature(part):
    require(part in PARTS,"no resubstitution results")
    return dict(code=version(),part=part,params=file_hash(learned.RESULT),data=learned.signature(part))


@dataclass
class Output:
    total:np.ndarray
    value:np.ndarray
    reach:np.ndarray
    scores:np.ndarray
    threshold:int
    rows:np.ndarray
    ranked:bool


def score(model,data,kind,cut):
    problem=learned.task(data,kind)
    votes=learned.votes(model,problem.features)
    best,scores=learned.top(votes,problem.offsets)
    overlap=learned.evidence(best,problem.value)
    upper=np.zeros(len(scores),float)
    np.maximum.at(upper,problem.rows,problem.value)
    require(np.all(upper>=overlap),"scope upper bound")
    return Output(problem.target,overlap,upper,scores,cut,np.diff(problem.offsets),True)


def fixed(data,a,b):
    rect=data.stationary[:,a,b,:]
    present=(rect[:,2]>rect[:,0])&(rect[:,3]>rect[:,1])
    overlap=np.zeros(len(rect),float)
    for j in np.flatnonzero(present):
        overlap[j]=learned.overlap(rect[j:j+1],learned.walls(data.docs[j]))[0]
    return Output(np.asarray([len(learned.walls(r))for r in data.docs],int),overlap,overlap.copy(),
        np.where(present,1,-1),1,present.astype(int),False)


def precision(scores,truth,target):
    if not target:return None
    valid=scores>=0
    calls=np.bincount(scores[valid],minlength=TREES+1)[::-1]
    hit=np.bincount(scores[valid&truth],minlength=TREES+1)[::-1]
    k=calls>0
    require(int(hit.sum())<=target,"precision support")
    if not k.any():return 0.
    return round(float(np.sum(np.cumsum(hit)[k]/np.cumsum(calls)[k]*hit[k])/target),7)


def statistics(v,mask):
    gold=v.total[mask]
    y=gold>0
    best=v.value[mask]
    bound=v.reach[mask]
    scores=v.scores[mask]
    accepted=scores>=v.threshold
    tight=best>=.5
    calls=int(accepted.sum())
    ref=int(gold.sum())
    tp=int((accepted&tight).sum())
    d=dict(n=len(gold),pred=calls,ref=ref,tp=tp,photos=int(y.sum()),noticed=int((accepted&y).sum()),
        empty=int((y&(scores<0)).sum()),any=int(np.sum(scores>=0)),allCandidates=int(v.rows[mask].sum()),
        low=int((accepted&(best>=.3)).sum()),high=int((accepted&(best>=.7)).sum()),
        reachable=int((bound>=.5).sum()),first=int(tight.sum()),limit=v.threshold)
    require(d["high"]<=tp<=d["low"]<=d["noticed"]<=min(d["photos"],calls)
            and tp<=d["first"]<=d["reachable"]<=d["photos"]-d["empty"]<=ref,"nested positives")
    require(calls<=d["any"]<=len(gold)and d["any"]<=d["allCandidates"],"coverage")
    return d


def report(v,mask):
    d=statistics(v,mask)
    return dict(**d,ap=precision(v.scores[mask],v.value[mask]>=.5,d["ref"])if v.ranked else None)


def resamples(n):
    generator=np.random.default_rng(281221)
    return generator.multinomial(n,np.full(n,1/n),size=REPEATS)


def interval(sample):
    ok=sample[np.isfinite(sample)]
    low,high=(round(float(v),7)for v in np.percentile(ok,[2.5,97.5]))if len(ok)else(None,None)
    return dict(low=low,high=high,valid=len(ok))


def paired(games):
    names=sorted(games)
    require(len(names)==54,"same test games")
    draws=resamples(len(games))
    data={}
    out={}
    for arm in MODEL_KEYS:
        values=np.asarray([[games[k][arm][j]for j in ("tp","pred","ref")]for k in names],"i8")
        z=draws@values
        a=z[:,1]+z[:,2]
        f=np.divide(z[:,0]*2.,a,where=a>0,out=np.full(len(z),np.nan))
        hit,called,ref=map(int,values.sum(axis=0))
        q=2*hit/(called+ref)
        data[arm]=(q,f)
        out[arm]=dict(f1=round(q,7),**interval(f))
    x,y=data["screen"],data["pitch"]
    out["change"]=dict(f1=round(y[0]-x[0],7),**interval(y[1]-x[1]))
    return out


def evaluate(part,locked):
    roll=[]
    original=[]
    count=[]
    differences=[]
    classes=[]
    games={}
    for arm in MODEL_KEYS:
        a=learned.fetch(part,arm)
        labels=a.docs
        source=np.asarray([d["image"]for d in labels])
        keys=np.asarray([d["game"]for d in labels])
        kinds=np.asarray([d["kind"]for d in labels])
        for kind in cues.SHOTS:
            params=locked["arms"][arm][kind]
            model=learned.load_model(arm,kind,params)
            q=score(model,a,kind,params["point"]["cut"])
            cases={arm:q}
            if kind=="wall"and arm==MODEL_KEYS[0]:
                for i,mode in enumerate(views.ARMS):
                    for j,key in enumerate(views.TAKERS):cases[mode+"-"+key]=fixed(a,i,j)
            for model_id,predictions in cases.items():
                method=dict(part=part,model=model_id,kind=kind)
                main=source=="actions"if kind!="wall"else np.ones(len(keys),bool)
                for group in SOURCES:
                    mask=np.ones(len(keys),bool)if group=="all"else source==group
                    roll.append(dict(**method,source=group,**report(predictions,mask)))
                values=statistics(predictions,main)
                n=Counter()
                for key in sorted(set(keys)):
                    fixture=statistics(predictions,main&(keys==key))
                    d=dict(**method,game=str(key),**fixture)
                    original.append(d)
                    games.setdefault((kind,str(key)),{})[model_id]=fixture
                    n.update(fixture)
                require(all(n[k]==number for k,number in values.items()if k!="limit"),"same game totals")
                for category in sorted(set(kinds)):
                    m=main&(kinds==category)
                    if m.any():
                        classes.append(dict(**method,event=str(category),**statistics(predictions,m)))
                for k,b in (("mapped",2),("ball",3),("play",1)):
                    for yes in (0,1):
                        count.append(dict(**method,condition=k,yes=yes,
                           **statistics(predictions,main&(a.status[:,b]==yes))))
        del a
    if part=="test":
        for task in cues.SHOTS:
            pairs={g:v for (k,g),v in games.items()if k==task}
            for method,s in paired(pairs).items():
                differences.append(dict(part=part,kind=task,model=method,**s))
    return dict(rows=roll,games=original,status=count,confusion=classes,bounds=differences)


def read(part):
    doc=load(path(part))
    require(doc["signature"]==signature(part),"locked evaluation inputs")
    item=doc["summary"]
    k=len(BASE_KEYS)+len(cues.SHOTS)*len(MODEL_KEYS)
    require(len(item["rows"])==k*3 and len(item["games"])==k*learned.SIZES[part][0]
          and len(item["bounds"])==(9 if part=="test"else 0),"all wall methods represented")
    for group in SOURCES:
        for kind in cues.SHOTS:
            rows=[r for r in item["rows"]if r["source"]==group and r["kind"]==kind]
            require(len({(r["ref"],r["n"],r["photos"])for r in rows})==1,"same truth")
    return item


def main():
    cv.setNumThreads(1)
    params=learned.read()
    start=time.monotonic()
    for part in PARTS:
        if not path(part).exists():
            sig=signature(part)
            result=evaluate(part,params)
            require(signature(part)==sig,"unchanged parameters")
            save(path(part),dict(signature=sig,summary=result))
        data=read(part)
        for x in data["rows"]:
            if x["source"]==("all"if x["kind"]=="wall"else"actions"):
                print(part,x["model"],x["kind"],x["tp"],x["pred"],x["ref"],x["ap"],flush=True)
        print("complete",part,round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":main()

