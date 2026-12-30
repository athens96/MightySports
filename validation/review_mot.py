"""Local SportsMOT film strips for independent event review. No inference or scores.

These temporary contact sheets stay under LAB, outside of all exports.
Player numbers are official track IDs local to a sequence, not shirts.
"""
from __future__ import annotations

import argparse
import csv
import io
import tarfile

import numpy as np
import cv2 as cv

from common import CACHE, OUT, ROOT, file_hash, load, save
from mot import FILE, data, length, members

REVIEW = ROOT/"inspection"
INDEX = REVIEW/"val.json"


def index():
    if file_hash(FILE)!=load(OUT/"sportsRoot-inputs.json")["sportsRoot/dataset/val.tar"]["digest"]:
        raise ValueError("wrong source")
    with tarfile.open(FILE,"r:") as z:
        groups = {}
        for seq in members()["soccer"]:
            n=length(z,seq)
            if n<1 or n>1800:
                raise ValueError("unexpected length")
            frames=[]
            for i in range(1,n+1):
                f=z.getmember(f"val/{seq}/img1/{i:06d}.jpg")
                if not f.isfile() or not 0<f.size<4*1024*1024:
                    raise ValueError("image required")
                frames.append([f.offset_data,f.size,[]])
            raw=data(z,f"val/{seq}/gt/gt.txt",8_000_000).decode()
            for row in csv.reader(io.StringIO(raw)):
                tick,who,x,y,w,h,*_=map(int,row)
                frames[tick-1][2].append([who,x,y,w,h])
            groups[seq]=frames
        save(INDEX,groups)
    print("lengths",list(map(len,groups.values())))


def paint(f,src,tick,width=512,labels=True,focus=None):
    addr,size,actors=src
    f.seek(addr)
    img=cv.imdecode(np.frombuffer(f.read(size),"u1"),cv.IMREAD_COLOR)
    if img.shape!=(720,1280,3):
        raise ValueError("unexpected source")
    x0,y0,x1,y1=focus or (0,0,1280,720)
    scale=width/(x1-x0)
    out=cv.resize(img[y0:y1,x0:x1],(width,round((y1-y0)*scale)),interpolation=cv.INTER_AREA)
    font=cv.FONT_HERSHEY_SIMPLEX
    if labels:
        for who,x,y,w,h in actors:
            a=round((x+w/2-x0)*scale)
            b=round((y-y0)*scale)
            pos=(a-len(str(who))*4,max(11,b-2))
            cv.putText(out,str(who),pos,font,.39,(0,0,0),3,cv.LINE_AA)
            cv.putText(out,str(who),pos,font,.39,(0,250,255),1,cv.LINE_AA)
    cv.putText(out,str(tick),(3,19),font,.60,(0,0,0),3,cv.LINE_AA)
    cv.putText(out,str(tick),(3,19),font,.60,(255,255,255),1,cv.LINE_AA)
    return out


def sheet(key,ticks,cols=3,width=512,labels=True,focus=None,name="sheet"):
    meta=load(INDEX)
    images=[]
    with FILE.open("rb") as f:
        for i in ticks:
            group=meta[members()["soccer"][key if key>=0 else i]]
            tick=i if key>=0 else min(121,len(group))
            if 0<tick<=len(group):
                images.append(paint(f,group[tick-1],tick if key>=0 else i,width,labels,focus))
    if not images:
        raise ValueError("empty inspection")
    while len(images)%cols:
        images.append(np.zeros_like(images[0]))
    value=np.vstack([np.hstack(images[k:k+cols]) for k in range(0,len(images),cols)])
    cv.imwrite(str(REVIEW/(name+".jpg")),value,[cv.IMWRITE_JPEG_QUALITY,95])


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--index",action="store_true")
    cli.add_argument("--clip",type=int,default=-1)
    cli.add_argument("--ticks",nargs="*",type=int)
    cli.add_argument("--cols",type=int,default=3)
    cli.add_argument("--width",type=int,default=512)
    cli.add_argument("--focus",nargs=4,type=int)
    cli.add_argument("--plain",action="store_true")
    args=cli.parse_args()
    cv.setNumThreads(1)
    if args.index:
        index()
    sheet(args.clip,args.ticks or range(15),args.cols,args.width,not args.plain,args.focus)

