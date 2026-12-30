"""Check alignment against FFmpeg frame checksums and decompose ball misses."""
from __future__ import annotations

import argparse
import collections
import math
import re
import subprocess
import numpy as np

from common import CACHE,OUT,RAW,load,ratio,save
from score_video import prepare,pts
from tools.court_audit import load_labels,_valid
from video import BASE,TAG


def verify_timestamps(doc,idx):
    seq=doc["seq"]
    indexed=pts(seq,doc["n"])
    # The crop is for checksums only. Never interpolate or blend adjacent frames.
    rate=doc["result"]["fps"]
    raw=subprocess.run([
        "ffmpeg","-nostdin","-loglevel","info","-threads","1","-ss","0","-protocol_whitelist","file,pipe",
        "-i",str(BASE/"videos"/(seq+".mp4")),"-an","-sn","-dn","-map","0:V:0",
        "-vf",f"settb=AVTB,setpts=PTS-0/TB,crop=160:160,showinfo,fps={rate}:start_time=0:round=up,showinfo",
        "-frames:v",str(len(idx)),"-f","null","-"
    ],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=180,check=True)
    pre={}
    post={}
    pat=rb"\[Parsed_showinfo_([35]) [^\]]+\] n:\s*(\d+) pts:\s*(\d+).*? checksum:(\w+)"
    for row in raw.stderr.splitlines():
        found=re.search(pat,row)
        if found is None:
            continue
        stage,i,t,check=found.groups()
        i=int(i)
        if stage==b"3":
            if abs(indexed[i]-int(t))>1:
                raise ValueError((seq,i,t,indexed[i]))
            pre[i]=check
        else:
            post[i]=check
    if not all(pre[i]==post[k]for k,i in enumerate(idx)):
        raise ValueError((seq,"frame selection differs"))
    unique=sum(pre[i]!=pre.get(i-1)and pre[i]!=pre.get(i+1)for i in idx)
    return dict(verified=len(idx),distinctAdjacent=unique)


def evidence(doc,samples,idx):
    seq=doc["seq"]
    w,h=doc["width"],doc["height"]
    truth=load_labels(RAW/"teamcsv"/(seq+".csv"))
    rows=[]
    for f,i in zip(samples,idx,strict=True):
        if not _valid(truth[i][-1]):
            continue
        x,y,bw,bh=truth[i][-1]
        players=[p for p in truth[i][:-1]if _valid(p)]
        def inside(u,v):
            return any(x<=u<=x+width and y<=v<=y+height for x,y,width,height in players)
        true_inside=inside(x+bw/2,y+bh/2)
        b=f["ball"]
        pos=b and (b["u"]*w,b["v"]*h)
        hit=bool(pos and x<=pos[0]<=x+bw and y<=pos[1]<=y+bh)
        err=math.dist(pos,(x+bw/2,y+bh/2))if pos else None
        rows.append(dict(idx=int(i),t=f["t"],diameter=round(float(max(bw,bh)),2),truthInside=true_inside,
                         present=bool(b),inside=inside(*pos)if pos else None,method=b["source"]if b else None,
                         error=round(err*1920/w,2)if pos else None,hit=hit))
    called=[r for r in rows if r["present"]]
    wrong=[r for r in called if not r["hit"]]
    return dict(known=len(rows),hits=sum(r["hit"]for r in rows),truthInside=sum(r["truthInside"]for r in rows),
                pred=len(called),inside=sum(r["inside"]for r in called),wrongInside=sum(r["inside"]for r in wrong),
                sources=dict(collections.Counter(r["method"]for r in called)),
                within12=sum(r["error"]<=12 for r in called),within24=sum(r["error"]<=24 for r in called),
                tests=rows)


def run():
    for root in sorted(OUT.glob(f"{TAG}-*")):
        if not root.is_dir():
            continue
        for src in sorted(root.glob("*.json")):
            main=load(src)
            name=OUT/"ball-view"/(root.name+"_"+src.name)
            if name.exists():
                continue
            doc=load(CACHE/root.name/src.name)
            samples,idx=prepare(doc)
            timing=verify_timestamps(doc,idx)if doc["sport"]=="soccer"else {"verified":len(idx)}
            stats=evidence(doc,samples,idx)
            if (stats["known"],stats["pred"],stats["hits"])!=(main["ball"]["ref"],main["ball"]["pred"],main["ball"]["tp"]):
                raise ValueError("view checks disagree with score")
            save(name,dict(group=root.name,key=main["key"],view=main["view"],timing=timing,**stats))
            print(src.stem,stats["known"],stats["pred"],stats["wrongInside"],stats["hits"],timing,flush=True)


if __name__=="__main__":
    run()

