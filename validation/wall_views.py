"""Freeze geometry and app wall attempts independently of photo or movie event labels."""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import time

import cv2 as cv
import numpy as np

from common import HERE,OUT,CACHE,SOCCER,guard,load,save,file_hash
from camera_inventory import require,GROUPS
from camera_video import risk,image,options,src,app
import snframe_run as photos
import restart_video as timing
import wall_image as cues

TAG="wall-observations"
ARMS=("app","pitch")
TAKERS=("owner","nearest")
PARTS=(*GROUPS,*("film-"+k for k in src.SPLITS))


def version():
    core=guard(TAG,[HERE/n for n in ("SPATIAL_WALL.md","wall_image.py","wall_views.py",
             "camera_candidates.py","camera_risk.py","camera_video.py","snframe_run.py","gs_run.py",
             "restart_video.py","restart_video.mjs","camera_inventory.py","common.py")]+[SOCCER/"src/football/pitch.py"])
    return dict(core=core,film=app.version(),photos=photos.version(),timing=timing.version(),
        option=options.version(),image=image.version(),risk=risk.version())


def path(part,key):return CACHE/TAG/part/(key+".npz")


def summary(part):return OUT/TAG/(part+".json")


def inputs(part,rev):
    require(part in PARTS,"only registered series")
    film=part.startswith("film-")
    a=load(risk.TUNE)["source"]["signature"]["device"]
    sig=image.signature(part,a,rev["image"])
    trace={}
    for key in image.pieces(part):
        source=app.path("standard",key)if film else photos.path(part,int(key)*image.GROUP)
        trace[key]=[file_hash(p)for p in (source,options.path(part,key),image.path(part,key))]
    return dict(part=part,code=rev,image=sig,checks=None if film else file_hash(photos.CHECK),
                source=trace,model=file_hash(risk.TRAIN),rule=file_hash(risk.TUNE))


def bundles(part,signature):
    rev=signature["code"]
    movie=part.startswith("film-")
    device=signature["image"]["device"]
    forest=risk.reader(device)
    threshold=risk.chosen(device)
    if not movie:
        checks=load(photos.CHECK)
        require(checks["signature"]==rev["photos"],"inference identity")
        docs=iter(photos.groups(part,rev["photos"]))
    for key in signature["source"]:
        rows=options.read(part,key,rev["option"],signature["image"])
        picks=risk.select(rows,forest)
        if movie:
            packets=app.read("standard",key,part[5:],rev["film"])["rows"]
        else:
            dest,subset,stamp=next(docs)
            require(file_hash(dest)==checks["parts"][part]["checks"][dest.name][0]
                    and dest.stem==key,"same photo batch")
            predictions=photos.read_chunk(dest,subset,stamp)
            packets=[(f"{part}/{doc['i']:05d}.jpg",doc["hash"],None,p["frame"])
                     for doc,p in zip(subset,predictions,strict=True)]
        series=[]
        for row,pick,(i,jpeg,raw,frame)in zip(rows,picks,packets,strict=True):
            require(row["name"]==i and row["jpeg"]==jpeg and row["input"]==raw,"observation and camera align")
            chosen=risk.decision(row,pick,threshold)
            h=np.asarray(chosen["matrix"],float)if chosen is not None else None
            series.append((frame,h))
        yield key,series


def stationary(f,query):
    # Earlier frames are exact copies. Never interpret duration or count as evidence of stillness.
    r=np.zeros((len(TAKERS),4),dtype=float)
    if not timing.valid(f)or (f["owner"]is None and timing.nearest(f)is None):return r
    sequence=[dict(f,t=i/10)for i in range(9)]
    last=query("stationary",10,sequence)[-1]
    for i,members in enumerate(last):
        if members:
            p=np.array([p[3:7]for p in f["p"]if p[0]in members],float)
            require(len(p)==len(members),"wall envelopes use only their own detections")
            r[i]=[*p[:,:2].min(axis=0),*p[:,2:].max(axis=0)]
    return r


def block(series,wall=None):
    movie=wall is None
    scale=.75 if movie else 1.
    times=[]
    stationary_boxes=[]
    groups={k:[]for k in cues.VARIANTS}
    for f,h in series:
        a=cues.normalize(f,scale)
        b=cues.normalize(f,scale,h)if h is not None else a
        if not movie:
            original=stationary(a,wall)
            stationary_boxes.append([original,stationary(b,wall)if a is not b else original.copy()])
        times.append([f["scene"],int(f["state"]=="play"),int(h is not None),int(len(f["b"])>0)])
        for variant,obs in (("screen",a),("pitch",b)):
            groups[variant].append(cues.features(obs,variant))
    data=dict(status=np.asarray(times,"i8"))
    if not movie:data["stationary"]=np.asarray(stationary_boxes,float)
    for variant,rows in groups.items():
        data[variant+"_offset"]=np.cumsum([0]+[len(r)for _,r,_ in rows],dtype="i8")
        data[variant+"_frames"]=np.vstack([s for s,_,_ in rows])
        data[variant+"_rects"]=np.vstack([r for _,r,_ in rows])
        data[variant+"_samples"]=np.vstack([x for _,_,x in rows])
    validate(data,movie,len(series))
    return data


def validate(data,movie,n):
    require(data["status"].shape==(n,4) and np.all(np.isin(data["status"][:,1:],(0,1))),"scene flags")
    if not movie:require(data["stationary"].shape==(n,len(ARMS),len(TAKERS),4),"stationary arms")
    for v in cues.VARIANTS:
        z,_,x=cues.features(cues.empty(),v)
        offsets=data[v+"_offset"]
        k=offsets[-1]
        require(offsets.shape==(n+1,) and offsets[0]==0 and np.all(np.diff(offsets)>=0),"every frame")
        require(data[v+"_frames"].shape==(n,len(z))and data[v+"_rects"].shape==(k,4)
              and data[v+"_samples"].shape==(k,x.shape[1]),"candidate shapes")
    require(all(np.isfinite(t).all()for t in data.values()),"all finite")
    return data


def read(part,rev):
    doc=load(summary(part))
    require(doc["signature"]==inputs(part,rev),"same features and inputs")
    movie=part.startswith("film-")
    require(list(doc["trace"])==list(doc["signature"]["source"]),"same cache order")
    for key,(digest,n)in doc["trace"].items():
        p=path(part,key)
        require(file_hash(p)==digest,"features cache changed")
        with np.load(p,allow_pickle=False)as fh:
            yield key,validate(dict(fh),movie,n)


def compute(part,rev):
    started=time.monotonic()
    signature=inputs(part,rev)
    movie=part.startswith("film-")
    trace={}
    with (nullcontext() if movie else timing.engine())as wall:
        for key,series in bundles(part,signature):
            data=block(series,wall)
            dest=path(part,key)
            dest.parent.mkdir(parents=True,exist_ok=True)
            partial=dest.with_suffix(".partial")
            with partial.open("wb")as handle:np.savez_compressed(handle,**data)
            partial.replace(dest)
            trace[key]=[file_hash(dest),len(series)]
            if len(trace)%20==0:print(part,len(trace),len(signature["source"]),round(time.monotonic()-started,2),flush=True)
    n=sum(v[1]for v in trace.values())
    require(n==(180*src.SPLITS[part[5:]]if movie else GROUPS[part][0]),"all observations")
    require(inputs(part,rev)==signature and rev==version(),"identical sources after inference")
    save(summary(part),dict(signature=signature,trace=trace))
    print("complete",part,n,round(time.monotonic()-started,2),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("parts",choices=PARTS,nargs="+")
    params=cli.parse_args()
    cv.setNumThreads(1)
    revision=version()
    for p in params.parts:
        if summary(p).exists():
            print("verified",p,sum(len(z["status"])for _,z in read(p,revision)),flush=True)
        else:compute(p,revision)

