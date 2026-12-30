"""Only official player markings and the source image are used during annotation."""
import argparse
import csv
import io
import tarfile

import cv2 as cv
import numpy as np

from common import ROOT, load, save
from mot import data
from review_mot import paint
from trial_source import FILE, names, length, verify_file

REVIEW=ROOT/"trial-review"
INDEX=REVIEW/"train.json"


def index():
    verify_file()
    group={}
    with tarfile.open(FILE,"r:") as archive:
        for seq in names():
            n=length(archive,seq)
            rows=[]
            for i in range(1,n+1):
                m=archive.getmember(f"train/{seq}/img1/{i:06d}.jpg")
                if not m.isfile() or not 0<m.size<4*1024*1024:
                    raise ValueError("bad image member")
                rows.append([m.offset_data,m.size,[]])
            raw=data(archive,f"train/{seq}/gt/gt.txt",8_000_000)
            for row in csv.reader(io.StringIO(raw.decode())):
                i,p,x,y,w,h,*flags=map(int,row)
                if not 1<=i<=n or flags!=[1,1,1]:
                    raise ValueError("invalid annotation")
                rows[i-1][2].append([p,x,y,w,h])
            group[seq]=rows
    save(INDEX,group)
    print("training",list(map(len,group.values())),sum(map(len,group.values())))


def sheet(k,ticks,cols,width,focus=None,labels=True,slot=0):
    meta=load(INDEX)
    result=[]
    with FILE.open("rb") as stream:
        for t in ticks:
            q=meta[names()[k if k>=0 else t]]
            i=t if k>=0 else min(120,len(q))
            if 1<=i<=len(q):
                result.append(paint(stream,q[i-1],t,width,labels,focus))
    if not result:
        raise ValueError("no visible samples")
    while len(result)%cols:
        result.append(np.zeros_like(result[0]))
    img=np.vstack([np.hstack(result[i:i+cols]) for i in range(0,len(result),cols)])
    cv.imwrite(str(REVIEW/f"view-{slot}.jpg"),img,[cv.IMWRITE_JPEG_QUALITY,94])


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--index",action="store_true")
    cli.add_argument("--clip",type=int,choices=range(-1,15),default=-1)
    cli.add_argument("--ticks",nargs="+",type=int)
    cli.add_argument("--width",type=int,default=448)
    cli.add_argument("--cols",type=int,default=3)
    cli.add_argument("--focus",nargs=4,type=int)
    cli.add_argument("--plain",action="store_true")
    opts=cli.parse_args()
    cv.setNumThreads(1)
    if opts.index:
        index()
    if opts.ticks or opts.clip<0:
        sheet(opts.clip,opts.ticks or range(15),opts.cols,opts.width,opts.focus,not opts.plain)

