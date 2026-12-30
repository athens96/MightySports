"""Fit only on 290 source matches, select the operating point on another 55.

The vote counts rank projections on *ground junctions*. They do not estimate the
probability that a predicted player box or an in-game position is correct.
"""
from __future__ import annotations

import argparse
from collections import Counter
import math
from pathlib import Path
import time

import cv2 as cv
import numpy as np

from common import CACHE,OUT,HERE,file_hash,guard,load,save
from camera_inventory import require
import camera_candidates as proposals
import camera_predict as images
import camera_truth as truth

TAG="mark-risk"
TRAIN=OUT/TAG/"learn.json"
TUNE=OUT/TAG/"tune.json"
MODEL=CACHE/TAG/"availability.xml"
TREES=96
CUTS=(-200,*range(0,96,5))
SEED=281207


def version():
    return guard(TAG,[HERE/k for k in ("CAMERA_FIT.md","camera_risk.py","camera_candidates.py",
                                      "camera_truth.py","field_truth.py","field.py","camera_inventory.py")])


def collect(kind,device,partial=False):
    require(kind=="train","training data restricted")
    rows=[]
    labels=[]
    c=Counter()
    games=set()
    for part,batch,checks in truth.batches(kind,device,partial):
        for frame,ref in zip(batch,checks,strict=True):
            games.add(ref.info["game"])
            n=len(ref.pixels)
            c["images"]+=1
            c["points"]+=n
            c["rejected"]+=ref.rejected
            c["possible"]+=n>0
            c["any"]+=bool(frame["candidates"])
            c["use"]+=bool(n and frame["candidates"])
            c["offered"]+=n if frame["candidates"]else 0
            if not n:continue
            for q in frame["candidates"]:
                e=truth.distance(q["fit"]["matrix"],ref.pixels,ref.metres)
                rows.extend([q["features"]]*n)
                labels.extend(truth.categories(e))
        if int(part)%80==0:print(kind,part,len(games),len(rows),flush=True)
    x=np.array(rows,np.float32)
    y=np.array(labels,np.int32)
    require(x.ndim==2 and x.shape[1]==proposals.DIMENSION and len(x)==len(y) and np.isfinite(x).all() and
            set(y)=={0,1,2},"junction training observations")
    require(partial or len(games)==290,"training games")
    return x,y,dict(counts=c,games=len(games),labels=np.bincount(y).tolist())


def classifier(x,y):
    cv.setRNGSeed(SEED)
    forest=cv.ml.RTrees_create()
    forest.setMaxDepth(12)
    forest.setMinSampleCount(18)
    forest.setMaxCategories(3)
    forest.setActiveVarCount(10)
    forest.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0))
    forest.setCalculateVarImportance(False)
    require(forest.train(x,cv.ml.ROW_SAMPLE,y) and forest.isClassifier(),"forest training")
    return forest


def votes(forest,x):
    if len(x)==0:return np.empty((0,3),int)
    table=forest.getVotes(np.asarray(x,dtype=np.float32),0)
    require(table.shape==(len(x)+1,3)and np.array_equal(table[0],[0,1,2]) and
            np.all(table[1:]>=0) and np.all(np.sum(table[1:],axis=1)==TREES),"forest votes")
    return table[1:]


def source(kind,device):
    sig=images.signature(kind,device,images.version())
    return dict(signature=sig,code=version(),candidates=proposals.version(),chain=truth.digest(kind))


def learn(device):
    check=source("train",device)
    if TRAIN.exists():
        reader(device)
        return
    x,y,summary=collect("train",device)
    print("train",summary,x.shape,flush=True)
    fitted=classifier(x,y)
    MODEL.parent.mkdir(parents=True,exist_ok=True)
    temp=MODEL.with_suffix(".tmp.xml")
    fitted.save(str(temp))
    other=cv.ml.RTrees_load(str(temp))
    require(np.array_equal(votes(fitted,x),votes(other,x)),"forest round trip")
    temp.replace(MODEL)
    save(TRAIN,dict(source=check,revision=cv.__version__,trees=TREES,features=proposals.DIMENSION,
                    digest=file_hash(MODEL),summary=summary))
    print("learn complete",file_hash(MODEL),flush=True)


def reader(device):
    learned=load(TRAIN)
    require(learned["source"]==source("train",device)and learned["digest"]==file_hash(MODEL)
            and learned["trees"]==TREES and learned["features"]==proposals.DIMENSION and
            learned["summary"]["games"]==290,"trained model provenance")
    return cv.ml.RTrees_load(str(MODEL))


def choose(options,predicted):
    if not options:
        require(len(predicted)==0,"vote without solution")
        return None
    require(len(options)==len(predicted),"solution count")
    def key(i):
        d=options[i]["fit"]
        return (int(predicted[i,0]-2*predicted[i,2]),int(d["method"]=="pose"),-d["condition"],-i)
    i=max(range(len(options)),key=key)
    return dict(index=i,band=options[i]["band"],votes=predicted[i].tolist(),relative=key(i)[0])


def select(batch,forest):
    x=[q["features"]for r in batch for q in r["candidates"]]
    v=votes(forest,x)
    results=[]
    at=0
    for row in batch:
        n=len(row["candidates"])
        results.append(choose(row["candidates"],v[at:at+n]))
        at+=n
    require(at==len(v),"unused votes")
    return results


def accept(selected,cut):
    return selected is not None and selected["relative"]*100>=cut*TREES


def decision(record,picked,cut):
    return record["candidates"][picked["index"]]["fit"]if accept(picked,cut)else None


def optimum(scores):
    require([q["cut"]for q in scores]==list(CUTS),"selection range")
    return max(scores,key=lambda z:(z["hit"]-2*z["large"],-z["large"],z["cut"]))["cut"]


def tune(device):
    forest=reader(device)
    trial=source("valid",device)
    if TUNE.exists():
        chosen(device)
        return
    games=set()
    points=Counter()
    summaries={s:Counter(images=0,measured=0,hit=0,large=0)for s in CUTS}
    for _,batch,checks in truth.batches("valid",device):
        for d,c,r in zip(batch,select(batch,forest),checks,strict=True):
            games.add(r.info["game"])
            n=len(r.pixels)
            points["images"]+=1
            points["ref"]+=n
            points["rejected"]+=r.rejected
            points["possible"]+=int(n>0)
            base=decision(d,c,-200)
            if base is None:continue
            e=truth.distance(base["matrix"],r.pixels,r.metres)
            count=dict(images=1,measured=n,hit=int((e<=2).sum()),large=int((e>5).sum()))
            for cutoff in CUTS:
                if accept(c,cutoff):summaries[cutoff].update(count)
    rows=[dict(cut=s,**metrics)for s,metrics in summaries.items()]
    cut=optimum(rows)
    require(len(games)==55 and points["images"]==3212,"validation games")
    save(TUNE,dict(learn=file_hash(TRAIN),source=trial,games=len(games),population=points,
                   settings=rows,cut=cut))
    print("threshold",cut,points,summaries[-200],summaries[cut],flush=True)


def chosen(device):
    state=load(TUNE)
    require(state["learn"]==file_hash(TRAIN) and state["source"]==source("valid",device)
            and state["cut"]==optimum(state["settings"])and state["games"]==55,"threshold provenance")
    return state["cut"]


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stage",nargs="+",choices=("learn","tune"))
    cli.add_argument("--device",default="mps",choices=("mps","cpu"))
    args=cli.parse_args()
    cv.setNumThreads(1)
    for step in args.stage:
        {"learn":learn,"tune":tune}[step](args.device)

