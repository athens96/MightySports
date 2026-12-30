"""First-frame basketball size diagnostic. No provider boxes are read during inference."""
from __future__ import annotations
import argparse
import copy
import re
import tarfile
import time
from zipfile import ZipFile

import cv2 as cv
import numpy as np

import deep
from common import RAW,HERE,SOCCER,STUDIO,OUT,CACHE,load,save,file_hash,guard
from courts.detector import Box,Networks,decode_basketball,nms,prepare_image
from courts.geometry import Settings
from courts.session import Session

D=RAW/"h3/data"
DATA=D/"images.tar.gz"
CLOSE="basket-close"
REMOTE="basket-far"
MODES=("fast","auto","detail")


def originals():
    names=set()
    with tarfile.open(DATA,mode="r:gz")as archive:
        for m in archive:
            if m.isdir():
                continue
            if (not m.isfile()or not re.fullmatch(r"[1-5]/[0-9]+\.png",m.name)
                    or m.name in names or not 0<m.size<=6_000_000):
                raise ValueError("unexpected basketball image")
            names.add(m.name)
            with archive.extractfile(m)as stream:
                data=stream.read()
            image=cv.imdecode(np.frombuffer(data,dtype="u1"),cv.IMREAD_COLOR)
            h,w=image.shape[:2]
            assert w/h<=1.32 and max(h,w)<=2048 and min(h,w)>600
            yield m.name,image
    assert len(names)==70


def raw_balls(values,scale,offset,size,cap):
    """Recompute only the ball branch from the frozen model tensors."""
    w,h=size
    out=[]
    for row in values[values[:,4]>.03]:
        if not np.isfinite(row).all():
            continue
        x,y,bx,by=map(float,row[:4])
        x,y=(x-offset[0])/scale,(y-offset[1])/scale
        bx,by=bx/scale,by/scale
        if not (0<=x<w and 0<=y<h and 1<bx<w and 1<by<h):
            continue
        label=int(row[5:].argmax())
        score=float(row[4]*row[5+label])
        if label not in (0,1)or not .035<=score<=1:
            continue
        if max(bx,by)>max(w,h)*cap or max(bx,by)>2*min(bx,by):
            continue
        bounds=(max(0,x-bx/2),max(0,y-by/2),min(w-1,x+bx/2),min(h-1,y+by/2))
        out.append(Box("ball",bounds,score,"yolox"))
    return out


class Diagnostic:
    def __init__(self,nets):
        self.nets=nets
        self.rows=None
        self.use_alt=False
        self.pose={}
        self.calls=0

    def predict(self,key,image):
        if key!="basketball":
            if key not in self.pose:
                self.pose[key]=self.nets.predict(key,image)
            return copy.deepcopy(self.pose[key])
        h,w=image.shape[:2]
        self.calls+=1
        assert w/h<=3.05
        if self.rows is None:
            data,scale,offset=prepare_image(image,key)
            tensor=self.nets._get(key).run(None,{"images":data})[0][0]
            real=decode_basketball(tensor,scale,offset,(w,h))
            small=raw_balls(tensor,scale,offset,(w,h),.09)
            large=raw_balls(tensor,scale,offset,(w,h),.21)
            assert nms(small,.48)==[b for b in real if b.kind=="ball"]
            other=[b for b in real if b.kind!="ball"]
            self.baseline=real
            self.alt=other+nms(large,.48)
            def export(items):
                return [[b.center[0]/w,b.center[1]/h,b.score]for b in items if b.kind=="ball"]
            self.rows=dict(base=export(real),extended=export(self.alt),
                           small=export(small),large=export(large))
        return copy.deepcopy(self.alt if self.use_alt else self.baseline)


def packet(result):
    return dict(status=result["status"],people=len(result["players"]),ball=result["ball"])


def trial(nets,frame,extra):
    settings=lambda mode:Settings.from_dict(dict(sport="basketball",mode=mode,camera="follow"))
    cfg=settings("auto")
    base=Session(cfg,nets).step(frame,0.)
    test=Diagnostic(nets)
    original=Session(cfg,test).step(frame,0.)
    assert base==original
    test.use_alt=True
    alternate=Session(cfg,test).step(frame,0.)
    assert test.calls in (0,2)
    out=dict(auto=packet(base),expanded=packet(alternate),
             candidates=test.rows or dict(base=[],extended=[],small=[],large=[]))
    if extra:
        for m in ("fast","detail"):
            out[m]=packet(Session(settings(m),nets).step(frame,0.))
    return out


def evaluate(key,limit=None):
    assert key in (CLOSE,REMOTE)
    near=key==CLOSE
    digest=file_hash(DATA if near else deep.FILE)
    target=load(OUT/"h3-inputs.json")["h3/data/images.tar.gz"]["digest"]if near else deep.SHA
    assert digest==target
    files=[*(STUDIO/"courts").glob("*.py"),STUDIO/"models/basketball-yolox-m-640.onnx",
           STUDIO/"courts/small-ball-v1.json",SOCCER/"src/football/pose.py",*(SOCCER/"models").glob("*.onnx")]
    version=guard(key,[HERE/"basket_close.py",HERE/"BASKET_CLOSE.md",HERE/"deep.py",*files])
    cv.setNumThreads(1)
    nets=Networks()
    def images():
        if near:
            yield from originals()
        else:
            # Select one published camera, the only image explicitly labelled for a moment.
            with ZipFile(deep.FILE)as z:
                info=deep.inventory(z)
                for r in load(CACHE/"instant-reference.json"):
                    name=info[r["stamp"]]["stems"][r["camera"]]
                    yield str(r["stamp"]),deep.decode(z,name+"_0.png",cv.IMREAD_COLOR)
    start=time.monotonic()
    for i,(name,img)in enumerate(images(),1):
        if limit and i>limit:
            break
        path=CACHE/key/(name.replace("/","_")+".json")
        if path.exists():
            q=load(path)
            assert (q["name"],q["digest"],q["version"])==(name,digest,version)
            continue
        result=trial(nets,img,near)
        h,w=img.shape[:2]
        save(path,dict(name=name,digest=digest,version=version,w=w,h=h,**result))
        if i==1 or i%20==0 or i in (70,364):
            print(key,i,round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--part",choices=("close","far","all"),default="all")
    parser.add_argument("--limit",type=int)
    args=parser.parse_args()
    if args.part in ("all","close"):
        evaluate(CLOSE,args.limit)
    if args.part in ("all","far"):
        evaluate(REMOTE,args.limit)
