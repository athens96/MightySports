"""Fixed three-way classifiers for the rim approach diagnostic. Training is game-disjoint."""
from __future__ import annotations

import argparse

import cv2 as cv
import numpy as np

from common import OUT,CACHE,HERE,file_hash,guard,load,save
import arc_data as data
import arc_pairs as pairs
import assist_refs as refs
from assist_tracks import require

TAG="arc-learn"
PRED="arc-votes"
METHODS=("radius","plane","xyz")
TREES=64
LEARN=OUT/(TAG+".json")


def version():
    return guard(TAG,[HERE/f for f in ("arc_model.py","ARC_SETTINGS.md","arc_pairs.py",
                      "ARC_PROTOCOL.md","arc_data.py","assist_refs.py")])


def tree_path(method):
    require(method in METHODS[1:],"forest type")
    return CACHE/TAG/(method+".xml")


def features(x,z,method):
    require(method in METHODS[1:],"features")
    return np.ascontiguousarray(x if method=="plane"else np.column_stack([x,z]),dtype=np.float32)


def labels(calls,goals):
    mapping=pairs.align(calls,goals)
    y=np.zeros(len(calls),dtype=np.int32)
    for p in mapping:
        y[p.call]=1+goals[p.ref]["success"]
    return y


def forest(x,y,seed):
    cv.setRNGSeed(seed)
    model=cv.ml.RTrees_create()
    model.setMaxDepth(13)
    model.setMinSampleCount(8)
    model.setMaxCategories(3)
    model.setActiveVarCount(16)
    model.setTermCriteria((cv.TERM_CRITERIA_COUNT,TREES,0))
    model.setCalculateVarImportance(False)
    require(model.train(x,cv.ml.ROW_SAMPLE,y)and model.isClassifier(),"tree training")
    return model


def estimates(model,x):
    if not len(x):
        return np.empty((0,3),dtype=np.int32)
    v=model.getVotes(x,0)
    require(v.shape==(len(x)+1,3)and np.array_equal(v[0],[0,1,2])and np.all(v[1:].sum(axis=1)==TREES),
            "class order or tree count")
    return v[1:]


def read(code):
    obj=load(LEARN)
    require(obj["code"]==code and obj["features"]==data.version()and obj["label"]==refs.version()
            and obj["games"]==[k for k,g in data.groups().items()if g=="learn"],"training source")
    require(all(file_hash(tree_path(m))==obj["trees"][m]for m in METHODS[1:]),"forest digest")
    return obj


def train():
    code=version()
    if LEARN.is_file():
        read(code)
        print("already fitted")
        return
    source=data.version()
    label=refs.version()
    used=[]
    allx,allz,ally=[],[],[]
    for key,split in data.groups().items():
        if split!="learn":
            continue
        row,x,z=data.read(key,source)
        require(row["group"]=="learn","out-of-sample data during training")
        y=labels(row["rows"],refs.read(key,label)["goals"])
        used.append(key)
        allx.append(x)
        allz.append(z)
        ally.append(y)
    design,height,truth=np.vstack(allx),np.vstack(allz),np.concatenate(ally)
    counts=np.bincount(truth).tolist()
    require(len(used)==100 and min(counts)>500 and len(counts)==3,"training distribution")
    print("learn",len(used),counts,flush=True)
    trees={}
    for i,method in enumerate(METHODS[1:]):
        path=tree_path(method)
        path.parent.mkdir(exist_ok=True,parents=True)
        samples=features(design,height,method)
        classifier=forest(samples,truth,91921+i)
        v=estimates(classifier,samples)
        tmp=path.with_suffix(".partial.xml")
        classifier.save(str(tmp))
        require(np.array_equal(v,estimates(cv.ml.RTrees_load(str(tmp)),samples)),"reload consistency")
        tmp.replace(path)
        trees[method]=file_hash(path)
        print(method,samples.shape,trees[method][:12],flush=True)
    save(LEARN,dict(code=code,features=source,label=label,games=used,distribution=counts,trees=trees))


def target(key):
    data.path(key)
    return OUT/PRED/(key+".json")


def predict(split):
    require(split in ("tune","check"),"out-of-sample inference only")
    code=version()
    meta=read(code)
    if split=="check":
        import arc_tune
        arc_tune.read()
    models={m:cv.ml.RTrees_load(str(tree_path(m)))for m in METHODS[1:]}
    for key,subset in data.groups().items():
        if split!=subset:continue
        require(key not in meta["games"],"train overlap")
        row,x,z=data.read(key,meta["features"])
        require(row["group"]==subset,"split mismatch")
        source=dict(key=key,code=code,input=row["digest"],derived=file_hash(data.record(key)),model=file_hash(LEARN))
        dest=target(key)
        if dest.is_file():
            require(load(dest)["source"]==source,"stale predictions")
            continue
        votes={m:estimates(tree,features(x,z,m)).tolist()for m,tree in models.items()}
        save(dest,dict(source=source,votes=votes))
    print("predicted",split,flush=True)


def predictions(key,code,model):
    v=load(target(key))
    raw=load(data.record(key))
    require(v["source"]==dict(key=key,code=code,input=raw["digest"],derived=file_hash(data.record(key)),model=model),
            "wrong arc vote source")
    require(set(v["votes"])==set(METHODS[1:])and all(len(x)==len(raw["rows"])for x in v["votes"].values()),
            "votes")
    return raw,v["votes"]


if __name__=="__main__":
    cv.setNumThreads(1)
    cli=argparse.ArgumentParser()
    cli.add_argument("task",choices=["learn","tune","check"])
    args=cli.parse_args()
    if args.task=="learn":train()
    else:predict(args.task)

