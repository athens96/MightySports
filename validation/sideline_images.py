"""Observations for checking near-reuse between still and broadcast releases."""
from __future__ import annotations

from collections import Counter
from pathlib import Path
import time

import cv2 as cv
import numpy as np

from common import CACHE, HERE, OUT, guard, load, save, file_hash
from camera_inventory import require
import gs_source as src
import snframe_index as index

TAG = "sideline-images"
FOLDER = CACHE / TAG
W,H = 160,90
PHOTO = dict(train=14161,valid=371,test=3141,excluded=5143)


def code():
    return guard(TAG,[Path(__file__),HERE/"SIDELINE.md",HERE/"snframe_index.py",
        HERE/"gs_source.py",HERE/"camera_inventory.py",HERE/"common.py",
        OUT/"calmarks-inputs.json", OUT/"gamestate-inputs.json", index.REPORT])


def reduced(bgr):
    require(bgr is not None and bgr.dtype==np.uint8 and bgr.shape in ((540,960,3),(1080,1920,3)), "source image")
    return cv.cvtColor(cv.resize(bgr,(W,H),interpolation=cv.INTER_AREA),cv.COLOR_BGR2GRAY)


def contrast(frame):
    a = frame.astype(np.int32)
    return int((np.diff(a,axis=0)**2).sum()+(np.diff(a,axis=1)**2).sum())


def difference(a,b):
    require(a.shape==b.shape and a.dtype==b.dtype==np.uint8,"matching views")
    err = a.astype(np.int32)-b
    n = err.size
    total = int(err.sum())
    energy = int((err*err).sum())
    centered = n*energy-total*total
    require(centered>=0,"non-negative variance")
    eps = min(contrast(a),contrast(b))
    return dict(same=int(energy==0),hit=int(abs(total)<=8*n and centered<=16*n*n),
                low=int(eps<9*(2*n-sum(a.shape))),mean=round(abs(total)/n,7),
                rms=round(centered**.5/n,7),score=centered)


def metric(values):
    require(values,"empty control")
    return dict(n=len(values),same=sum(q["same"]for q in values),hit=sum(q["hit"]for q in values),
                low=sum(q["low"]for q in values),weak=sum(q["hit"]*q["low"]for q in values),
                rms50=round(float(np.median([q["rms"]for q in values])),5))


def cache(label):
    require(label in index.cam.GROUPS or label.startswith("SNGS-"),"label")
    return FOLDER/(label+".npy"), OUT/TAG/(label+".json")


def ready(meta):
    images,path = cache(meta["label"])
    if not path.is_file():
        return False
    observed = load(path)
    require(observed["meta"]==meta and observed["images"]==file_hash(images),"cache "+meta["label"])
    return True


def write(meta,data,checks):
    require(data.shape==(meta["n"],H,W) and data.dtype==np.uint8,"cache size")
    dest,path = cache(meta["label"])
    temp = dest.with_suffix(".partial")
    with temp.open("wb") as f:
        np.save(f,data,allow_pickle=False)
    temp.replace(dest)
    save(path,dict(meta=meta,images=file_hash(dest),controls={name:metric(c)for name,c in checks.items()}))


def sheet(part):
    rows = index.read(part,index.version())
    require(all(i==row["i"]for i,row in enumerate(rows)),"photo order")
    return rows,[part if r["source"][0]==part else "excluded" for r in rows]


def sample(photo):
    enlarged = cv.resize(photo,(1920,1080),interpolation=cv.INTER_CUBIC)
    good,comp = cv.imencode(".jpg",enlarged,[cv.IMWRITE_JPEG_QUALITY,80])
    require(good,"control")
    return reduced(cv.imdecode(comp,cv.IMREAD_COLOR))


def photos(part,locked):
    rows,buckets = sheet(part)
    meta = dict(label=part,part=part,n=len(rows),signature=locked,groups=dict(Counter(buckets)))
    if ready(meta):
        return
    images = np.empty((len(rows),H,W),np.uint8)
    same = []
    with index.cam.archive(part,verify=True) as z:
        for i,r in enumerate(rows):
            frame = index.cam.input_image(z,part,r)
            images[i] = reduced(frame)
            if i%25==0:
                same.append(difference(images[i],sample(frame)))
    starts = range(0,len(rows),25)
    shifted = [difference(images[i],images[i+25 if i+25<len(rows) else 0])for i in starts]
    write(meta,images,dict(jpeg=same,different=shifted))


def movie(archive,key,part,locked):
    meta = dict(label=key,part=part,n=src.N,signature=locked)
    if ready(meta):
        return
    images = np.empty((src.N,H,W),np.uint8)
    for i in range(src.N):
        raw = np.frombuffer(src.encoded(archive,key,i),np.uint8)
        frame = cv.imdecode(raw,cv.IMREAD_COLOR)
        require(frame is not None and frame.shape==(1080,1920,3),"broadcast shape")
        images[i] = reduced(frame)
    next_frame = [difference(images[i],images[i+1])for i in range(0,src.N-1,src.FPS)]
    later = [difference(images[i],images[i+250])for i in range(0,src.N-250,src.FPS)]
    write(meta,images,dict(next=next_frame,later=later))


def main():
    cv.setNumThreads(1)
    start = time.monotonic()
    FOLDER.mkdir(exist_ok=True,parents=True)
    locked = code()
    def log(*args):
        print(*args,round(time.monotonic()-start,2),flush=True)
    for part in ("test","valid","train"):
        photos(part,locked)
        log("images",part,index.cam.GROUPS[part][0])
    n = 0
    for part in ("test","valid","train"):
        with src.open_split(part) as (archive,keys,_):
            for key in keys:
                movie(archive,key,part,locked)
                n += 1
                log("game",n,part,key)
    require(n==164 and code()==locked,"completed with same method")


if __name__=="__main__":
    main()

