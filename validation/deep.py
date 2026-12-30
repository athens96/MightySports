"""Single-frame basketball check on DeepSportRadar Basketball Instants v4.

Run both court cameras independently and reset for every still. Only the scorer
can see camera assignment, visibility, masks, court coordinates or calibration.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import re
import time
from pathlib import Path
from zipfile import ZipFile

import cv2 as cv
import numpy as np

from common import CACHE,OUT,RAW,SOCCER,STUDIO,file_hash,guard,load,save
from fetch import fetch

SOURCE="https://www.kaggle.com/api/v1/datasets/download/deepsportradar/basketball-instants-dataset?datasetVersionNumber=4"
NAME="deep/instants-v4.zip"
SIZE=6589981383
SHA="5a586195ac72ff853063aa85418578c64007ad8e547c38b2feee98ee43b38f0b"
FILE=RAW/NAME
INDEX="basketball-instants-dataset.json"


def inventory(z):
    names=z.namelist()
    if len(set(names))!=len(names) or len(names)!=2509:
        raise ValueError("archive member inventory changed")
    labels=json.loads(z.read(INDEX))
    instants={}
    for row in labels:
        arena=row["arena_label"]
        game=int(row["game_id"])
        stamp=int(row["timestamp"])
        if not re.fullmatch("KS-FR-[A-Z0-9-]+",arena)or row["num_cameras"]!=2:
            raise ValueError("unknown source")
        if stamp in instants:
            raise ValueError("duplicate instant")
        stems=[f"{arena}/{game}/camcourt{camera}_{stamp}" for camera in (1,2)]
        for stem in stems:
            if stem+".json"not in names or stem+"_0.png"not in names:
                raise ValueError("paired cameras required")
        instants[stamp]=dict(stems=stems,game=game)
    if (len(instants),len({r["game"]for r in instants.values()}))!=(364,37):
        raise ValueError("incomplete split")
    return instants


def decode(z,path,flag):
    entry=z.getinfo(path)
    if not entry.is_dir()and entry.file_size<=32*1024*1024:
        arr=cv.imdecode(np.frombuffer(z.read(entry),dtype=np.uint8),flag)
        if arr is not None and arr.shape[:2]in ((1234,1624),(1752,2336),(2054,2456)):
            return arr
    raise ValueError("unexpected image format")


def infer(z,mode):
    from courts.geometry import Settings
    from courts.session import Networks, Session
    group=f"deepsport-{mode}"
    cfg=Settings.from_dict(dict(sport="basketball",mode=mode,camera="follow"))
    revision=guard(group,[Path(__file__),*(STUDIO/"courts").glob("*.py"),
                    STUDIO/"models/basketball-yolox-m-640.onnx",SOCCER/"src/football/pose.py",
                    *(SOCCER/"models").glob("*.onnx")])
    nets=Networks()
    begin=time.monotonic()
    for i,(stamp,item)in enumerate(sorted(inventory(z).items()),1):
        file=CACHE/group/f"{stamp}.json"
        if file.is_file():
            old=load(file)
            if (old["revision"],old["stamp"],old["source"])!=(revision,stamp,SHA):
                raise ValueError("stale instant")
            continue
        views=[]
        for stem in item["stems"]:
            frame=decode(z,stem+"_0.png",cv.IMREAD_COLOR)
            output=Session(cfg,nets).step(frame,0.)
            h,w=frame.shape[:2]
            views.append(dict(w=w,h=h,ball=output["ball"],players=len(output["players"]),status=output["status"]))
        save(file,dict(source=SHA,revision=revision,stamp=stamp,views=views))
        if not i%20 or i in (1,364):
            print(mode,i,round(time.monotonic()-begin,2),flush=True)


def project(cal,point):
    rotation=np.array(cal["R"]).reshape(3,3)
    pos=np.array(cal["poscam"])
    mat=np.array(cal["KK"]).reshape(3,3)
    distort=np.array(cal["kc"])
    t=np.array(cal["T"])
    if np.linalg.norm(rotation@pos+t)>.02 or np.max(abs(rotation@rotation.T-np.eye(3)))>1e-5:
        raise ValueError("bad pose")
    if (rotation@point+t)[2]<=0:
        raise ValueError("negative depth")
    # This is a 3-D projection, including distortion, not a floor homography.
    u,v=cv.projectPoints(np.array([point],float),rotation,t,mat,distort)[0][0,0]
    return float(u),float(v)


def reference(z):
    split=inventory(z)
    out=[]
    for row in json.loads(z.read(INDEX)):
        stamp=row["timestamp"]
        balls=[a for a in row["annotations"]if a["type"]=="ball"]
        if len(balls)!=1:
            raise ValueError("expect one ball per scene")
        a=balls[0]
        index=int(a["image"])
        if index not in (0,1):
            raise ValueError("camera index")
        info=split[stamp]
        stem=info["stems"][index]
        record=json.loads(z.read(stem+".json"))
        cal=record["calibration"]
        moment=record.get("timestamp_0",record.get("timestamp"))
        first=record.get("sequence_timestamps",[moment])[0]
        if moment!=stamp or first!=stamp or cal["view_index"]!=index+1 or record["view"]!=index+1:
            raise ValueError("alignment")
        w,h=cal["img_width"],cal["img_height"]
        u,v=project(cal,a["center"])
        if not 0<=u<w or not 0<=v<h:
            raise ValueError("target outside annotated view")
        mask=None
        path=stem+"_humans.png"
        if row["annotated_human_masks"] and path in z.namelist():
            pixels=decode(z,path,cv.IMREAD_UNCHANGED)
            if pixels.shape!=(h,w) or pixels.dtype!=np.uint16:
                raise ValueError("mask misaligned")
            y,x=np.nonzero(pixels//1000==3)
            if len(x):
                mask=dict(box=[int(x.min()),int(y.min()),int(x.max()),int(y.max())],
                          inside=bool(pixels[int(v+.5),int(u+.5)]//1000==3),
                          error=math.hypot(u-float(x.mean()),v-float(y.mean())),size=len(x))
        out.append(dict(stamp=stamp,camera=index,game=info["game"],w=w,h=h,u=u,v=v,mask=mask,
                   visible=bool(a["visible"]),maskAvailable=row["annotated_human_masks"] and path in z.namelist()))
    if sum(q["visible"]for q in out)!=320:
        raise ValueError("visibility inventory")
    print("calibration",len(out),"visible",sum(q["visible"]for q in out))
    for flag in (True,False):
        masks=[q["mask"]for q in out if q["mask"]and q["visible"]==flag]
        if masks:
            print(flag,"in mask",sum(m["inside"]for m in masks),"/",len(masks),
                   "pixel centroid error p50,p90",np.quantile([m["error"]for m in masks],[.5,.9]))
    save(CACHE/"instant-reference.json",out)
    return out


def score(mode):
    group=f"deepsport-{mode}"
    records=collections.defaultdict(list)
    for q in load(CACHE/"instant-reference.json"):
        stamp=q["stamp"]
        doc=load(CACHE/group/f"{stamp}.json")
        if doc["source"]!=SHA or doc["stamp"]!=stamp:
            raise ValueError("invalid source")
        row=doc["views"][q["camera"]]
        if (row["w"],row["h"])!=(q["w"],q["h"]):
            raise ValueError("mismatched image")
        b=row["ball"]
        error=None
        box_hit=False
        if b is not None:
            x,y=b["u"]*q["w"],b["v"]*q["h"]
            error=math.hypot(x-q["u"],y-q["v"])
            if q["mask"]:
                x1,y1,x2,y2=q["mask"]["box"]
                box_hit=x1<=x<x2+1 and y1<=y<y2+1
        records[q["game"]].append(dict(width=q["w"],height=q["h"],status=row["status"],visible=q["visible"],
              source=b["source"]if b else None,err=error,pred=b is not None,boxHit=box_hit,
              mask=q["mask"]is not None,aligned=q["mask"]["inside"]if q["mask"]else None,
              centroid=q["mask"]["error"]if q["mask"]else None))
    for game,rows in records.items():
        save(OUT/group/f"{game}.json",dict(game=game,mode=mode,tests=rows))
    allrows=sum(records.values(),[])
    print("ball",mode,len(allrows),sum(r["pred"]for r in allrows),
          {d:sum(r["visible"]and r["pred"]and r["err"]<=d for r in allrows)for d in (6,12,24)})


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("part",choices=("download","reference","auto","detail"))
    task=parser.parse_args().part
    if task=="download":
        if fetch((SOURCE,NAME,SIZE,SHA))=="failed":
            raise SystemExit(1)
    else:
        if file_hash(FILE)!=SHA:
            raise ValueError("published archive differs from the tested download")
        save(OUT/"deep-inputs.json",{NAME:dict(url=SOURCE,size=SIZE,digest=SHA)})
        cv.setNumThreads(1)
        with ZipFile(FILE)as z:
            if task=="reference":
                reference(z)
            else:
                infer(z,task)
                score(task)
