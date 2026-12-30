"""Player-only comparison on entire basketball and football SportsMOT validation sets.

Images are read by exact archive member name with no filesystem extraction. No
annotations enter either detector. The scorer runs after prediction has finished.
"""
from __future__ import annotations

import argparse
import configparser
import math
import re
import tarfile
import time

import cv2 as cv
from common import CACHE, RAW, SOCCER, STUDIO, OUT, file_hash, guard, load, save
from football.net import Vision
from football.analysis import Pipeline, settings
from courts.geometry import Settings
from courts.session import Networks, Session
import numpy as np

BASE=RAW/"sportsRoot"
TAG="sportsmot-val"
FILE=BASE/"dataset/val.tar"


def members():
    def items(k):
        seqs=(BASE/f"splits_txt/{k}.txt").read_text().split()
        if len(set(seqs))!=len(seqs)or any(not re.fullmatch(r'v_[a-zA-Z0-9_-]+_c\d+',v)for v in seqs):
            raise ValueError("missing or invalid split")
        return set(seqs)
    val=items("val")
    soccer=val&items("football")
    basketball=val&items("basketball")
    if (len(val),len(soccer),len(basketball))!=(45,15,15)or soccer&basketball:
        raise ValueError("unexpected split sizes")
    return {"soccer":sorted(soccer),"basketball":sorted(basketball)}


def data(archive,path,limit):
    member=archive.getmember(path)
    if not member.isfile()or not 0<member.size<=limit:
        raise ValueError(path)
    with archive.extractfile(member) as f:
        return f.read()


def length(archive,seq):
    info=configparser.ConfigParser(interpolation=None)
    info.read_string(data(archive,f"val/{seq}/seqinfo.ini",1024).decode("utf8"))
    d=info["Sequence"]
    if tuple(d[k]for k in ("name","imDir","frameRate","imWidth","imHeight","imExt"))!=(seq,"img1","25","1280","720",".jpg"):
        raise ValueError("unexpected metadata")
    return int(d["seqLength"])


def samples(n,court):
    # Same time grids as the product's file runners. Basketball takes the first
    # source frame at or after a tick. Football takes the last at or before it.
    hz=10 if court else 6
    for k in range((n*hz+24)//25):
        i=(25*k+(hz-1 if court else 0))//hz
        if i<n:
            yield 1+i, (i/25 if court else k/hz)


def predict(sports):
    digest=load(OUT/"sportsRoot-inputs.json")["sportsRoot/dataset/val.tar"]["digest"]
    if digest!=file_hash(FILE):
        raise ValueError("archive hash changed")
    cv.setNumThreads(1)
    start=time.monotonic()
    with tarfile.open(FILE,"r:") as archive:
        names=archive.getnames()
        if len(set(names))!=len(names):
            raise ValueError("duplicate members")
        for sport in sports:
            group=f"{TAG}-{sport}"
            court=sport=="basketball"
            net=None
            if court:
                files=[*(STUDIO/"courts").glob("*.py"),STUDIO/"models/basketball-yolox-m-640.onnx",SOCCER/"src/football/pose.py"]
            else:
                files=[*(SOCCER/"src/football").glob("*.py"),*(SOCCER/"models").glob("*.onnx")]
            signature=guard(group,[*files,STUDIO/"validation/mot.py"])
            for seq in members()[sport]:
                n=length(archive,seq)
                target=CACHE/group/(seq+".json")
                if target.is_file():
                    stored=load(target)
                    if (stored["digest"],stored["signature"],stored["seq"],stored["n"])!=(digest,signature,seq,n):
                        raise ValueError("stale cache")
                    continue
                if net is None:
                    net=Networks() if court else Vision("standard",cpu=True)
                if court:
                    cfg=Settings.from_dict(dict(sport=sport,mode="auto",camera="follow"))
                    assert cfg.fps==10
                    app=Session(cfg,net)
                else:
                    assert net.fps==6
                    app=Pipeline(settings(dict(mode="standard",ocr=False),n/25),net)
                print("start",sport,seq,n,flush=True)
                frames=[]
                for frame_id,t in samples(n,court):
                    jpg=data(archive,f"val/{seq}/img1/{frame_id:06d}.jpg",4*1024*1024)
                    image=cv.imdecode(np.frombuffer(jpg,dtype="u1"),cv.IMREAD_COLOR)
                    if image is None or image.shape!=(720,1280,3):
                        raise ValueError("bad frame")
                    frame=app.step(image,t)if court else app.observe(t,image)
                    frames.append([frame_id,frame])
                save(target,dict(digest=digest,seq=seq,sport=sport,n=n,signature=signature,frames=frames))
                print("done",seq,len(frames),round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--sports",nargs="+",choices=("basketball","soccer"),default=("soccer","basketball"))
    predict(p.parse_args().sports)

