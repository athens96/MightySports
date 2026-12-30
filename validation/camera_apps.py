"""Freeze standard production cold starts for the two new SoccerNet splits.

This extends the earlier fieldmarks check using the same decode, RNG seed and
Pipeline settings. Only the cache format and source indexing differ. Re-run the
first existing block to detect any inference drift before doing the longer run.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, file_hash, guard, load, save
import field
from football.analysis import Pipeline,settings
from football.net import Vision
import camera_inventory as source
from camera_inventory import require
import score_field

TAG="mark-baseline"
GROUP=48
SPLITS=("valid","train")
PREFLIGHT=OUT/TAG/"parity.json"


def version():
    return guard(TAG,[HERE/n for n in ("CAMERA_INPUT.md","CAMERA_OVERLAP.md","camera_inventory.py",
                                      "camera_apps.py","score_field.py","field.py","gs_source.py")])


def stamps(code):
    return dict(code=code,source=source.version(),app=field.revision(),index=file_hash(source.INDEX))


def read_archive():
    return {k:v["digest"]for k,v in load(OUT/"fieldmarks-inputs.json").items()}


def cold(net,bgr,settings):
    cv.setRNGSeed(field.SEED)
    return dict(sequence="sn",**field.frame(Pipeline(settings,net),bgr,0.))


def index(n):
    return range(0,n,GROUP)


def names(split,items):
    return [f"{source.key(split,g['i'])}.jpg"for g in items]


def path(split,i):
    require(split in SPLITS and i%GROUP==0,"baseline split")
    return CACHE/TAG/split/f"{i//GROUP:04d}.json"


def pack(sig,split,records):
    return dict(source=sig,kind=split,names=names(split,records),hashes=[q["hash"]for q in records],
                parity=file_hash(PREFLIGHT))


def checked(data,identity):
    require(len(data["predicted"])==len(identity["names"]) and
            all(data[k]==v for k,v in identity.items()),"baseline input identity")
    for p in data["predicted"]:
        m=p["matrix"]
        require(m is None or p["state"]=="play" and np.isfinite(m).all() and
                np.asarray(m).shape==(3,3),"field map type")
        require(p["sequence"]=="sn" and p["t"]==0 and not p["marked"] and
                0<=p["onBoard"]<=p["players"],"standard inference state")
    return data["predicted"]


def parity(net,cfg,sig):
    saved=CACHE/field.TAG/"sn"/"0000.json"
    identity=dict(source=sig,original=file_hash(saved))
    if PREFLIGHT.exists():
        verify(load(PREFLIGHT),identity)
        return
    previous=load(saved)
    score_field.checked(previous,sig["app"],read_archive())
    expected=source.read("test",sig["source"])[:GROUP]
    require(previous["names"]==names("test",expected) and previous["hashes"]==[r["hash"]for r in expected],
            "test set was re-indexed")
    counts=dict(exact=0,matrices=0,inputs=0)
    with source.archive("test")as z:
        for item,record in zip(expected,previous["predicted"],strict=True):
            bgr=source.input_image(z,"test",item)
            counts["inputs"]+=int(sha256(bgr).digest()==sha256(field.picture(
                                    source.image_bytes(z,"test",item["i"]),"sn")).digest())
            value=cold(net,bgr,cfg)
            counts["exact"]+=int(record==value)
            counts["matrices"]+=int(value["matrix"]is not None)
    output=dict(**identity,**counts)
    print("parity",counts,flush=True)
    verify(output,identity)
    save(PREFLIGHT,output)


def verify(data,identity):
    require(data["inputs"]==data["exact"]==GROUP and data["matrices"]>0 and
            all(data[k]==v for k,v in identity.items()),"cold-start output or inputs changed")


def read(split,sig):
    verify(load(PREFLIGHT),dict(source=sig,original=file_hash(CACHE/field.TAG/"sn"/"0000.json")))
    records=source.read(split,sig["source"])
    output={}
    for offset in index(len(records)):
        subset=records[offset:offset+GROUP]
        identity=pack(sig,split,subset)
        rows=checked(load(path(split,offset)),identity)
        for name,r,pred in zip(identity["names"],subset,rows,strict=True):
            require(name not in output,"repeated picture")
            output[name]=dict(**pred,digest=r["hash"])
    require(len(output)==len(records),"image population")
    return output


def run(splits):
    cv.setNumThreads(1)
    sig=stamps(version())
    cfg=settings(dict(mode="standard",ocr=False),1.)
    net=Vision("standard",cpu=True)
    begin=time.monotonic()
    parity(net,cfg,sig)
    for split in splits:
        if split=="parity":continue
        records=source.read(split,sig["source"])
        with source.archive(split,True) as z:
            for offset in index(len(records)):
                dest=path(split,offset)
                subset=records[offset:offset+GROUP]
                identity=pack(sig,split,subset)
                if dest.exists():
                    checked(load(dest),identity)
                    continue
                predictions=[cold(net,source.input_image(z,split,q),cfg)for q in subset]
                data=dict(**identity,predicted=predictions)
                checked(data,identity)
                save(dest,data)
                print(split,offset+len(subset),len(records),round(time.monotonic()-begin,2),flush=True)
        read(split,sig)
    print("done",*splits,flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("splits",choices=("parity",*SPLITS),nargs="+")
    run(cli.parse_args().splits)

