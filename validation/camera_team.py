"""Fit a separate, fixture-specific team classifier on colour and texture."""
from __future__ import annotations
import argparse

import cv2 as cv
import numpy as np

from common import CACHE,HERE,guard,save,load,file_hash
import aerial_frames as frames
import aerial_train as train
import aerial_samples as features
import aerial_reference as reader
from score_training import training_info
from tools.court_audit import _overlap

TAG="camera-team"


def signature():
    return guard(TAG,[HERE/file for file in ("camera_team.py","TEAM_WIDTH.md","aerial_train.py","aerial_samples.py",
                         "aerial_frames.py","aerial_reference.py","aerial_peaks.py","score_training.py")])


def teams(data,boxes):
    result=np.full(len(data["index"]),-1,np.int32)
    for i in np.unique(data["index"]):
        loc=np.where(data["index"]==i)[0]
        b=boxes[i,:22]
        ids=np.flatnonzero(train.metrics.valid(b))
        if not len(ids):
            continue
        sim=_overlap(data["boxes"][loc],b[ids])
        valid=sim.max(axis=1)>=.4
        result[loc[valid]]=ids[sim.argmax(axis=1)[valid]]//11
    return result


def fit(cam,sig,stamp,version):
    info=training_info(cam,stamp,sig)
    rows=[r for r in frames.source_list(["learn"])if r["camera"]==cam]
    assert info["learn"]==[r["seq"]for r in rows]
    xs,ys=[],[]
    for r in rows:
        f=features.read(r,sig)
        labels=teams(f,reader.matrices(r)[0])
        xs.append(f["static"][labels>=0])
        ys.append(labels[labels>=0])
    x,y=np.concatenate(xs),np.concatenate(ys)
    assert x.shape==(info["positive"],378) and min(np.bincount(y,minlength=2))>=500
    classifier=train.tree(x,y,522)
    assert classifier.isClassifier()
    path=CACHE/TAG/(cam+".xml")
    path.parent.mkdir(parents=True,exist_ok=True)
    classifier.save(str(path))
    assert np.array_equal(classifier.getVotes(x,0),cv.ml.RTrees_load(str(path)).getVotes(x,0))
    meta=dict(camera=cam,stamp=stamp,digest=file_hash(path),version=version,feature=sig,
              fit=info["learn"],counts=np.bincount(y).tolist())
    save(path.with_suffix(".json"),meta)
    print(cam,meta["counts"],flush=True)


def model(camera,sig,stamp,version):
    f=CACHE/TAG/(camera+".xml")
    d=load(f.with_suffix(".json"))
    info=training_info(camera,stamp,sig)
    if (d["stamp"],d["feature"],d["version"],d["camera"],d["fit"],d["digest"])!=(
            stamp,sig,version,camera,info["learn"],file_hash(f)):
        raise ValueError("wrong training files")
    methods={k:train.Model.restore(train.folder(camera,k),info["models"][k]["files"])for k in train.VARIANTS}
    return cv.ml.RTrees_load(str(f)),methods,info


def attach(row,sig,stamp,trained):
    classifier,methods,info=trained
    f=features.read(row,sig)
    detections=load(CACHE/train.TAG/"predictions"/(row["seq"]+".json"))
    assert detections["key"]==row["seq"]and detections["version"]==stamp
    ids=[q["i"]for q in detections["frames"]]
    assert np.array_equal(np.unique(f["index"]),ids)
    votes=classifier.getVotes(f["static"],0)
    assert list(votes[0])==[0,1]and np.all(votes[1:].sum(1)==train.TREES)
    preds={k:detector.predict(f,k,row) for k,detector in methods.items()}
    # Associate via the exact original proposal, never a nearby GT/player ID.
    output=[]
    for frame in detections["frames"]:
        i=frame["i"]
        loc=np.flatnonzero(f["index"]==i)
        v=dict(i=i)
        for k in methods:
            boxes=preds[k][loc]
            keep=cv.dnn.NMSBoxes(boxes[:,:4].tolist(),boxes[:,4].tolist(),0.,.35)
            ix=np.asarray(keep,int).reshape(-1)
            ix=ix[boxes[ix,4]>=info["models"][k]["metrics"]["cutoff"]]
            if frame[k]["people"]!=boxes[ix].tolist():
                raise ValueError("nonidentical detections")
            v[k]=votes[loc[ix]+1,0].tolist()
        output.append(v)
    return output


def run():
    cli=argparse.ArgumentParser()
    cli.add_argument("--only",choices=("fit","attach"))
    only=cli.parse_args().only
    cv.setNumThreads(1)
    v=signature()
    stamp=train.signature()
    sig=features.version()
    if only!="attach":
        for k in train.VIEWS:
            fit(k,sig,stamp,v)
    if only!="fit":
        models={k:model(k,sig,stamp,v) for k in train.VIEWS}
        for row in frames.source_list():
            key=row["seq"]
            if frames.group(row)not in frames.SPLITS:
                raise ValueError("unknown split")
            data=attach(row,sig,stamp,models[row["camera"]])
            save(CACHE/TAG/"predictions"/(key+".json"),dict(key=key,frames=data,version=v))
            print(key,len(data),flush=True)
    assert signature()==v and features.version()==sig and train.signature()==stamp


if __name__=="__main__":
    run()

