"""Fit two candidate scorers per camera. Validation and test images never enter training."""
from __future__ import annotations
import argparse
import time

import cv2 as cv
import numpy as np

from common import HERE,CACHE,load,save,file_hash,guard,rates
import aerial_reference as truth
from score_aerial import valid
import aerial_frames as source
import orb_samples as samples

TAG="orb-model"
CAMERAS=("top_view","wide_view")
METHODS=("appearance","motion")
MODES={"solo":"appearance","more":"appearance","motion":"motion"}
N=64
KEEP=16


def revision():
    return guard(TAG,[HERE/f for f in ("orb_train.py","orb_features.py","orb_samples.py","ORB.md",
            "aerial_frames.py","aerial_reference.py","athlete_video.py","score_aerial.py")])


def info_file(cam):
    return CACHE/TAG/cam/"selection.json"


def xml(cam,arm):
    return CACHE/TAG/cam/(arm+".xml")


def dest(row):
    return CACHE/TAG/"votes"/(row["seq"]+".npz")


def rows(cam,parts):
    if cam not in CAMERAS:
        raise ValueError(cam)
    return [r for r in source.source_list(parts) if r["camera"]==cam]


def inside(points,ref,scale=1.):
    if not valid(ref):
        raise ValueError("unmarked")
    delta=points-(ref[:2]+.5*ref[2:])
    return np.all(np.abs(delta)<=ref[2:]*scale*.5,axis=1)


def reference(meta,part,d):
    if part not in ("learn","tune") or source.group(meta)!=part or meta["split"]!="train":
        raise ValueError("wrong split")
    boxes,times=truth.matrices(meta)
    if not np.array_equal(times[d["pts"][:,0]],d["pts"][:,1]):
        raise ValueError("different frames")
    return boxes[:,-1]


def sample(points,solo,ref,rng):
    pos=inside(points,ref)
    neg=~inside(points,ref,1.5)
    static=np.flatnonzero(neg & solo)
    moving=np.flatnonzero(neg & ~solo)
    rest=np.r_[static[6:],moving[6:]]
    selected=np.r_[np.flatnonzero(pos),static[:6],moving[:6],
                   np.sort(rng.choice(rest,min(12,len(rest)),replace=False))]
    assert len(set(selected))==len(selected) and (pos[selected]|neg[selected]).all()
    neg[selected]=False
    return selected,pos[selected],neg


def training_set(train,sig):
    rng=np.random.default_rng(5911)
    learn=[]
    labels=[]
    unused=[]
    marked=0
    covered=0
    for row in train:
        d=samples.read(row,sig)
        refs=reference(row,"learn",d)
        mask=np.zeros(len(d["xy"]),bool)
        for i,t,s in samples.chunks(d):
            if not valid(refs[i]):
                continue
            ids,y,mask[s]=sample(d["xy"][s],d["solo"][s],refs[i],rng)
            a=np.hstack([d["x"][s][ids],d["m"][s][ids]])
            learn.append(a)
            labels.append(y)
            marked+=1
            covered+=int(y.any())
        unused.append(mask)
    return np.vstack(learn),np.concatenate(labels).astype(np.int32),unused,marked,covered


def inputs(x,method):
    if method=="appearance":
        return np.ascontiguousarray(x[:,:samples.vision.STATIC],np.float32)
    if method=="motion":
        return np.ascontiguousarray(x,np.float32)
    raise ValueError(method)


def fit(x,y,method):
    cv.setRNGSeed(33092)
    estimator=cv.ml.RTrees_create()
    estimator.setMaxDepth(17)
    estimator.setMinSampleCount(4)
    estimator.setMaxCategories(2)
    estimator.setActiveVarCount(18)
    estimator.setCalculateVarImportance(False)
    estimator.setTermCriteria((cv.TERM_CRITERIA_COUNT,N,0.))
    if not estimator.train(inputs(x,method),cv.ml.ROW_SAMPLE,np.ascontiguousarray(y,np.int32)):
        raise ValueError("fit")
    if not estimator.isClassifier():
        raise ValueError("classifier")
    return estimator


def votes(tree,method,x):
    if len(x)==0:
        return np.empty(0,np.uint8)
    v=tree.getVotes(inputs(x,method),0)
    if list(v[0])!=[0,1] or not np.all(v[1:].sum(axis=1)==N):
        raise ValueError("invalid votes")
    return v[1:,1].astype(np.uint8)


def hard(tree,method,train,unused,sig):
    extra=[]
    for r,mask in zip(train,unused,strict=True):
        if source.group(r)!="learn":
            raise ValueError("unexpected hard negatives")
        d=samples.read(r,sig)
        x=np.column_stack([d["x"],d["m"]])
        v=np.zeros(len(mask),np.int16)
        v[mask]=votes(tree,method,x[mask])
        for _,_,s in samples.chunks(d):
            ix=np.argsort(-v[s],kind="stable")[:4]
            add=ix[v[s][ix]>0]
            extra.append(x[s][add])
    return np.vstack(extra)


def persist(cam,method,model,x):
    f=xml(cam,method)
    f.parent.mkdir(exist_ok=True,parents=True)
    model.save(str(f))
    decoder=cv.ml.RTrees_load(str(f))
    assert np.array_equal(votes(model,method,x),votes(decoder,method,x))
    return decoder,file_hash(f)


def predict(d,models):
    x=np.hstack([d["x"],d["m"]])
    return {method:votes(tree,method,x)for method,tree in models.items()}


def ranks(d,counts,s,arm):
    v=counts[MODES[arm]][s].astype(np.int16)
    if arm=="solo":
        v=v[d["solo"][s]]
    if len(v)==0:
        raise ValueError("empty candidates")
    return np.argsort(-v,kind="stable")[:KEEP]


def tune(decoders,records,sig):
    hits={k:np.zeros(N+1,int)for k in MODES}
    pred={k:np.zeros(N+1,int)for k in MODES}
    marked=0
    for r in records:
        d=samples.read(r,sig)
        refs=reference(r,"tune",d)
        counts=predict(d,decoders)
        for i,ts,s in samples.chunks(d):
            ref=refs[i]
            if not valid(ref):
                continue
            marked+=1
            for arm,method in MODES.items():
                idx=ranks(d,counts,s,arm)[0]
                v=int(counts[method][s][idx])
                pred[arm][:v+1]+=1
                if inside(d["xy"][s][idx:idx+1],ref).any():
                    hits[arm][:v+1]+=1
    out={}
    for k in MODES:
        f=2*hits[k]/(pred[k]+marked)
        cut=int(np.flatnonzero(f==f.max())[-1])
        out[k]=dict(minimum=cut,**rates(int(hits[k][cut]),int(pred[k][cut]),marked))
    return out


def train(cam,clock):
    sig=samples.revision()
    rev=revision()
    learning=rows(cam,["learn"])
    adjust=rows(cam,["tune"])
    if len(learning)!=6 or len(adjust)!=3 or len({r["digest"] for r in learning+adjust})!=9:
        raise ValueError("unexpected data")
    x,y,unused,marked,covered=training_set(learning,sig)
    info=dict(camera=cam,marked=marked,possible=covered,positive=int(y.sum()),negative=int(len(y)-y.sum()),
              revision=rev,features=sig,fit=[r["seq"]for r in learning],tune=[r["seq"]for r in adjust],methods={})
    print(cam,"initial",marked,covered,int(y.sum()),len(x),round(time.monotonic()-clock,1),flush=True)
    decoders={}
    for method in METHODS:
        first=fit(x,y,method)
        extra=hard(first,method,learning,unused,sig)
        print(cam,method,"additional negatives",len(extra),round(time.monotonic()-clock,1),flush=True)
        final=fit(np.vstack([x,extra]),np.concatenate([y,np.zeros(len(extra),np.int32)]),method)
        decoders[method],digest=persist(cam,method,final,x[:1000])
        info["methods"][method]=dict(added=len(extra),sha=digest)
    info["selection"]=tune(decoders,adjust,sig)
    print(cam,info["selection"],round(time.monotonic()-clock,1),flush=True)
    assert rev==revision() and sig==samples.revision()
    save(info_file(cam),info)


def restore(cam):
    info=load(info_file(cam))
    assert (info["camera"],info["revision"],info["features"])==(cam,revision(),samples.revision())
    assert info["fit"]==[r["seq"] for r in rows(cam,["learn"])]
    assert info["tune"]==[r["seq"] for r in rows(cam,["tune"])]
    trees={}
    for method in METHODS:
        assert file_hash(xml(cam,method))==info["methods"][method]["sha"]
        trees[method]=cv.ml.RTrees_load(str(xml(cam,method)))
    return trees,info



def vote_archive(cam,parts,clock):
    trees,info=restore(cam)
    model=file_hash(info_file(cam))
    for j,r in enumerate(rows(cam,parts),1):
        if source.group(r) not in ("tune","val","test") or r["seq"] in info["fit"]:
            raise ValueError("wrong partition")
        d=samples.read(r,info["features"])
        arrays=predict(d,trees)
        output=dest(r)
        output.parent.mkdir(exist_ok=True,parents=True)
        temporary=output.with_suffix(".partial")
        with temporary.open("wb")as f:
            np.savez_compressed(f,**arrays,model=model,sha=file_hash(samples.path(r)))
        temporary.replace(output)
        print(cam,j,r["seq"],len(d["xy"]),round(time.monotonic()-clock,1),flush=True)


def read(row,sig):
    d=samples.read(row,sig)
    with np.load(dest(row),allow_pickle=False)as f:
        if str(f["model"])!=file_hash(info_file(row["camera"])) or str(f["sha"])!=file_hash(samples.path(row)):
            raise ValueError("changed prediction")
        v={k:f[k] for k in METHODS}
    assert all(a.shape==(len(d["xy"]),)and a.dtype==np.uint8 and a.max()<=N for a in v.values())
    return d,v


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--part",nargs="+",choices=("fit","tune","val","test"),default=("fit","tune","val","test"))
    p.add_argument("--camera",nargs="+",choices=CAMERAS,default=CAMERAS)
    args=p.parse_args()
    cv.setNumThreads(1)
    clock=time.monotonic()
    if "fit" in args.part:
        for cam in args.camera:
            train(cam,clock)
    parts=[k for k in args.part if k!="fit"]
    if parts:
        for cam in args.camera:
            vote_archive(cam,parts,clock)


if __name__=="__main__":
    main()

