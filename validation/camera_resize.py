"""Test image resizing separately from the downstream scene gate.

Read the frozen app's pitch model with the same decoder, inference and fitting
functions in both arms. Do not feed junction labels to the predictor.
"""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
import time

import cv2 as cv
import numpy as np

from common import HERE,OUT,CACHE,SOCCER,file_hash,guard,load,save
import field
from football.net import Vision,Network
from football.pitch import POINTS,calibrate
import camera_inventory as source
from camera_inventory import require
import camera_truth as truth
import field_truth as gt

TAG="mark-resize"
SETS=tuple(source.GROUPS)
ARMS=("original","square")
INDEX=OUT/TAG/"coverage.json"


def version():
    return guard(TAG,[HERE/q for q in ("CAMERA_RESIZE.md","camera_resize.py","field.py",
                                 "camera_inventory.py","camera_truth.py","field_truth.py")]+
                 [SOCCER/"src"/"football"/n for n in ("net.py","pitch.py")]+[SOCCER/"models"/"field.onnx"])


def correspondence(ref):
    if not len(ref):return np.empty(0,np.int32)
    errors=np.linalg.norm(np.asarray(ref)[:,None,:]-POINTS[None,:,:],axis=-1)
    keep=errors<.0001
    require(np.all(keep.sum(axis=1)==1)and np.max(keep.sum(axis=0))==1,"ambiguous landmark names")
    return keep.argmax(axis=1)


def select(part):
    groups=defaultdict(list)
    scope=source.read(part,source.version())
    with source.archive(part,True)as z:
        for q in scope:
            if q["role"]not in ("same","later"):continue
            # Inspect how many annotated junctions can be scored, no predicted values.
            ref=truth.reference(z,part,q)
            if len(ref.metres)>=2:
                groups[q["game"],q["role"]].append(q)
    chosen=[min(rows,key=lambda e:(e["hash"],e["i"]))for bucket,rows in sorted(groups.items())]
    return chosen,dict(games=source.GROUPS[part][1],included=len({q["game"]for q in chosen}),
                       strata=len(chosen),eligible=sum(map(len,groups.values())),images=len(scope),
                       roles=Counter(q["role"]for q in chosen),
                       reused=sum(q["i"]<32 and part=="train"for q in chosen))


def input_specs():
    return dict(app=field.revision(),index=file_hash(source.INDEX),version=version())


def inventory():
    code=input_specs()
    correspondence(list(gt.INTERSECTIONS.values()))
    trials={}
    for k in SETS:
        selected,info=select(k)
        trials[k]=dict(rows=selected,info=info)
        print(k,info,flush=True)
    save(INDEX,dict(code=code,trials=trials))


def items(part):
    data=load(INDEX)
    require(data["code"]==input_specs(),"sampling version")
    return data["trials"][part]["rows"]


class PitchOnly:
    landmarks=Vision.landmarks

    def __init__(self):
        self.field=Network("field",cpu=True)
        require(self.field.size==640 and self.field.model.get_outputs()[0].shape==[1,101,8400],
                "expected pose network")


def predict(engine,bgr,arm):
    require(arm in ARMS and bgr.shape==(540,960,3),"format")
    size=engine.field.size
    cv.setRNGSeed(field.SEED)
    image=cv.resize(bgr,(size,size),interpolation=cv.INTER_LINEAR)if arm=="square"else bgr
    score,keys=engine.landmarks(image)
    if arm=="square":
        keys[:,:2]*=np.array([960,540])/size
    require(keys.shape==(32,3)and np.isfinite(keys).all()and np.isfinite(score),"raw output")
    h=calibrate(score,keys,bgr.shape)
    return dict(score=score,key=keys.tolist(),matrix=h.tolist()if h is not None else None)


def measure(record,ref):
    k=correspondence(ref.metres)
    marks=np.array(record["key"],dtype=np.float32)[k]
    x,y,s=marks.T
    confidence=(s>.47)&(record["score"]>=.45)
    visible=confidence&(x>=-.02*960)&(x<=1.02*960)&(y>=0)&(y<540)
    error=np.linalg.norm(marks[:,:2]-ref.pixels,axis=1)
    h=record["matrix"]
    xy=truth.distance(h,ref.pixels,ref.metres) if h is not None else np.empty(0)
    hits=visible&(error<=10)
    correct=np.zeros(len(k),bool)if h is None else xy<=2
    total=dict(photos=1,ref=len(k),given=int(visible.sum()),strong=int(confidence.sum()),
               five=int((visible&(error<=5)).sum()),ten=int(hits.sum()),twenty=int((visible&(error<=20)).sum()),
               mapped=int(h is not None),located=len(xy),hit=int(correct.sum()),large=int((xy>5).sum()),
               join=int((correct&hits).sum()))
    return total,hits,correct


def path(kind,entry):
    return CACHE/TAG/kind/f"{entry['i']:05d}.json"


def result(kind):
    return OUT/TAG/(kind+".json")


def provenance(part):
    return dict(split=part,code=version(),selection=file_hash(INDEX))


def validate(data,header):
    require(data["header"]==header and list(data["results"])==list(ARMS),"resize trial identity")
    return data["results"]


def process(part,engine,start):
    selected=items(part)
    stamp=provenance(part)
    with source.archive(part,True) as z:
        for i,r in enumerate(selected,1):
            destination=path(part,r)
            header=dict(stamp,id=r["i"],jpeg=r["hash"])
            if destination.exists():
                validate(load(destination),header)
                continue
            bgr=source.input_image(z,part,r)
            data=dict(header=header,results={key:predict(engine,bgr,key)for key in ARMS})
            validate(data,header)
            save(destination,data)
            if i%25==0 or i==1 or i==len(selected):
                print("inference",part,i,len(selected),round(time.monotonic()-start,2),flush=True)


def evaluate(part):
    selected=items(part)
    stamp=provenance(part)
    measured=[]
    totals={k:Counter()for k in ARMS}
    with source.archive(part,True)as z:
        for r in selected:
            d=load(path(part,r))
            pair=validate(d,dict(stamp,id=r["i"],jpeg=r["hash"]))
            ref=truth.reference(z,part,r)
            info={k:measure(pair[k],ref)for k in ARMS}
            cols={}
            for k,(m,near,good) in info.items():
                joint=int((near&info["original"][1]).sum())
                joint_h=int((good&info["original"][2]).sum())
                m.update(bothTen=joint,bothHit=joint_h)
                require(0<=m["five"]<=m["ten"]<=m["twenty"]<=m["given"]<=m["strong"]<=m["ref"] and
                        m["hit"]+m["large"]<=m["located"]<=m["ref"],"resize population")
                cols[k]=m
                totals[k].update(m)
            measured.append(dict(i=r["i"],game=r["game"],role=r["role"],metrics=cols))
    save(result(part),dict(source=stamp,rows=measured,totals=totals))
    print("evaluation",part,totals,flush=True)


def read(part):
    d=load(result(part))
    require(d["source"]==provenance(part)and len(d["rows"])==len(items(part)),"resize evidence")
    return d


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("stages",nargs="+",choices=("select",*SETS,"score"))
    opt=cli.parse_args()
    cv.setNumThreads(1)
    engine=None
    start=time.monotonic()
    for stage in opt.stages:
        if stage=="select":inventory()
        elif stage=="score":
            for part in SETS:evaluate(part)
        else:
            if engine is None:engine=PitchOnly()
            process(stage,engine,start)

