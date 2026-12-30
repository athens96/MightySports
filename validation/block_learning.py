"""League block estimates with no exposure to either test club's measurements during fitting."""
from __future__ import annotations

import argparse
import time

import cv2 as cv
import numpy as np

from common import HERE, file_hash, guard
import attack_models as classifiers
import block_inputs as b
from block_inputs import check, VIEWS

TAG="block-votes"
SNAP=("ball","shape")
LIVE=("path","players")
FEATURES=SNAP+LIVE
TREE=64
BASE_SEED=225847


def version():
    check(classifiers.TREES==TREE and classifiers.DEPTH==11 and classifiers.MINIMUM==24,"training options")
    return guard(TAG,[HERE/k for k in ("BLOCKS.md","block_inputs.py","attack_features.py",
                                       "attack_models.py","block_learning.py")])


def meta_all():
    return {k:file_hash(b.receipt(b.TAG,k)) for k in b.motion.keys()}


def identity(rev,view,fold):
    return dict(engine=rev,fold=fold,view=view,opencv=cv.__version__,clock=meta_all(),
                history={k:file_hash(b.motion.result(k,view)) for k in b.motion.keys()})


def name(view, fold):
    return view+"-"+"-".join(str(k)for k in fold["teams"])


def fit_keys(fold):
    test=set(fold["test"])
    fit=sorted(fold["fit"]+fold["tune"])
    teams=set(fold["teams"])
    pairs=classifiers.f.clubs()
    check(len(teams)==2 and 10<=len(fit)<=17 and len(set(fit))==len(fit),"team split")
    check(set(fit)=={k for k,v in pairs.items()if not set(v)&teams} and
          test=={k for k,v in pairs.items()if set(v)==teams}, "shared club in training")
    return fit


def samples(view, want_history=True):
    rev=b.version()
    motion_rev=b.motion.version() if want_history else None
    inputs={}
    labels={}
    schema=None
    for key in b.motion.keys():
        doc,data=b.read(b.TAG,key,b.signature(key,rev))
        ok=data["tick"]%10==0
        x=data[view]
        ready=x[:,:,b.KEYS["players"]]>0
        check(x.shape==(2,doc["size"],len(b.FIELDS)) and list(b.FIELDS)==doc["header"],"snapshot inputs")
        inputs[key]=dict(shape=x,ready=ready,seconds=ok)
        if want_history:
            card=b.motion.read(key,view,motion_rev)
            with np.load(b.motion.output(key,view),allow_pickle=False) as bundle:
                at=bundle["tick"]%10==0
                check(np.array_equal(data["tick"][ok],bundle["tick"][at]) and
                      np.array_equal(data["scene"][ok],bundle["scene"][at]),"replay timestamps")
                if schema is None:
                    schema=card["header"]
                check(card["header"]==schema,"same movement features")
                clock=np.broadcast_to(bundle["ready"][at],(2,int(ok.sum()))).copy()
                inputs[key].update(motion=bundle["x"][:,at],active=clock,leading=schema["ballCount"])
        labels[key]=data["truth"]
    return inputs,labels


def design(item,field):
    if field in LIVE:
        limit=item["leading"] if field=="path"else None
        return item["motion"][:,:,:limit],item["active"]
    check(field in SNAP,"unknown feature")
    limit=2 if field=="ball"else None
    return item["shape"][:,:,:limit],item["ready"]


def population(inputs,labels,field,keys):
    """Labels mapping passed in by the caller includes the fit games only."""
    check(set(labels)==set(keys) and set(inputs)==set(keys),"different training keys")
    xs=[]
    ys=[]
    counts={}
    nclasses=5 if field in LIVE else 4
    for key in keys:
        item=inputs[key]
        x,ready=design(item,field)
        y=labels[key]
        if field in LIVE:
            y=y[:,item["seconds"]]+1
            valid=ready
        else:
            valid=ready & (y>=0) & item["seconds"][None,:]
        check(x.shape[:2]==valid.shape==y.shape, "candidate clocks")
        xs.append(x[valid])
        ys.append(y[valid])
        counts[key]=np.bincount(ys[-1],minlength=nclasses).tolist()
    matrix=np.ascontiguousarray(np.concatenate(xs),dtype=np.float32)
    y=np.ascontiguousarray(np.concatenate(ys),dtype=np.int32)
    check(len(y)==len(matrix) and np.isfinite(matrix).all() and np.unique(y).tolist()==list(range(nclasses)),
          (field,"training classes"))
    return matrix,y,counts


def train(inputs, labels, keys, seed, field):
    keyset=set(keys)
    x,y,counts=population({k:inputs[k]for k in keyset},{k:labels[k]for k in keyset},field,keys)
    model=classifiers.configure(seed)
    check(model.train(x,cv.ml.ROW_SAMPLE,y),"training failure")
    check(model.getVarCount()==x.shape[1],"input dimensionality")
    return model,dict(seed=seed,n=len(y),columns=x.shape[1],games=counts)


def votes(model,x,classes):
    result=model.getVotes(np.ascontiguousarray(x,dtype=np.float32),0)
    check(result.shape==(len(x)+1,classes) and np.array_equal(result[0],np.arange(classes)) and
          (result[1:].sum(axis=1)==TREE).all() and result[1:].min()>=0,"class votes")
    return result[1:].astype("u1")


def score(model, item, field):
    x,ready=design(item,field)
    classes=5 if field in LIVE else 4
    q=np.zeros((*ready.shape,classes),dtype="u1")
    if ready.any():
        active=x[ready]
        counts=votes(model,active,classes)
        # Removing the other prediction rows must not change an individual vote.
        verify=active[::1139]
        check(np.array_equal(votes(model,verify,classes),counts[::1139]),"test set dependence")
        q[ready]=counts
    return q


def prediction(inputs, labels, view, fold):
    fit=fit_keys(fold)
    out={}
    stats={}
    for field in FEATURES:
        seed=BASE_SEED+sum(fold["teams"])*11+FEATURES.index(field)+VIEWS.index(view)*4
        model,info=train(inputs,labels,fit,seed,field)
        stats[field]=info
        for key in fold["test"]:
            check(key not in info["games"],"fit and test overlap")
            out[key+"_"+field]=score(model,inputs[key],field)
    return stats,out


def read(view,fold,rev):
    doc,fields=b.read(TAG,name(view,fold),identity(rev,view,fold))
    fit=fit_keys(fold)
    for field in FEATURES:
        check(sorted(doc["stats"][field]["games"])==fit,"wrong sample")
    check(set(fields)=={key+"_"+f for key in fold["test"] for f in FEATURES}, "missing evaluation rows")
    return doc,fields


def run(views,repeat):
    rev=version()
    start=time.monotonic()
    for view in views:
        samples_pack=None
        for k,fold in enumerate(classifiers.folds(),1):
            if repeat and k not in repeat:
                continue
            tag=name(view,fold)
            if not b.receipt(TAG,tag).exists() or repeat:
                if samples_pack is None:
                    samples_pack=samples(view)
                stats,data=prediction(*samples_pack,view,fold)
                if not repeat:
                    b.finish(TAG,tag,dict(signature=identity(rev,view,fold),stats=stats),data)
            doc,prior=read(view,fold,rev)
            if repeat:
                check(doc["stats"]==stats and all(np.array_equal(prior[f],data[f])for f in data),
                      ("repeat votes",tag))
            print("repeat"if repeat else "fit",view,k,fold["test"],[doc["stats"][q]["n"]for q in FEATURES],
                  round(time.monotonic()-start,2),flush=True)
    check(rev==version(),"implementation change")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--view",choices=VIEWS,action="append")
    cli.add_argument("--repeat",type=int,choices=range(1,19),action="append")
    args=cli.parse_args()
    run(args.view or VIEWS,args.repeat)

