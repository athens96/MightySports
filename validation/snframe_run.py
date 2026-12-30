"""One cold start per image. Observe existing model calls and compare the prior run exactly."""
from __future__ import annotations

import argparse
import time

import cv2 as cv
import numpy as np

from common import CACHE,HERE,OUT,guard,file_hash,load,save
import camera_apps as first
from camera_apps import field,Pipeline,Vision,settings,source,require

TAG="spatial-observations"
PARTS=("test","valid","train")
CHECK=OUT/TAG/"checks.json"


class Watch(Vision):
    def start(self):
        self.boxes=None
        self.common=None
        self.added=[]

    def people(self,image):
        p,b=super().people(image)
        require(self.boxes is None and image.shape==(540,960,3),"one joint model call at native resolution")
        self.boxes=[[q.kind,float(q.conf),*q.box.astype(float).tolist()]for q in p]
        self.common=[[float(x),float(y),float(score),tag]for x,y,score,tag in b]
        return p,b

    def ball_candidates(self,image):
        choices=super().ball_candidates(image)
        require(image.shape==(540,960,3),"no zoom in standard mode")
        self.added.append([[float(x),float(y),float(score),tag]for x,y,score,tag in choices])
        return choices


class View(Pipeline):
    def observe(self,t,img):
        self.observed=super().observe(t,img)
        return self.observed


def version():
    own=guard(TAG,[HERE/f for f in ("SPATIAL_RUN.md","snframe_run.py","camera_apps.py",
                                     "camera_inventory.py","field.py","gs_source.py","common.py")])
    return dict(code=own,previous=first.stamps(first.version()))


def path(part,start):
    return CACHE/TAG/part/f"{start//first.GROUP:04d}.json"


def run_one(net,cfg,image):
    net.start()
    cv.setRNGSeed(field.SEED)
    app=View(cfg,net)
    earlier=dict(sequence="sn",**field.frame(app,image,0.))
    return dict(report=earlier,frame=app.observed,people=net.boxes,joint=net.common,special=net.added)


def verify(r):
    frame=r["frame"]
    report=r["report"]
    require((frame["t"],frame["state"],frame["scene"],len(frame["p"]),sum(len(p)==9 for p in frame["p"]))==
        (0.,report["state"],report["scene"],report["players"],report["onBoard"])and
        frame["map"]==(report["matrix"]is not None),"frame and report counts")
    require(len(frame["b"])in (0,4,6)and all(len(a)in (7,9)and a[2]in ("keeper","player","ref") for a in frame["p"]),
        "standard emitted types")
    need=frame["state"]=="play"
    require((r["joint"]is None)==(r["people"]is None)and len(r["special"])<=1 and
         (not need or r["joint"]is not None)and (not r["special"]or need),"proposal path")
    require(all(len(a)==6 and a[0]in ("keeper","player","ref")and 0<=a[1]<=1 for a in (r["people"]or [])),
         "person categories")
    require(all(k=="joint"and 0<=s<=1 for x,y,s,k in (r["joint"]or []))and
            all(k in ("expert","detail")and 0<=s<=1 for each in r["special"]for x,y,s,k in each),
            "candidate source")
    return r


def groups(part,sig):
    docs=source.read(part,sig["previous"]["source"])
    for start in first.index(len(docs)):
        subset=docs[start:start+first.GROUP]
        keys=dict(signature=sig,part=part,offset=start,images=[r["hash"]for r in subset])
        yield path(part,start),subset,keys


def read_chunk(dest,subset,keys):
    value=load(dest)
    require(value["keys"]==keys and len(value["rows"])==len(subset),"same photos")
    return [verify(x)for x in value["rows"]]


def comparison(part,sig):
    pairs={}
    m=n=0
    for dest,subset,keys in groups(part,sig):
        start=keys["offset"]
        src=first.path(part,start)if part!="test"else CACHE/field.TAG/"sn"/dest.name
        prior=load(src)
        new=read_chunk(dest,subset,keys)
        if part=="test":first.score_field.checked(prior,sig["previous"]["app"],first.read_archive())
        else:first.checked(prior,first.pack(sig["previous"],part,subset))
        require(prior["hashes"]==keys["images"]and prior["names"]==first.names(part,subset),"exact old batch")
        for row,old in zip(new,prior["predicted"],strict=True):
            require(row["report"]==old,"identical field and player totals on second inference")
            m+=int(old["matrix"]is not None)
            n+=1
        pairs[dest.name]=[file_hash(dest),file_hash(src)]
    require(n==source.GROUPS[part][0],"all earlier photos")
    return dict(exact=n,mapped=m,checks=pairs)


def read(part,sig):
    check=load(CHECK)
    require(check["signature"]==sig and part in check["parts"],"prior comparison required")
    info=check["parts"][part]["checks"]
    out=[]
    for dest,subset,keys in groups(part,sig):
        require(file_hash(dest)==info[dest.name][0],"unchanged prediction block")
        out.extend(read_chunk(dest,subset,keys))
    require(len(out)==source.GROUPS[part][0],"complete app predictions")
    return out


def compare():
    sig=version()
    items={}
    for part in PARTS:
        items[part]=comparison(part,sig)
        print("parity",part,items[part]["exact"],items[part]["mapped"],flush=True)
    require(sig==version(),"prediction code fingerprint")
    save(CHECK,dict(signature=sig,parts=items))


def run(parts,limit):
    cv.setNumThreads(1)
    sig=version()
    cfg=settings(dict(mode="standard",ocr=False),1.)
    net=Watch("standard",cpu=True)
    begin=time.monotonic()
    count=0
    for part in parts:
        with source.archive(part,True)as z:
            for dest,subset,keys in groups(part,sig):
                if not dest.exists():
                    rows=[verify(run_one(net,cfg,source.input_image(z,part,r)))for r in subset]
                    save(dest,dict(keys=keys,rows=rows))
                    count+=1
                    print(part,keys["offset"]+len(rows),source.GROUPS[part][0],round(time.monotonic()-begin,2),flush=True)
                read_chunk(dest,subset,keys)
                if limit and count>=limit:return
    require(sig==version(),"same programs after run")
    print("done",*parts,flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--compare",action="store_true")
    cli.add_argument("--part",choices=PARTS,action="append")
    cli.add_argument("--limit",type=int)
    opt=cli.parse_args()
    if opt.compare:compare()
    else:run(opt.part or PARTS,opt.limit)

