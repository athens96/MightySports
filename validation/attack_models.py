"""Leave both teams out. Training labels never accompany a replay of a test match."""
from __future__ import annotations

import argparse
from functools import lru_cache
import time

import cv2
import numpy as np

from common import CACHE,HERE,OUT,guard,file_hash,load,save
import attack_features as f
import phase_overlap as phase

TAG="attack-votes"
KINDS=("counter","direct")
TREES=64
DEPTH=11
MINIMUM=24
NEGATIVES=2000
SEED=203761


def version():
    return guard(TAG,[HERE/k for k in ("ATTACK_LAB.md","attack_features.py","attack_models.py","feeds.py",
                                      "phase_overlap.py")])


def split(pairs,teams):
    clubs=set(teams)
    if len(clubs)!=2:
        raise ValueError("need two clubs")
    held=sorted(k for k,s in pairs.items()if set(s)==clubs)
    eligible=sorted(k for k,s in pairs.items()if not set(s)&clubs)
    if not held or not 10<=len(eligible)<=17:
        raise ValueError("not enough separate teams")
    # Select three calibration matches using only the identities of the
    # absent teams. No scores or counts, including target prevalence.
    rng=np.random.default_rng([SEED,*sorted(clubs)])
    reserve=set(rng.choice(eligible,3,replace=False).tolist())
    training=sorted(set(eligible)-reserve)
    unused=sorted(set(pairs)-set(held)-set(eligible))
    if set.union(*(set(pairs[k]) for k in eligible))&clubs:
        raise ValueError("team overlap")
    return dict(teams=sorted(clubs),fit=training,tune=sorted(reserve),test=held,skip=unused)


def folds():
    pairs=f.clubs()
    result=[split(pairs,t) for t in sorted(set(pairs.values()))]
    if sorted(k for g in result for k in g["test"])!=sorted(pairs) or len(result)!=18:
        raise ValueError("missing or duplicated test matches")
    return result


def view(arm):
    if arm not in f.ARMS:
        raise ValueError(arm)
    return "all"if arm=="filled" else "seen"


def stem(arm,kind,fold):
    if arm not in f.ARMS or kind not in KINDS:
        raise ValueError("unknown setting")
    return arm+"-"+kind+"-"+"-".join(map(str,fold["teams"]))


def target(arm,kind,fold):
    return CACHE/TAG/(stem(arm,kind,fold)+".npz")


def record(arm,kind,fold):
    return OUT/TAG/(stem(arm,kind,fold)+".json")


def inputs(arm,kind,fold,revision):
    setting=view(arm)
    matches=fold["fit"]+fold["tune"]+fold["test"]
    return dict(version=revision,library=cv2.__version__,arm=arm,kind=kind,fold=fold,
        positions={k:file_hash(f.result(k,setting))for k in matches},
        annotations={key:file_hash(phase.SKILL/f"{key}_phases_of_play.csv")for key in fold["fit"]})


@lru_cache(maxsize=20)
def geometry(key,setting,base):
    spec=f.read(key,setting,base)
    with np.load(f.output(key,setting),allow_pickle=False) as p:
        rows={k:p[k]for k in ("scene","tick","ready","x")}
    if rows["x"].shape!=(2,spec["points"],len(spec["header"]["names"])) or rows["ready"].sum()!=spec["ready"]:
        raise ValueError("unexpected input matrix")
    return rows,spec["header"]


def tag_training(key,kind,clock,epoch,fold):
    if key not in fold["fit"] or key in fold["test"]or key in fold["tune"]:
        raise ValueError("blocked target labels")
    meta=load(f.BASE/f"{key}.json")
    if set(map(int,meta["sides"]))&set(fold["teams"]):
        raise ValueError("held club in training")
    r=phase.labels(key,meta)
    y=np.zeros((2,len(clock)),dtype=np.int32)
    for q in r:
        if q["kind"]!=kind:
            continue
        a,b=np.searchsorted(clock,[q["start"],q["end"]])
        y[f.SIDES.index(q["side"]),a:b]=epoch[a:b]==q["scene"]
    if np.any(y.sum(axis=0)>1):
        raise ValueError("incompatible team phases")
    return y


def samples(arm,kind,fold,base):
    setting=view(arm)
    design=[]
    labels=[]
    header=None
    counts={}
    for key in fold["fit"]:
        r,h=geometry(key,setting,base)
        if header is not None and h!=header:
            raise ValueError("mismatched features")
        header=h
        y=tag_training(key,kind,r["tick"],r["scene"],fold).ravel()
        available=np.tile(r["ready"],2)
        positive=np.flatnonzero((y==1)&available)
        negative=np.flatnonzero((y==0)&available)
        rng=np.random.default_rng([SEED,int(key),KINDS.index(kind)])
        negative=rng.choice(negative,min(len(negative),NEGATIVES),replace=False)
        ix=np.sort(np.r_[negative,positive])
        counts[key]=[int(y.sum()),len(positive),len(negative)]
        features=r["x"].reshape(-1,r["x"].shape[-1])
        cap=h["ballCount"] if arm=="ball"else features.shape[1]
        design.append(features[ix,:cap])
        labels.append(y[ix])
    matrix=np.concatenate(design)
    target=np.concatenate(labels)
    if not np.all(np.isfinite(matrix)) or set(np.unique(target))!={0,1}:
        raise ValueError("invalid training domain")
    return matrix,target,header,counts


def configure(seed):
    cv2.setNumThreads(1)
    cv2.setRNGSeed(seed)
    model=cv2.ml.RTrees_create()
    model.setMaxDepth(DEPTH)
    model.setMinSampleCount(MINIMUM)
    model.setCalculateVarImportance(False)
    model.setActiveVarCount(0)
    model.setTermCriteria((cv2.TERM_CRITERIA_MAX_ITER,TREES,0.))
    return model


def decide(model,x):
    out=model.getVotes(np.ascontiguousarray(x,dtype=np.float32),0)
    if out.shape!=(len(x)+1,2) or out[0].tolist()!=[0,1] or np.any(out[1:].sum(axis=1)!=TREES):
        raise ValueError("invalid vote counts")
    return out[1:,1].astype("i1")


def predict(arm,kind,fold,base):
    x,y,header,counts=samples(arm,kind,fold,base)
    seed=SEED+sum(fold["teams"])*73+KINDS.index(kind)
    model=configure(seed)
    if not model.train(x,cv2.ml.ROW_SAMPLE,y):
        raise ValueError("training did not complete")
    columns=x.shape[1]
    del x,y
    checks={}
    predictions={}
    for key in fold["tune"]+fold["test"]:
        r,h=geometry(key,view(arm),base)
        if header!=h or key in counts:
            raise ValueError("split violation")
        keep=r["ready"]
        idx=np.flatnonzero(keep)[::500]
        if not len(idx):
            raise ValueError("no usable frames")
        response=np.full((2,len(keep)),-1,dtype="i1")
        for i in range(2):
            matrix=r["x"][i,:,:columns]
            response[i,keep]=decide(model,matrix[keep])
            probe=np.array([decide(model,matrix[t:t+1])[0]for t in idx])
            if not np.array_equal(probe,response[i,idx]):
                raise ValueError("batch prediction differs from isolated snapshots")
        predictions["game"+key]=response
        checks[key]=2*len(idx)
    return predictions,dict(probes=checks,counts=counts,features=columns,seed=seed)


def calculate(arm,kind,fold,rev,base,repeat=False):
    signature=inputs(arm,kind,fold,rev)
    out=record(arm,kind,fold)
    votes=target(arm,kind,fold)
    if out.is_file():
        if repeat:
            ref,new=predict(arm,kind,fold,base)
            with np.load(votes,allow_pickle=False)as old:
                if any(not np.array_equal(old[k],value)for k,value in ref.items()):
                    raise ValueError("non-reproducible run")
            if load(out)["fit"]!=new:
                raise ValueError("training data changed")
    else:
        values,summary=predict(arm,kind,fold,base)
        temp=votes.with_suffix(".temp")
        votes.parent.mkdir(parents=True,exist_ok=True)
        with temp.open("wb")as stream:
            np.savez(stream,**values)
        temp.replace(votes)
        if signature!=inputs(arm,kind,fold,rev):
            raise ValueError("input changed during fit")
        save(out,dict(signature=signature,digest=file_hash(votes),fit=summary))
    return read(arm,kind,fold,rev)


def read(arm,kind,fold,rev):
    doc=load(record(arm,kind,fold))
    if doc["signature"]!=inputs(arm,kind,fold,rev) or doc["digest"]!=file_hash(target(arm,kind,fold)):
        raise ValueError("different classifier")
    return doc


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--arm",choices=f.ARMS,action="append")
    p.add_argument("--kind",choices=KINDS,action="append")
    p.add_argument("--fold",type=int,action="append")
    p.add_argument("--repeat",action="store_true")
    args=p.parse_args()
    start=time.monotonic()
    rev,base=version(),f.version()
    for arm in args.arm or f.ARMS:
        for task in args.kind or KINDS:
            for i,fold in enumerate(folds(),1):
                if args.fold and i not in args.fold:
                    continue
                meta=calculate(arm,task,fold,rev,base,args.repeat)
                print(arm,task,i,fold["test"],len(fold["fit"]),meta["fit"]["features"],
                      round(time.monotonic()-start,1),flush=True)
    if (rev,base)!=(version(),f.version()):
        raise ValueError("implementation changed")


if __name__=="__main__":
    main()

