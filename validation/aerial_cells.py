"""A fixed grid probe of the existing general and specialist detectors. No model changes."""
from __future__ import annotations
import argparse
import time
import cv2 as cv
import numpy as np

from common import CACHE,HERE,guard,load,save
from aerial_frames import SECONDS,SPLITS,indices,pairs,source_list
import aerial_run as run
from football.net import Vision

TAG="aerial-grid"
GRID={"top_view":(4,3),"wide_view":(7,1)}
MODES=("whole","cells")


def partitions(total,count):
    """Overlapping cuts, but an exact partition for detection centers."""
    assert total>=count>=1
    cut=[round(total*i/count)for i in range(count+1)]
    pad=round(.10*total/count)
    return [(max(0,x-pad),min(total,y+pad),x,y)for x,y in zip(cut,cut[1:])]


def windows(camera,w,h,cells):
    nx,ny=GRID[camera]if cells else (1,1)
    for left,right,x1,x2 in partitions(w,nx):
        for top,bottom,y1,y2 in partitions(h,ny):
            yield (left,top,right,bottom),(x1,y1,x2,y2)


def suppress(players):
    if not players:
        return []
    keep=cv.dnn.NMSBoxes([p[:4]for p in players],[p[4]for p in players],0.,.5)
    return [players[i]for i in keep]


def frame(camera,nets,img,cells):
    h,w=img.shape[:2]
    people=[]
    balls=[]
    for (x,y,r,b),(low,top,high,end) in windows(camera,w,h,cells):
        tile=img[y:b,x:r]
        here,combined=nets.people(tile)
        extra=nets.ball_candidates(tile)
        for p in here:
            if p.kind not in ("player","keeper"):
                continue
            x0,y0,x1,y1=map(float,p.box)
            u,v=x+(x0+x1)/2,y+(y0+y1)/2
            if low<=u<high and top<=v<end:
                people.append([x+x0,y+y0,x1-x0,y1-y0,float(p.conf)])
        for a,c,q,src in combined+extra:
            u,v=float(x+a),float(y+c)
            if low<=u<high and top<=v<end:
                balls.append([u,v,float(q),str(src)])
    balls.sort(key=lambda row:-row[2])
    return dict(people=suppress(people),balls=balls)


def destination(row):
    return CACHE/TAG/(row["seq"]+".json")


def signature():
    return dict(application=run.revision(),probe=guard(TAG,[HERE/k for k in (
        "aerial_cells.py","aerial_frames.py","aerial_run.py","score_video.py","AERIAL_CELLS.md")]))


def check(doc,row,rev):
    assert doc["revision"]==rev and doc["digest"]==row["digest"]
    series=doc["frames"]
    assert len(series)==SECONDS
    assert [r["i"]for r in series]==indices(row)[1].tolist()
    for r in series:
        for mode in MODES:
            for x,y,w,h,q in r[mode]["people"]:
                assert 0<=x<x+w<=row["width"] and 0<=y<y+h<=row["height"] and 0<=q<=1
            a=r[mode]["balls"]
            assert all(s[2]>=t[2]for s,t in zip(a,a[1:]))
            assert all(0<=x<row["width"] and 0<=y<row["height"] and 0<=q<=1 for x,y,q,_ in a)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--split",nargs="+",choices=("learn","tune",*SPLITS),default=SPLITS)
    parser.add_argument("--only",nargs="+")
    args=parser.parse_args()
    cv.setNumThreads(1)
    rev=signature()
    files=source_list(args.split)
    if args.only:
        files=[q for q in files if q["seq"]in args.only]
        if len(files)!=len(args.only):
            raise ValueError("invalid subset")
    model=None
    start=time.monotonic()
    for pos,meta in enumerate(files,1):
        p=destination(meta)
        if p.exists():
            check(load(p),meta,rev)
            continue
        if model is None:
            model=Vision("standard",cpu=True)
        rows=[]
        for k,i,_,img in pairs(meta):
            rows.append(dict(i=i,whole=frame(meta["camera"],model,img,False),cells=frame(meta["camera"],model,img,True)))
            if k%5==0:
                print(pos,len(files),meta["seq"],k,round(time.monotonic()-start,1),flush=True)
        data=dict(revision=rev,digest=meta["digest"],frames=rows)
        check(data,meta,rev)
        save(p,data)
        print("finished",meta["seq"],len(rows),round(time.monotonic()-start,1),flush=True)
    assert rev==signature()


if __name__=="__main__":
    main()

