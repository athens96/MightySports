"""Feed actual single photos into the application's cold-start PlayDetector. No labels here."""
from __future__ import annotations

from collections import Counter
from contextlib import contextmanager
import hashlib
import json
import re
import subprocess
import time
from zipfile import ZipFile

import cv2 as cv
import numpy as np
from common import BASEBALL,HERE,OUT,CACHE,RAW,file_hash,guard,load,save

ENGINE=BASEBALL/"engine"
MODEL=BASEBALL.parent/"out/broadcast/models/rtmo-s.onnx"
ARCHIVE=RAW/"battery/phc.zip"
TAG="battery-roles"
SPLITS=("test","val","train")
ARMS=("learned","rules")
ROLES=("batter","pitcher","catcher")
WIDTH=960
HEIGHT=540


def signature():
    return guard(TAG,[HERE/k for k in ("BATTERY.md","battery_run.py","battery.mjs")]+
                 [MODEL,ENGINE/"roles.bin",*ENGINE.glob("*.mjs")])


def verified():
    src=load(OUT/"battery-inputs.json")["battery/phc.zip"]
    if ARCHIVE.stat().st_size!=src["size"] or file_hash(ARCHIVE)!=src["digest"]:
        raise ValueError("PHC file mismatch")
    return src["digest"]


def read_image(z,key):
    buf=z.read(key)
    img=cv.imdecode(np.frombuffer(buf,np.uint8),cv.IMREAD_COLOR|cv.IMREAD_IGNORE_ORIENTATION)
    if img is None or len(img.shape)!=3 or img.shape[2]!=3:
        raise ValueError("image unreadable")
    digest=hashlib.sha256(buf).hexdigest()
    pixels=hashlib.sha256(np.ascontiguousarray(img)).hexdigest()
    rgba=cv.cvtColor(cv.resize(img,(WIDTH,HEIGHT),interpolation=cv.INTER_LINEAR),cv.COLOR_BGR2RGBA)
    return rgba,dict(w=img.shape[1],h=img.shape[0],sha256=digest,digital=pixels)


def images(z):
    groups={k:[]for k in SPLITS}
    for key in z.namelist():
        if not key.lower().endswith((".jpg",".jpeg",".png")):
            continue
        m=re.fullmatch(r"phc/phc/(train|val|test)/images/([^/]+\.jpg)",key)
        if not m:
            raise ValueError("unknown image name "+key)
        groups[m[1]].append(key)
    for split,keys in groups.items():
        assert keys and len(keys)==len(set(keys))
        groups[split]=sorted(keys)
    return groups


@contextmanager
def detector(repeat=False):
    with subprocess.Popen(["node",HERE/"battery.mjs",ENGINE,MODEL,*(["--repeat"] if repeat else [])],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE)as p:
        def infer(rgba):
            if rgba.shape!=(HEIGHT,WIDTH,4) or rgba.dtype!=np.uint8:
                raise ValueError("wrong image shape")
            p.stdin.write(rgba.tobytes())
            p.stdin.flush()
            result=p.stdout.readline()
            if not result:
                raise ValueError("reader stopped")
            return json.loads(result)
        try:
            yield infer
        finally:
            p.stdin.close()
            if p.wait(timeout=60):
                raise ValueError("application error")


def verify(doc,key,split,sha,version):
    if (doc["key"],doc["split"],doc["sha"],doc["signature"])!=(key,split,sha,version):
        raise ValueError("wrong source or revision")
    p=doc["result"]
    for dets in [p["whole"]]+[p[s]["people"]for s in ARMS]:
        for x,y,w,h,role,official in dets:
            if not np.isfinite([x,y,w,h]).all()or min(w,h)<=0:
                raise ValueError("unexpected player box")


def path(key):
    return CACHE/TAG/key.split("/")[-3]/(key.split("/")[-1]+".json")


def main():
    cv.setNumThreads(1)
    sig=signature()
    sha=verified()
    t=time.monotonic()
    with ZipFile(ARCHIVE)as z,detector()as scan,detector(True)as independent:
        for split,keys in images(z).items():
            print("starting",split,len(keys),flush=True)
            for j,key in enumerate(keys):
                file=path(key)
                if file.exists():
                    verify(load(file),key,split,sha,sig)
                    continue
                data,attributes=read_image(z,key)
                d=scan(data)
                repeated=j in (0,len(keys)//2,len(keys)-1)
                if repeated and independent(data)!=d:
                    raise ValueError("reader results differ")
                doc=dict(signature=sig,sha=sha,split=split,key=key,attributes=attributes,result=d,repeated=repeated)
                verify(doc,key,split,sha,sig)
                save(file,doc)
                if j in (0,len(keys)-1)or (j+1)%100==0:
                    print(split,j+1,d["learned"]["view"],round(time.monotonic()-t,2),flush=True)
    assert sig==signature()


if __name__=="__main__":
    main()

