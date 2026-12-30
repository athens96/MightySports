"""TACDEC replay cue calibration, by match (Kassab et al., doi:10.1145/3625468.3652166)."""
from __future__ import annotations
import argparse
from collections import Counter
import time

import cv2 as cv
import numpy as np

from common import HERE,CACHE,load,save,guard,file_hash
import tac_cues as source
import tac_score as target
import tac_clock
import tac_source as reference

TAG="tac-vote"
ROOT=CACHE/TAG
PLAN=ROOT/"settings.json"
TREES=96
GOAL=95
PER_CLASS=1000
METHODS=source.ARMS
SELECTORS={k+suffix:(k,length) for k in METHODS for length,suffix in ((1,""),(3,"3"))}


def revision():
    return guard(TAG,[HERE/f for f in ("tac_fit.py","tac_cues.py","tac_clock.py","tac_source.py",
                     "tac_score.py","TACDEC.md","TAC_CUES.md")])


def file(key):
    return ROOT/(key+".xml")


def dest(meta):
    return ROOT/"votes"/(meta["key"]+".json")


def labels(r,ref):
    ids=np.asarray(tac_clock.source_ids(r["n"],source.HZ))
    outcome=np.full(len(ids),-1,np.int32)
    events=np.full(len(ids),-1,np.int32)
    for index,a,b,k,partial,prior in target.labelled(ref,"paper"):
        which=(ids>=a)&(ids<=b)
        if np.any(outcome[which]!=-1):
            raise ValueError("overlap")
        outcome[which]=int(k=="live")
        events[which]=index
    return outcome,events


def samples(rows,refs,sig):
    data=[]
    targets=[]
    weights=[]
    segments=0
    all_sections=0
    for meta in rows:
        if meta["year"]!=2021:
            raise ValueError("year")
        q=source.read(meta,sig)
        outcome,events=labels(meta,refs[meta["key"]])
        mask=events>=0
        lengths=Counter(events[mask])
        if set(q)-{"middle","edge","sha","signature"}:
            raise ValueError("feature schema")
        data.append(np.hstack((q["middle"][mask],q["edge"][mask])))
        targets.append(outcome[mask])
        weights.extend(1./lengths[k] for k in events[mask])
        segments+=len(lengths)
        all_sections+=len(refs[meta["key"]]["events"])
    raw=np.vstack(data)
    y=np.concatenate(targets)
    w=np.asarray(weights)
    assert abs(w.sum()-segments)<1e-6 and set(y)=={0,1}
    rng=np.random.default_rng(286045)
    ids=[]
    for label in (0,1):
        mass=w*(y==label)
        ids.extend(rng.choice(len(y),PER_CLASS,replace=True,p=mass/mass.sum()))
    ids=rng.permutation(ids)
    fit=dict(samples=len(y),live=int(y.sum()),marked=segments,segments=all_sections,
             unique=int(len(np.unique(ids))),rows=len(ids))
    return raw[ids],y[ids],fit


def features(matrix,key):
    n=source.COLUMNS["middle"]
    part={"middle":matrix[:,:n],"edge":matrix[:,n:],"combined":matrix}[key]
    return np.ascontiguousarray(part,np.float32)


def fit(x,y):
    cv.setRNGSeed(282223)
    forest=cv.ml.RTrees_create()
    forest.setMaxDepth(12)
    forest.setMinSampleCount(5)
    forest.setMaxCategories(2)
    forest.setCalculateVarImportance(False)
    forest.setActiveVarCount(32)
    forest.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0.))
    if not forest.train(x,cv.ml.ROW_SAMPLE,y) or not forest.isClassifier():
        raise ValueError("training failed")
    return forest


def votes(tree,x):
    score=tree.getVotes(x,0)
    if not (list(score[0])==[0,1] and np.all(score[1:].sum(axis=1)==TREES)):
        raise ValueError("vote mismatch")
    return score[1:,1].astype(np.int32)


def raw_votes(m,trees,sig):
    d=source.read(m,sig)
    matrix=np.hstack([d["middle"],d["edge"]])
    return {k:votes(trees[k],features(matrix,k))for k in METHODS}


def recent(series,length):
    count=np.arange(1,len(series)+1)
    start=np.maximum(0,count-length)
    sums=np.concatenate(([0],np.cumsum(series)))
    return (sums[count]-sums[start])/(count-start)


def select(score,y):
    # The sensitivity goal is on live play, not on replay. Recompute counts without rounding.
    accept=score[None]>=np.arange(TREES+1)[:,None]
    positive=(y==1)
    negative=(y==0)
    n1,n0=int(positive.sum()),int(negative.sum())
    if not (n1 and n0 and n1+n0==len(y)):
        raise ValueError("missing class")
    ok=(accept&positive).sum(1)
    level=int(np.flatnonzero(ok*100>=n1*GOAL)[-1])
    return dict(minimum=level,live=n1,replay=n0,passLive=int(ok[level]),passReplay=int(accept[level,negative].sum()))


def calibrate(rows,refs,trees,sig):
    observed=[]
    variables={k:[]for k in SELECTORS}
    for m in rows:
        if m["year"]!=2021:
            raise ValueError("tuning season")
        vals=raw_votes(m,trees,sig)
        y,_=labels(m,refs[m["key"]])
        use=y>=0
        observed.append(y[use])
        for method,(k,period)in SELECTORS.items():
            variables[method].append(recent(vals[k],period)[use])
    all_y=np.concatenate(observed)
    return {method:select(np.concatenate(v),all_y) for method,v in variables.items()}


def create():
    sig=source.revision()
    rev=revision()
    stages=source.groups()
    refs=reference.labels()
    train,tune=stages["fit"],stages["tune"]
    if set(r["game"]for r in train)&set(m["game"]for m in tune):
        raise ValueError("held-out match")
    x,y,scope=samples(train,refs,sig)
    print("fit",scope,flush=True)
    info=dict(revision=rev,features=sig,learn=scope,fit=[m["key"]for m in train],
              tune=[m["key"]for m in tune],trees=TREES,goal=GOAL,models={})
    trees={}
    ROOT.mkdir(exist_ok=True,parents=True)
    for k in METHODS:
        px=features(x,k)
        forest=fit(px,y)
        forest.save(str(file(k)))
        recovered=cv.ml.RTrees_load(str(file(k)))
        assert np.array_equal(votes(forest,px),votes(recovered,px))
        info["models"][k]=file_hash(file(k))
        trees[k]=recovered
    info["selection"]=calibrate(tune,refs,trees,sig)
    assert rev==revision() and sig==source.revision()
    save(PLAN,info)
    print(info["selection"],flush=True)


def restore():
    info=load(PLAN)
    assert (info["revision"],info["features"])==(revision(),source.revision())
    trees={}
    for k in METHODS:
        if file_hash(file(k))!=info["models"][k]:
            raise ValueError("invalid model")
        trees[k]=cv.ml.RTrees_load(str(file(k)))
    return trees,info


def read(row,digest):
    data=load(dest(row))
    if (data["key"],data["sha"],data["model"])!=(row["key"],row["digest"],digest):
        raise ValueError("wrong output")
    variables={k:np.asarray(data["votes"][k])for k in METHODS}
    n=tac_clock.observed(row["n"],source.HZ)
    for q in variables.values():
        if q.shape!=(n,)or q.dtype.kind!="i"or not np.all((q>=0)&(q<=TREES)):
            raise ValueError("votes")
    return variables


def infer(parts):
    model,info=restore()
    digest=file_hash(PLAN)
    groups=source.groups()
    begin=time.monotonic()
    for kind in parts:
        for j,row in enumerate(groups[kind],1):
            if row["key"]in info["fit"] or ((row["key"]in info["tune"])!=(kind=="tune")):
                raise ValueError("wrong split")
            if dest(row).exists():
                read(row,digest)
                continue
            variables=raw_votes(row,model,info["features"])
            save(dest(row),dict(key=row["key"],sha=row["digest"],model=digest,
                                votes={k:q.tolist() for k,q in variables.items()}))
            if not j%50 or j==len(groups[kind]):
                print(kind,j,len(groups[kind]),round(time.monotonic()-begin,1),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",nargs="+",choices=source.PARTS,default=source.PARTS)
    args=cli.parse_args()
    cv.setNumThreads(1)
    if "fit" in args.part:
        create()
    parts=[k for k in args.part if k!="fit"]
    if parts:
        infer(parts)

