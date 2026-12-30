"""Local, single-image baseball diagnostic. No imported weights or team truth."""
from __future__ import annotations
import time
import cv2 as cv
import numpy as np
from common import OUT,HERE,CACHE,load,save,guard,file_hash,rates
import diamond_cut as cut
import diamond_features as features
import diamond_data as source

TAG="diamond-trained"
METHODS=("patch","position")
TREES=64
FOLDER=CACHE/TAG
INFO=FOLDER/"summary.json"


def coordinates(x,method):
    if method=="patch":
        return np.ascontiguousarray(x[:,:-4])
    if method=="position":
        return np.ascontiguousarray(x)
    raise ValueError("unknown method")


def inside(xy,boxes,factor=1.):
    b=np.asarray(boxes,float)
    if b.ndim!=2 or b.shape[1]!=4 or not len(b):
        raise ValueError("no reference")
    delta=xy[:,None]/features.COORDS-(b[:,:2]+b[:,2:]/2)
    return np.all(np.abs(delta)<=factor*b[:,2:]/2,axis=2)


def sampled(x,truth,rng):
    pos=inside(x,truth).any(axis=1)
    minus=~inside(x,truth,1.5).any(axis=1)
    candidates=np.flatnonzero(minus)
    others=candidates[10:]
    train=np.concatenate((np.flatnonzero(pos),candidates[:10],
             np.sort(rng.choice(others,min(20,len(others)),replace=False))))
    minus[train]=False
    if len(np.unique(train))!=len(train):
        raise ValueError("repeated random candidates")
    return train,pos[train].astype(np.int32),minus


def initial(train,refs,key):
    rng=np.random.default_rng(14437)
    samples=[]
    labels=[]
    hold=[]
    for r in train:
        if r["split"]!="train":
            raise ValueError("leakage")
        d=features.read(r,key)
        chosen,y,negative=sampled(d["xy"],refs[r["sha"]],rng)
        samples.append(d["inputs"][chosen])
        labels.append(y)
        hold.append(negative)
    return np.vstack(samples),np.concatenate(labels),hold


def fit(samples,y):
    cv.setRNGSeed(7322)
    tree=cv.ml.RTrees_create()
    tree.setMaxDepth(18)
    tree.setMinSampleCount(5)
    tree.setMaxCategories(2)
    tree.setActiveVarCount(16)
    tree.setCalculateVarImportance(False)
    tree.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0.))
    if not tree.train(np.ascontiguousarray(samples),cv.ml.ROW_SAMPLE,np.ascontiguousarray(y)):
        raise ValueError("failed to fit baseball classifier")
    if not tree.isClassifier():
        raise ValueError("wrong mode")
    return tree


def votes(tree,data,method):
    if not len(data):
        return np.array([],int)
    scores=tree.getVotes(coordinates(data,method),0)
    if list(scores[0])!=[0,1] or not np.all(scores[1:].sum(1)==TREES):
        raise ValueError("votes are corrupt")
    return scores[1:,1]


def ranking(tree,data,method):
    strengths=votes(tree,data,method)
    order=np.argsort(-strengths,kind="stable")
    return order,strengths[order]


def hard_negatives(model,train,rest,key,method):
    errors=[]
    for j,(r,mask)in enumerate(zip(train,rest,strict=True),1):
        if r["split"]!="train":
            raise ValueError("leakage")
        raw=features.read(r,key)["inputs"][mask]
        order,strength=ranking(model,raw,method)
        errors.append(raw[order[strength>0][:4]])
        if not j%1000:
            print(method,"recheck",j,flush=True)
    return np.vstack(errors)


def tune(tree,method,rows,refs,key):
    calls=np.zeros(TREES+1,int)
    hits=np.zeros_like(calls)
    n=0
    for row in rows:
        if row["split"]!="val":
            raise ValueError("tuning split")
        d=features.read(row,key)
        b=refs[row["sha"]]
        n+=len(b)
        ix,s=ranking(tree,d["inputs"],method)
        if len(ix):
            calls[:s[0]+1]+=1
            if inside(d["xy"][ix[:1]],b).any():
                hits[:s[0]+1]+=1
    scores=2.*hits/(calls+n)
    t=int(np.flatnonzero(scores==scores.max())[-1])
    return dict(minimum=t,**rates(int(hits[t]),int(calls[t]),n))


def save_classifier(tree,method,samples):
    file=FOLDER/(method+".xml")
    file.parent.mkdir(exist_ok=True,parents=True)
    tree.save(str(file))
    model=cv.ml.RTrees_load(str(file))
    assert np.array_equal(votes(tree,samples,method),votes(model,samples,method))
    return model,file_hash(file)


def signature():
    return guard(TAG,[HERE/f for f in ("diamond_train.py","diamond_cut.py","diamond_data.py",
                                    "diamond_features.py","DIAMOND.md")])


def train():
    cv.setNumThreads(1)
    t=time.monotonic()
    sig=signature()
    key=features.version()
    frozen=load(cut.FILE)
    assert frozen["features"]==key and frozen["revision"]==cut.signature()
    train=cut.read("train")
    val=cut.read("val")
    dev={r["sha"]for r in train+val}
    if dev&{q["sha"] for q in cut.read("test")}:
        raise ValueError("test leakage")
    refs={k:v["boxes"]for k,v in source.labels().items() if k in dev}
    x,y,hold=initial(train,refs,key)
    info=dict(train=len(train),tune=len(val),feature=key,version=sig,records=file_hash(cut.FILE),
         positive=int(y.sum()),negative=int(len(y)-y.sum()),methods={})
    print("fit",x.shape,info["positive"],info["negative"],round(time.monotonic()-t,2),flush=True)
    for method in METHODS:
        first=fit(coordinates(x,method),y)
        print(method,"initial fit",round(time.monotonic()-t,2),flush=True)
        extra=hard_negatives(first,train,hold,key,method)
        print(method,"hard",len(extra),round(time.monotonic()-t,2),flush=True)
        full=coordinates(np.vstack([x,extra]),method)
        final=fit(full,np.concatenate([y,np.zeros(len(extra),np.int32)]))
        model,digest=save_classifier(final,method,x[:1500])
        results=tune(model,method,val,refs,key)
        info["methods"][method]=dict(sha=digest,added=len(extra),tuned=results)
        print(method,results,round(time.monotonic()-t,2),flush=True)
    if sig!=signature()or key!=features.version():
        raise ValueError("model changed")
    save(INFO,info)


def restore(info,method):
    f=FOLDER/(method+".xml")
    if file_hash(f)!=info["methods"][method]["sha"]:
        raise ValueError("model checksum")
    return cv.ml.RTrees_load(str(f))


def output(r):
    return FOLDER/"predictions"/(r["sha"]+".json")


def predict():
    cv.setNumThreads(1)
    info=load(INFO)
    assert info["version"]==signature()and info["feature"]==features.version()and info["records"]==file_hash(cut.FILE)
    models={m:restore(info,m)for m in METHODS}
    for i,r in enumerate(cut.read("val","test"),1):
        d=features.read(r,info["feature"])
        methods={}
        for method,model in models.items():
            order,v=ranking(model,d["inputs"],method)
            methods[method]=dict(ids=order[:5].tolist(),votes=v[:5].tolist())
        save(output(r),dict(sha=r["sha"],split=r["split"],models=file_hash(INFO),methods=methods))
        if not i%500:
            print("predicted",i,flush=True)


if __name__=="__main__":
    train()
    predict()

