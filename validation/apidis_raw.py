"""Decode only the checked video pieces, with recorded timestamps. No annotation imports."""
from __future__ import annotations

import hashlib
import io
import mmap
from pathlib import Path
import re

import cv2 as cv
import numpy as np
from PIL import Image

from common import RAW,OUT,file_hash,load

AP=RAW/"apidis"
START=1207759620
CAMERAS=tuple(range(1,8))
MINUTES=(47,48,49)
DTYPE=np.dtype([("s","<u4"),("us","<u4"),("offset","<i8"),("seq","<i8")])
MAGIC=bytes.fromhex("4c4946588645694d01000000")
HEADER=b"\xff\xd8\xff\xe0\x00\x10JFIF"
ALT=RAW/"apindex/h264/CAMERA2/20080409/camera2_20080409T184700Z.avi.idx"


def raw(cam,minute):
    assert cam in CAMERAS and minute in MINUTES
    tag="apraw1"if cam<=4 else"apraw2"
    return RAW/tag/f"camera{cam}/videos/camera{cam}_20080409T18{minute}00+02.mjpeg"


def proxy(cam,ext="avi"):
    assert cam in CAMERAS
    return AP/f"ps/camera{cam}-ps_20080409T164700Z.{ext}"


def checked(f):
    rel=f.relative_to(RAW)
    r=load(OUT/(rel.parts[0]+"-inputs.json"))[rel.as_posix()]
    if f.stat().st_size!=r["size"]or file_hash(f)!=r["digest"]:
        raise ValueError("APIDIS input changed "+str(rel))
    return r["digest"]


def parse_idx(path):
    data=path.read_bytes()
    assert data[:12]==MAGIC
    a=np.frombuffer(data,dtype=DTYPE,offset=12)
    assert (a["seq"]==np.arange(len(a))).all() and (np.diff(a["offset"])>0).all()
    ts=(a["s"].astype(np.int64)-START)*1_000_000+a["us"]
    assert (np.diff(ts)>0).all()
    return a,ts


def index(cam,minute):
    path=raw(cam,minute)
    src=Path(str(path)+".idx")
    checked(src)
    idx,ts=parse_idx(src)
    with path.open("rb")as stream,mmap.mmap(stream.fileno(),0,access=mmap.ACCESS_READ)as body:
        markers=np.array([m.start()for m in re.finditer(HEADER,body)])
    changed=(cam,minute)==(2,47)
    if changed:
        checked(ALT)
        other,clock=parse_idx(ALT)
        assert len(idx)==1223 and len(other)==1222 and np.array_equal(clock,ts[:-1])
        assert round(ts[-1]/1000)==59937
        assert np.count_nonzero(idx["offset"][:-1]!=markers)==343
        idx,ts=other,clock
    assert np.array_equal(idx["offset"],markers)
    t=np.rint(ts/1000).astype(np.int64)
    assert t[0]>=(minute-47)*60000 and t[-1]<(minute-46)*60000 and np.diff(t).min()>0
    sizes=np.diff(np.append(markers,path.stat().st_size))
    assert markers[0]==0 and sizes.min()>100_000 and sizes.max()<500_000
    return [(int(k),int(us),int(ms),int(at),int(n))for k,(us,ms,at,n)in enumerate(zip(ts,t,markers,sizes))]


def frames(cam,minute,idx):
    with raw(cam,minute).open("rb")as f:
        for k,us,ms,offset,size in idx:
            assert f.tell()==offset
            payload=f.read(size)
            assert len(payload)==size and payload.startswith(HEADER)
            with Image.open(io.BytesIO(payload),formats=["JPEG"])as im:
                assert im.size==(1600,1200)
                image=cv.cvtColor(np.asarray(im.convert("RGB")),cv.COLOR_RGB2BGR)
            yield k,us,ms,image
        assert not f.read(1)


def ps_clock(cam):
    p=proxy(cam,"avi.idx")
    checked(p)
    _,ts=parse_idx(p)
    assert len(ts)==1500 and np.array_equal(ts,np.arange(1500)*40000)
    return (ts//1000).tolist()


def run_key(cam,ps=False):
    paths=[proxy(cam),proxy(cam,"avi.idx")]if ps else[
        path for minute in MINUTES for path in (raw(cam,minute),Path(str(raw(cam,minute))+".idx"))]
    if not ps and cam==2:
        paths.append(ALT)
    return hashlib.sha256("".join(checked(f)for f in paths).encode()).hexdigest()


if __name__=="__main__":
    for cam in CAMERAS:
        print(cam,[len(index(cam,m))for m in MINUTES],len(ps_clock(cam)),flush=True)
