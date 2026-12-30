"""Re-run inference from restored trees, then score every predeclared evaluation sample."""
from __future__ import annotations

import cv2 as cv
import numpy as np
from common import CACHE,HERE,OUT,guard,load,save
import aerial_frames as source
import aerial_reference as ref
import aerial_samples as features
import aerial_train as train
import cell_metrics as metrics
import score_cells as scoring

TAG = "aerial-transfer"
METHODS = ("seeds",*train.VARIANTS)


def training_info(cam,version,signature):
    doc = load(CACHE/train.TAG/(cam+".json"))
    assert doc["version"]==version and doc["feature"]==signature
    for split,count in (("learn",6),("tune",3)):
        names = [q["seq"] for q in source.source_list([split]) if q["camera"]==cam]
        if doc[split]!=names or len(names)!=count:
            raise ValueError("different training data")
    tests = {r["seq"] for r in source.source_list()}
    if (set(doc["learn"]) | set(doc["tune"])) & tests:
        raise ValueError("leakage")
    if any(q["metrics"]["cutoff"] not in train.RECALL_GRID for q in doc["models"].values()):
        raise ValueError("unknown cutoff")
    return doc


def verify_predictions(row,info,models):
    pred = load(CACHE/train.TAG/"predictions"/(row["seq"]+".json"))
    if (pred["key"],pred["version"]) != (row["seq"],info["version"]):
        raise ValueError("stale predictions")
    data = features.read(row,info["feature"])
    ids = source.indices(row)[1]
    assert len(ids)==source.SECONDS
    if not np.array_equal(ids,[q["i"] for q in pred["frames"]]):
        raise ValueError("wrong timestamps")
    for q in pred["frames"]:
        boxes = data["boxes"][data["index"]==q["i"]]
        if not np.array_equal(boxes,q["seeds"]["people"]) or any(q[k]["balls"] for k in METHODS):
            raise ValueError("corrupt proposal set")
    for name in train.VARIANTS:
        results = train.by_clock(row,models[name],name,data)
        cutoff = info["models"][name]["metrics"]["cutoff"]
        for q in pred["frames"]:
            items = results[q["i"]]
            out = items[items[:,4]>=cutoff]
            if q[name]["people"]!=out.tolist():
                raise ValueError("different detections after model restore")
    return pred["frames"]


def evaluate(meta,boxes,inputs,names):
    rows=[]
    for f in inputs:
        t=f["i"]
        results = {k:metrics.evaluate(f[k],boxes[t]) for k in names}
        rows.append(dict(i=t,**results))
    if len(rows)!=source.SECONDS or len({q["i"] for q in rows})!=len(rows):
        raise ValueError("duplicate frames")
    scores={k:scoring.group([q[k]for q in rows])for k in names}
    pairs={f"{x}_{y}":scoring.pair(rows,x,y) for j,x in enumerate(names)for y in names[j+1:]}
    return dict(key=meta["seq"],camera=meta["camera"],split=meta["split"],scores=scores,pairs=pairs),rows


def signature():
    return guard(TAG,[HERE/k for k in ("score_training.py","aerial_train.py","aerial_samples.py","cell_metrics.py",
                            "aerial_reference.py","aerial_frames.py","score_cells.py","score_aerial.py","CAMERA_TRAIN.md")])


def main():
    cv.setNumThreads(1)
    version=signature()
    stamp=train.signature()
    sig=features.version()
    local={}
    for cam in train.VIEWS:
        info=training_info(cam,stamp,sig)
        local[cam]=(info,{k:train.Model.restore(train.folder(cam,k),info["models"][k]["files"]) for k in train.VARIANTS})
    # Validate all predictions against the stored models before using evaluation labels.
    inputs=[(row,verify_predictions(row,*local[row["camera"]]))for row in source.source_list()]
    if len(inputs)!=38:
        raise ValueError("incomplete holdouts")
    for row,p in inputs:
        boxes,_=ref.matrices(row)
        q,_=evaluate(row,boxes,p,METHODS)
        save(OUT/TAG/(q["key"]+".json"),q)
        print(q["key"],{k:[x["player"][m]for m in ("tp","pred","ref","f1")]for k,x in q["scores"].items()},flush=True)
    assert version==signature() and stamp==train.signature() and sig==features.version()


if __name__=="__main__":
    main()

