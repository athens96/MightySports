"""Grouped out-of-fold score selection on the 248 matching training games only."""
from __future__ import annotations
from dataclasses import dataclass
from collections import Counter
import math
import time

import cv2 as cv
import numpy as np

from common import HERE,CACHE,OUT,file_hash,guard,save,load
import snframe_index as index
from snframe_score import WALL
from camera_inventory import require
import wall_views as views
from wall_views import cues

TAG="wall-fits"
RESULT=OUT/TAG/"selection.json"
SEED=281220
TREES=160
FOLDS=4
KINDS=dict(corner="Corner",direct="Direct free-kick")
SIZES=dict(train=(248,14161),valid=(6,371),test=(54,3141))


def version():
    return guard(TAG,[HERE/n for n in ("SPATIAL_WALL.md","wall_fit.py","wall_image.py","wall_views.py",
             "snframe_index.py","snframe_score.py","camera_inventory.py","common.py")])


def signature(part):
    return dict(part=part,code=version(),obs=views.version(),labels=index.version(),tag=file_hash(index.path(part)),
              geometry=file_hash(views.summary(part)),cv=cv.__version__,numpy=np.__version__)


def model_path(arm,kind):
    return CACHE/TAG/(arm+"-"+kind+".xml")


def frames(part):
    docs=index.read(part,index.version())
    require(all(i==r["i"]for i,r in enumerate(docs)),"photo numbering")
    chosen=np.array([r["source"][0]==part for r in docs],bool)
    subset=[r for i,r in enumerate(docs)if chosen[i]]
    games={r["game"]for r in subset}
    require((len(games),len(subset))==SIZES[part],"same distribution")
    require(len({tuple(r["source"])for r in subset})==len(games)
       and len({(r["game"],tuple(r["source"]))for r in subset})==len(games),"single source per game")
    return chosen,subset


def check_identity():
    photos={}
    games={}
    before={}
    report={}
    for part in SIZES:
        _,data=frames(part)
        n=0
        for r in data:
            identity=tuple(r["source"])
            require(photos.setdefault(r["hash"],identity)==identity,"identical JPEG in two games")
            require(games.setdefault(identity,part)==part,"game split")
            n+=int(r["hash"]in before)
            before[r["hash"]]=part
        report[part]=dict(same=len(data),duplicates=n,games=SIZES[part][0],
                          excluded=index.cam.GROUPS[part][0]-len(data))
    return report


def folds(docs):
    keys=sorted(set(r["game"]for r in docs))
    rng=np.random.default_rng(SEED)
    rng.shuffle(keys)
    per_game={key:i%FOLDS for i,key in enumerate(keys)}
    seq=np.asarray([per_game[r["game"]]for r in docs],dtype="i4")
    require(len({r["hash"]for r in docs})==len({(r["hash"],int(k))for r,k in zip(docs,seq,strict=True)}),
            "duplicate held-out JPEG")
    return seq


def walls(doc):
    return [box[1:]for box in doc["boxes"]if box[0]==WALL]


def overlap(rects,truth):
    if len(rects)==0 or not truth:return np.zeros(len(rects),float)
    x,y=np.asarray(rects,float),np.asarray(truth,float)
    size=lambda box:np.prod(box[:,2:]-box[:,:2],axis=1)
    require(np.all(x[:,2:]>x[:,:2])and np.all(y[:,2:]>y[:,:2]),"wall box area")
    lo=np.maximum(x[:,None,:2],y[None,:,:2])
    hi=np.minimum(x[:,None,2:],y[None,:,2:])
    common=np.prod(np.maximum(hi-lo,0.),axis=2)
    return np.max(common/(size(x)[:,None]+size(y)[None,:]-common),axis=1)


def overlaps(docs,offsets,boxes):
    out=np.zeros(len(boxes),float)
    require(len(offsets)==len(docs)+1 and offsets[-1]==len(boxes),"one offset per photo")
    for i,r in enumerate(docs):
        truth=walls(r)
        if truth:
            wave=slice(offsets[i],offsets[i+1])
            out[wave]=overlap(boxes[wave],truth)
    return out


@dataclass
class Images:
    docs:list
    status:np.ndarray
    stationary:np.ndarray
    z:np.ndarray
    x:np.ndarray
    offsets:np.ndarray
    rect:np.ndarray


def fetch(part,arm):
    eligible,docs=frames(part)
    at=0
    groups=[]
    for _,data in views.read(part,views.version()):
        n=len(data["status"])
        use=eligible[at:at+n]
        sizes=np.diff(data[arm+"_offset"])
        select=np.repeat(use,sizes)
        at+=n
        if np.any(use):
            groups.append((data["status"][use],data["stationary"][use],data[arm+"_frames"][use],
                        data[arm+"_samples"][select],sizes[use],data[arm+"_rects"][select]))
    require(at==len(eligible),"geometry series complete")
    columns=[np.concatenate(q,axis=0)for q in zip(*groups,strict=True)]
    columns[4]=np.cumsum(np.r_[0,columns[4]],dtype="i8")
    r=Images(docs,*columns)
    require(len(r.x)==len(r.rect)==r.offsets[-1]and len(r.docs)==len(r.z)==len(r.status),"sample shape")
    return r


@dataclass
class Problem:
    features:np.ndarray
    offsets:np.ndarray
    value:np.ndarray
    accepted:np.ndarray
    target:np.ndarray
    rows:np.ndarray


def task(data,kind):
    d=data.docs
    if kind=="wall":
        truth=overlaps(d,data.offsets,data.rect)
        return Problem(data.x,data.offsets,truth,np.ones(len(d),bool),
            np.asarray([len(walls(r))for r in d],dtype="i8"),np.repeat(np.arange(len(d)),np.diff(data.offsets)))
    gold=np.array([r["kind"]==KINDS[kind]for r in d],bool)
    source=np.array([r["image"]=="actions"for r in d],bool)
    return Problem(data.z,np.arange(len(d)+1),gold.astype(float),source,gold.astype("i8"),np.arange(len(d)))


def fit(data,use,seed):
    positive=data.value>=.5
    take=(data.accepted&use)[data.rows]
    p=np.flatnonzero(take&positive)
    q=np.flatnonzero(take&~positive)
    require(len(p)>0 and len(q)>0,"positive and negative training examples")
    rng=np.random.default_rng(seed)
    neg=rng.choice(q,size=min(len(p)*20,len(q)),replace=False)
    indices=np.concatenate([p,neg])
    rng.shuffle(indices)
    x=data.features[indices]
    y=positive[indices].astype("i4")
    cv.setRNGSeed(seed)
    forest=cv.ml.RTrees_create()
    forest.setMaxDepth(12)
    forest.setMinSampleCount(10)
    forest.setMaxCategories(2)
    forest.setActiveVarCount(math.isqrt(x.shape[1]))
    forest.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0))
    forest.setCalculateVarImportance(False)
    require(forest.train(x,cv.ml.ROW_SAMPLE,y)and forest.isClassifier(),"wall training")
    return forest,dict(seed=seed,positives=len(p),negatives=len(q),sampled=len(neg),
             features=x.shape[1],trees=TREES,frames=int(np.sum(data.accepted&use)))


def votes(forest,x):
    if not len(x):return np.zeros(0,"i4")
    table=forest.getVotes(x,0)
    require(table.shape==(len(x)+1,2)and table[0].tolist()==[0,1]and np.all(table[1:].sum(axis=1)==TREES),
            "binary vote counts")
    return table[1:,1].copy()


def top(values,offsets):
    count=len(offsets)-1
    best=np.full(count,-1,"i8")
    scores=np.full(count,-1,"i4")
    for i in np.flatnonzero(np.diff(offsets)):
        j=offsets[i]+np.argmax(values[offsets[i]:offsets[i+1]])
        best[i]=j
        scores[i]=values[j]
    return best,scores


def evidence(best,values):
    out=np.zeros(len(best),float)
    good=best>=0
    out[good]=values[best[good]]
    return out


def bounds(scores,refs,right,cut):
    fired=scores>=cut
    hits=int(np.sum(fired&right))
    target=int(refs.sum())
    calls=int(fired.sum())
    return dict(tp=hits,pred=calls,ref=target,cut=cut)


def select(scores,refs,right):
    champion=None
    for cut in range(1,TREES+1):
        n=bounds(scores,refs,right,cut)
        if champion is None or n["tp"]*(champion["pred"]+champion["ref"])>=champion["tp"]*(n["pred"]+n["ref"]):
            champion=n
    return champion


def tune(data,fold,seed):
    stats=[]
    all_scores=np.full(len(data.features),-1,dtype="i4")
    for j in range(FOLDS):
        held=fold==j
        index=held[data.rows]
        model,info=fit(data,~held,seed+j)
        require(np.all(all_scores[index]<0),"held out once")
        all_scores[index]=votes(model,data.features[index])
        stats.append(dict(**info,hold=int(np.sum(held&data.accepted)),
                         target=int(data.target[held&data.accepted].sum())))
    require(np.all(all_scores>=0),"all training predictions out of fold")
    indices,scores=top(all_scores,data.offsets)
    correct=evidence(indices,data.value)>=.5
    mask=data.accepted
    t=select(scores[mask],data.target[mask],correct[mask])
    require(t["ref"]==sum(r["target"]for r in stats),"out of fold targets")
    return dict(point=t,folds=stats)


def load_model(arm,kind,step):
    path=model_path(arm,kind)
    require(file_hash(path)==step["digest"],"locked wall model")
    model=cv.ml.RTrees_load(str(path))
    require(model.isClassifier()and model.getVarCount()==step["training"]["features"],"matching features")
    return model


def read():
    locked=load(RESULT)
    require(locked["signature"]==signature("train")and locked["separation"]==check_identity(),
            "same learning set and code")
    for arm in cues.VARIANTS:
        for kind in cues.SHOTS:
            row=locked["arms"][arm][kind]
            require(1<=row["point"]["cut"]<=TREES,"bounded operating threshold")
            load_model(arm,kind,row)
    return locked


def train():
    cv.setNumThreads(1)
    if RESULT.exists():
        read()
        print("verified",file_hash(RESULT))
        return
    start=time.monotonic()
    identity=check_identity()
    sig=signature("train")
    arms={}
    for side,arm in enumerate(cues.VARIANTS):
        features=fetch("train",arm)
        seq=folds(features.docs)
        out={}
        for j,kind in enumerate(cues.SHOTS):
            seed=SEED+100*side+10*j
            sub=task(features,kind)
            step=tune(sub,seq,seed)
            model,step["training"]=fit(sub,np.ones(len(seq),bool),seed+FOLDS)
            path=model_path(arm,kind)
            path.parent.mkdir(parents=True,exist_ok=True)
            temp=path.with_suffix(".tmp.xml")
            model.save(str(temp))
            temp.replace(path)
            step["digest"]=file_hash(path)
            reload=load_model(arm,kind,step)
            sample=sub.features[::10]
            require(np.array_equal(votes(model,sample),votes(reload,sample)),"restore learned parameters")
            out[kind]=step
            print(arm,kind,step["point"],step["training"],round(time.monotonic()-start,2),flush=True)
        arms[arm]=out
        del sub,features
    require(sig==signature("train"),"unchanged learning data")
    save(RESULT,dict(signature=sig,separation=identity,arms=arms))
    read()
    print("locked",file_hash(RESULT),flush=True)


if __name__=="__main__":train()

