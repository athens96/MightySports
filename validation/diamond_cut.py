"""Assign every repeated identity to the most restricted split before fitting."""
from __future__ import annotations
from collections import Counter, defaultdict
import numpy as np

from common import OUT,CACHE,HERE,load,save,guard
import diamond_features as features
import diamond_data as source

TAG="diamond-cut"
FILE=CACHE/TAG/"directory.json"
PARTS=source.PARTS
SIMILAR=12.


def nearest(background,targets):
    result=[]
    base=np.asarray(background,np.float64)
    raw=np.asarray(targets,np.float64)
    n=base.shape[1]
    fixed=(base*base).sum(axis=1)
    for start in range(0,len(raw),128):
        rows=raw[start:start+128]
        square=(rows*rows).sum(axis=1)[:,None]+fixed[None,:]-2*(rows@base.T)
        values=np.sqrt(np.maximum(square.min(axis=1),0.)/n)
        result.extend(values.tolist())
    return result


def partition(records,features_by_id,hist):
    groups=defaultdict(list)
    for r in records:
        m=features_by_id[r["sha"]]
        if r["split"]!=m["split"]:
            raise ValueError("mismatched labels")
        groups[m["decoded"]].append(r)
    result=[]
    for pixel,items in groups.items():
        chosen=sorted(items,key=lambda q:(PARTS.index(q["split"]),q["sha"]))[0]
        result.append(dict(**chosen,pixels=pixel,duplicates=len(items)-1))
    train=[x for x in result if x["split"]=="train"]
    later=[x for x in result if x["split"]!="train"]
    if set(x["pixels"] for x in train)&set(x["pixels"]for x in later):
        raise ValueError("leaked pixels")
    distances=nearest([hist[r["sha"]]for r in train],[hist[r["sha"]]for r in later])
    for row,dist in zip(later,distances,strict=True):
        row["nearest"]=float(dist)
        row["similar"]=dist<=SIMILAR
    return result


def read(*stages):
    entries=load(FILE)["rows"]
    if not stages:
        return entries
    if not set(stages)<=set(PARTS):
        raise ValueError(stages)
    return [r for r in entries if r["split"]in stages]


def signature():
    return guard(TAG,[HERE/f for f in ("diamond_cut.py","diamond_features.py","diamond_data.py","DIAMOND.md")])


def main():
    revision=signature()
    sig=features.version()
    source_rows=features.images()
    by_id={q["sha"]:q for q in load(CACHE/features.TAG/"manifest.json")}
    if len(source_rows)!=5539 or len(by_id)!=len(source_rows):
        raise ValueError("incomplete feature run")
    hist={}
    for j,r in enumerate(source_rows,1):
        d=features.read(r,sig)
        m=by_id[r["sha"]]
        if (m["h"],m["w"])!=tuple(d["shape"]) or (m["decoded"],m["n"])!=(str(d["decoded"]),len(d["xy"])):
            raise ValueError("different features")
        hist[r["sha"]]=d["hist"].ravel()
        if j%1000==0:
            print(j,flush=True)
    prepared=partition(source_rows,by_id,hist)
    save(FILE,dict(rows=prepared,features=sig,revision=revision))
    print("sizes",Counter((v["w"],v["h"])for v in by_id.values()).most_common(10),flush=True)
    print(len(prepared),Counter((q["split"],q.get("similar"))for q in prepared),flush=True)


if __name__=="__main__":
    main()

