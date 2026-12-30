"""Image-only keypoints for fixed photographs and original GSR video ticks.

Only names and image checksums cross the model interface. Camera and field
annotations are processed in another interpreter after the predictions exist.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
import time

import cv2 as cv
import numpy as np

from common import OUT, HERE, CACHE, file_hash, guard, save,load
import gs_source as video
import camera_inventory as source
from camera_inventory import require

TAG="mark-features"
KINDS=("train","valid","test","wc","ts","film-train","film-valid","film-test")
GROUP=48


def version():
    return guard(TAG,[HERE/n for n in ("CAMERA_INPUT.md","CAMERA_OVERLAP.md","camera_inventory.py","field.py",
                                   "gs_source.py","camera_predict.py","pitch_heat.py","pitch_parity.py")])


def path(kind,part):
    require(kind in KINDS and str(part).replace("-","").isalnum(),"frame handle")
    return CACHE/TAG/kind/(str(part)+".json")


def pieces(kind):
    if kind in source.GROUPS:
        n=source.GROUPS[kind][0]
    elif kind in ("wc","ts"):
        from field import COLD
        n=COLD[kind]
    else:
        split=kind.removeprefix("film-")
        with video.open_split(split,False)as (_,keys,_):
            return keys
    return [f"{i:04d}"for i in range((n+GROUP-1)//GROUP)]


def pictures(kind,start=0):
    if kind in source.GROUPS:
        records=source.read(kind,source.version())
        with source.archive(kind)as z:
            for r in records[start:]:
                bgr=source.input_image(z,kind,r)
                yield f"{kind}/{r['i']:05d}.jpg",r["hash"],None,bgr
    elif kind in ("wc","ts"):
        from field import picture,sources
        for i,(_,name,data)in enumerate(sources(kind)):
            if i<start:continue
            bgr=picture(data,kind)
            yield name,sha256(data).hexdigest(),sha256(bgr).hexdigest(),cv.resize(bgr,(960,540),interpolation=cv.INTER_AREA)
    else:raise ValueError("unsupported image task")


def batches(kind,done):
    if kind.startswith("film-"):
        split=kind[5:]
        with video.open_split(split,False)as (z,ordered,_):
            for k in ordered:
                if k in done:continue
                def read_frame(clip):
                    for n,_ in video.ticks(6):
                        bgr,digest=video.read_inputs(z,clip,n)
                        yield n,digest,sha256(bgr).hexdigest(),cv.resize(bgr,(960,540),interpolation=cv.INTER_AREA)
                yield k,read_frame(k)
        return
    blocks=pieces(kind)
    first=next((i for i,part in enumerate(blocks)if part not in done),len(blocks))
    if first==len(blocks):return
    require(set(blocks[:first])==done,"partial output in the middle of an image split")
    stream=pictures(kind,first*GROUP)
    from itertools import islice
    for k in blocks[first:]:
        yield k,islice(stream,GROUP)
    require(next(stream,None)is None,"unread image")


def preflight(device):
    return OUT/"mark-parity"/(device+".json")


def signature(kind,device,code):
    if kind.startswith("film-"):
        root=video.ids(kind[5:])["digest"]
    elif kind in ("wc","ts"):
        index=load(OUT/"fieldmarks-inputs.json")
        root=index["fieldmarks/"+("worldcup14.tar.gz"if kind=="wc"else"ts-worldcup.zip")]["digest"]
    else:
        root=source.record(kind)[1]["digest"]
    require(file_hash(source.INDEX)==load(preflight(device))["data"],"inventory preflight mismatch")
    return dict(kind=kind,code=code,device=device,preflight=file_hash(preflight(device)),input=root)


def verify_block(doc,kind,part,sig):
    require(doc["source"]==sig and doc["part"]==part,"landmark source")
    items=doc["items"]
    require(len(set(p["name"]for p in items))==len(items)and items,"unique frame")
    if kind.startswith("film-"):
        require([p["name"]for p in items]==[k for k,t in video.ticks(6)],"incomplete image sampling")
    else:
        n=source.GROUPS[kind][0]if kind in source.GROUPS else({"wc":186,"ts":887}[kind])
        require(len(items)==min(GROUP,n-int(part)*GROUP),"photo count")
    for row in items:
        require(len(row["jpeg"])==64 and len(row["rgb"])==64 and len(row["key"])==57 and
                len(row["line"])==46,"landmark fields")
    return items


def read(kind,part,sig):
    return verify_block(load(path(kind,part)),kind,part,sig)


def points(model,image):
    z=model.points(image)
    require(np.isfinite(z).all() and np.all((z[:,2]>=0)&(z[:,2]<=1)) and np.all(z[:,:2]>=0)
            and np.all(z[:,:2]<[960,540]),"map values")
    return [[int(x),int(y),float(p)]for x,y,p in z]


def run(device,kinds):
    import torch
    import pitch_parity
    from pitch_heat import FrozenMaps
    cv.setNumThreads(1)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    pitch_parity.verify(device)
    code=version()
    begin=time.monotonic()
    key_model=FrozenMaps("SV_kp",device=device,half=device=="mps")
    line_model=FrozenMaps("SV_lines",device=device,half=device=="mps")
    for kind in kinds:
        names=pieces(kind)
        sig=signature(kind,device,code)
        done=set()
        for part in names:
            if path(kind,part).is_file():
                read(kind,part,sig)
                done.add(part)
        print("start",kind,len(names),len(done),flush=True)
        for part,frames in batches(kind,done):
            rows=[]
            for name,jpeg,original,bgr in frames:
                rgb=np.ascontiguousarray(bgr[:,:,::-1])
                key=points(key_model,rgb)
                lines=points(line_model,rgb)
                rows.append(dict(name=name,jpeg=jpeg,input=original,rgb=sha256(rgb).hexdigest(),key=key,line=lines))
            data=dict(source=sig,part=part,items=rows)
            verify_block(data,kind,part,sig)
            save(path(kind,part),data)
            done.add(part)
            if len(done)%5==0 or len(done)<=3 or len(done)==len(names):
                print(kind,part,len(done),len(rows),round(time.monotonic()-begin,2),flush=True)
        require(done==set(names),"incomplete feature run")
    print("complete",kinds,flush=True)


if __name__=="__main__":
    import torch
    cli=argparse.ArgumentParser()
    cli.add_argument("kinds",nargs="+",choices=KINDS)
    cli.add_argument("--device",choices=("cpu","mps"),default="mps"if torch.backends.mps.is_available()else"cpu")
    opt=cli.parse_args()
    run(opt.device,opt.kinds or KINDS)

