"""Score camera observations against original TeamTrack boxes without hand-aligned frames."""
from __future__ import annotations

import argparse
import collections
import csv
import json
import math
import subprocess

import duckdb
import numpy as np

from common import CACHE,OUT,RAW,file_hash,load,save,rates,ratio
from video import BASE,TAG,clips
from tools.court_audit import load_labels,audit,_valid


def reference(seq,n,db):
    name=RAW/"teamcsv"/(seq+".csv")
    count=10 if seq.startswith("Q")else 22
    with name.open(encoding="utf-8-sig",newline="")as file:
        it=csv.reader(file)
        teams=next(it)[1::4]
        numbers=next(it)[1::4]
    if teams!=["0"]*(count//2)+["1"]*(count//2)+["BALL"] or len(set(zip(teams,numbers)))!=count+1:
        raise ValueError((seq,"team or class order"))
    truth=load_labels(name)
    if set(truth)!=set(range(n)):
        raise ValueError((seq,n,len(truth),min(truth),max(truth)))
    a=np.stack([truth[i]for i in range(n)])
    packed=db.sql("select frame, track_id,x,y,w,h from boxes where sequence=? order by frame,track_id",params=[seq]).fetchall()
    p=np.asarray(packed,dtype="f8")
    selected=a[p[:,0].astype(int),p[:,1].astype(int)]
    dx=np.abs(selected-p[:,2:])
    if np.any(~np.isfinite(dx)) or dx.max()>1.000001:
        raise ValueError((seq,"mirror mismatch",np.nanmax(dx),np.isnan(dx).sum()))
    return truth,dict(reconciled=len(p),missingInMirror=int(np.isfinite(a[:,:,0]).sum())-len(p),
                      maxDiff=round(float(dx.max()),6),hash=file_hash(name))


def pts(seq,n,source=None):
    path=source if source is not None else BASE/"videos"/(seq+".mp4")
    packet=json.loads(subprocess.check_output([
        "ffprobe","-loglevel","error","-protocol_whitelist","file,pipe","-select_streams","v:0",
        "-show_entries","packet=pts_time","-of","json",str(path)],timeout=30))
    stamps=sorted(round(float(q["pts_time"])*1_000_000) for q in packet["packets"])
    if len(stamps)!=n or stamps[0]!=0 or len(set(stamps))!=n:
        raise ValueError("incomplete or ambiguous input timestamps")
    return np.asarray(stamps,dtype="i8")


def prepare(doc,source=None):
    sport=doc["sport"]
    frames=doc["result"]["frames"]
    times=pts(doc["seq"],doc["n"],source)
    output=[]
    idx=[]
    if sport=="basketball":
        for f in frames:
            at=round(f["t"]*doc["fps"])
            if abs(times[at]/1e6-f["t"])>.0002:
                raise ValueError("OpenCV PTS mismatch")
            idx.append(at)
            output.append(f)
    else:
        info=doc["result"]["info"]
        w,h=info["sampleWidth"],info["sampleHeight"]
        fps=doc["result"]["fps"]
        for k,f in enumerate(frames):
            if abs(k/fps-f["t"])>.0001:
                raise ValueError("non-uniform sample times")
            # media.decode uses microsecond time base and fps:round=up. The frame
            # written for output k is the last source PTS at or before k/fps.
            at=int(np.searchsorted(times*fps,k*1_000_000,side="right")-1)
            if not 0<=at<len(times) or k/fps-times[at]/1e6>1.1/doc["fps"]:
                raise ValueError("incomplete source frame")
            idx.append(at)
            players=[]
            for p in f["p"]:
                if p[2]=="ref":
                    continue
                a,b,c,d=p[3:7]
                players.append(dict(id=str(f["scene"])+"-"+str(p[0]),side={"H":"A","A":"B"}.get(p[1],"?"),
                                    u=(a+c)/2/w,v=d/h,w=(c-a)/w,h=(d-b)/h))
            b=f["b"]
            ball=dict(u=b[0]/w,v=b[1]/h,q=b[2],source=b[3])if b else None
            output.append(dict(t=f["t"],scene=f["scene"],players=players,ball=ball,status=f["state"]))
    if not idx or np.any(np.diff(idx)<=0):
        raise ValueError("invalid sampled indices")
    return output,idx


def score(doc,truth,source=None,*,prepared=None):
    w,h,fps=doc["width"],doc["height"],doc["fps"]
    court=doc["sport"]=="basketball"
    seq=doc["seq"]
    samples,idx=prepared if prepared is not None else prepare(doc,source)
    # Re-key references to the scorer's nominal indices while retaining application
    # timestamps for identity-switch intervals. Missing boxes remain missing.
    shifted={round(row["t"]*fps):truth[i] for row,i in zip(samples,idx,strict=True)}
    if len(shifted)!=len(samples):
        raise ValueError("duplicate slots")
    report=audit(samples,shifted,w,h,fps,10 if court else 22)
    if report["samples"]!=len(samples):
        raise ValueError("scoring lost samples")
    def metrics(q):
        return rates(q["hit"],q["detected"],q["truth"])
    player=metrics(report["player"])
    ids=rates(report["identity"]["matched"],player["pred"],player["ref"])
    ball=metrics(report["ball"])
    frames=[]
    for f,i in zip(samples,idx,strict=True):
        rect=truth[i][-1]
        known=bool(_valid(rect))
        obj=f["ball"]
        hit,dist=None,None
        if known and obj:
            x,y,width,height=rect
            u,v=obj["u"]*w,obj["v"]*h
            hit=bool(x<=u<=x+width and y<=v<=y+height)
            dist=round(math.hypot(u-x-width/2,v-y-height/2),3)
        frames.append(dict(i=int(i),t=f["t"],state=f["status"],n=len(f["players"]),call=bool(obj),known=known,
                           hit=bool(hit),px=round(float(max(rect[2:])),2) if known else None,error=dist,
                           method=obj["source"] if obj else None))
    if sum(f["hit"]for f in frames)!=ball["tp"]:
        raise ValueError("ball count discrepancy")
    unlabelled=sum(q["call"]and not q["known"]for q in frames)
    known_ball=rates(ball["tp"],ball["pred"]-unlabelled,ball["ref"])
    measured=[f for f in frames if f["known"] and f["call"]and f["method"]not in ("flow","air")]
    detections=rates(sum(f["hit"]for f in measured),len(measured),ball["ref"])
    return dict(key=seq,sport=doc["sport"],mode=doc["mode"],width=w,height=h,fps=fps,n=doc["n"],
                view=seq.split("_")[1]if court else seq[0],samples=len(samples),status=report["status"],
                ball=known_ball,unlabelled=unlabelled,ballIncludingUnlabelled=ball,measured=detections,player=player,
                id=ids,identity=report["identity"],team=report["team"],gaps=report["review"],tests=frames)


def run(sport,mode,partial):
    if mode is None:
        mode="auto" if sport=="basketball"else "standard"
    group=f"{TAG}-{sport}-{mode}"
    db=duckdb.connect(config={"threads":1})
    db.from_parquet(str(BASE/"annotations/boxes.parquet")).create_view("boxes")
    try:
        for seq,rel,n,fps,width,height,digest in clips(sport):
            cache=CACHE/group/(seq+".json")
            if partial and (not cache.is_file()or not (RAW/"teamcsv"/(seq+".csv")).exists()):
                continue
            doc=load(cache)
            if (doc["digest"],doc["seq"],doc["n"])!=(digest,seq,n):
                raise ValueError("input mismatch")
            truth,check=reference(seq,n,db)
            result=score(doc,truth)
            if not partial:
                save(OUT/group/(seq+".json"),dict(result,mirror=check))
            print(seq,result["samples"],"R",result["player"]["recall"],"IDF1",result["id"]["f1"],
                  "ball",result["ball"]["tp"],result["ball"]["pred"],result["ball"]["ref"],flush=True)
    finally:
        db.close()


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("sport",choices=("basketball","soccer"))
    p.add_argument("--mode")
    p.add_argument("--partial",action="store_true")
    args=p.parse_args()
    run(args.sport,args.mode,args.partial)

