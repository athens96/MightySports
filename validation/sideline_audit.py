"""Independent lower-bound recomputation with integer sums and retrieval checks."""
from __future__ import annotations

from pathlib import Path
import time

import cv2 as cv
import numpy as np

from common import OUT, HERE, guard, save, load
import sideline_images as data
import sideline_match as match
from sideline_match import src, require

TAG = "sideline-audit"
REPORT = OUT/TAG/"report.json"
LIMIT = (8*14400)**2


def bins(frames):
    out = []
    for f in frames:
        base = cv.integral(f,sdepth=cv.CV_32S)[::10,::10]
        cells = np.diff(np.diff(base,axis=0),axis=1)
        out.append(cells.ravel())
    x = np.array(out,dtype=np.float64)
    require(x.shape==(len(frames),144),"integral grid")
    return x,x.sum(axis=1),np.sum(x*x,axis=1)


def minima(base,images):
    x,m,s = base
    y,t,u = bins(images)
    best = None
    votes = 0
    for start in range(0,len(y),96):
        row = slice(start,start+96)
        gap = np.square(t[row,None]-m)
        distance = y[row] @ x.T
        distance *= -2
        distance += u[row,None]
        distance += s
        distance *= 144
        distance -= gap
        distance *= 4
        np.maximum(distance,gap,out=distance)
        votes += int((distance<=LIMIT).sum())
        at = int(np.argmin(distance))
        i,j = divmod(at,len(x))
        val = int(distance[i,j])
        item = val,start+i,j
        if best is None or item<best:
            best = item
    require(best is not None,"input required")
    return *best,votes



def confirm(x,y,value):
    # Direct, with no integral image or pair matrix. 144 equal-size squares.
    diff = x.astype(np.int64)-y
    g = diff.reshape(9,10,16,10).sum(axis=(1,3))
    raw = int((g*g).sum())*144-int(g.sum())**2
    fine = int(np.sum(diff**2))*14400-int(diff.sum())**2
    require(raw<=fine and value==max(4*raw,int(g.sum())**2),"block residual bound")
    return dict(ratio=round((value/LIMIT)**.5,8),avg=round(abs(int(g.sum()))/14400,6),
                coarse=round(raw**.5/14400,6),full=round(fine**.5/14400,6))


def challenge(sources,registry,indices,queries):
    expected = {j:i for j,i in enumerate(indices) if data.difference(sources[i],queries[j])["hit"]}
    recovered = set()
    for a,b in match.possible(registry,match.summary(queries)):
        for i,j in zip(a,b):
            if expected.get(int(j))==int(i):
                recovered.add(int(j))
    require(set(expected)==recovered,"screening missed a planted positive")
    return dict(tested=len(queries),positive=len(expected),found=len(recovered))


def plant(photos):
    left = match.summary(photos)
    out = []
    offset = 0
    for name in match.ORDER:
        docs,_ = data.sheet(name)
        with data.index.cam.archive(name) as z:
            keys = list(range(0,len(docs),25))
            queries = np.stack([data.sample(data.index.cam.input_image(z,name,docs[i])) for i in keys])
        stats = challenge(photos,left,[i+offset for i in keys],queries)
        out.append(dict(group="jpeg",key=name,**stats))
        offset += len(docs)
    return out


def token():
    return guard(TAG,[Path(__file__),HERE/"SIDELINE_AUDIT.md",HERE/"sideline_match.py",
                      HERE/"sideline_images.py",match.REPORT])


def validate(d,ref):
    approx = {}
    for r in ref["rows"]:
        approx[r["clip"]] = approx.get(r["clip"],0)+r["coarse"]
    methods = {(q["method"],q["label"]):q for q in ref["controls"] if q["method"]in ("jpeg","next")}
    for c in d["probes"]:
        q = methods.pop((c["group"],c["key"]),None)
        require(q and c["tested"]==q["n"] and c["positive"]==c["found"]==q["hit"],"retrieval coverage")
    for r in d["minima"]:
        require(approx.pop(r["clip"],None)==r["votes"] and r["pairs"]==src.N*22816 and
                r["full"]>=r["coarse"]>=0 and r["ratio"]>=0 and
                abs(max(r["avg"]/8,r["coarse"]/4)-r["ratio"]) < .000001,"unequal screening result")
    require(not approx and not methods and len(d["minima"])==164,"incomplete audit")
    return d


def collect():
    doc = load(REPORT)
    require(doc["token"]==token(),"same implementation")
    return validate(doc["data"],match.collect())


def csv_files(d):
    return {"reuse-bounds.csv":d["minima"],"reuse-retrieval.csv":d["probes"]}


def main():
    cv.setNumThreads(1)
    start = time.monotonic()
    stamp = token()
    locked = data.code()
    ref = match.collect()
    photos,names,buckets,_ = match.prepare(locked)
    records = plant(photos)
    print("planted",records,flush=True)
    coarse = bins(photos)
    rows = []
    for part in match.ORDER:
        with src.open_split(part,verify=False) as (_,keys,_digest):
            for clip in keys:
                movie,_ = match.verifiable(clip,locked,part)
                value,j,i,votes = minima(coarse,movie)
                info = confirm(photos[i],movie[j],value)
                rows.append(dict(clip=clip,part=part,frame=j,photo=names[i],bucket=buckets[i],votes=votes,
                                 pairs=len(photos)*len(movie),**info))
                idx = np.arange(0,len(movie),25)
                checks = challenge(movie,match.summary(movie),idx,movie[idx+1])
                records.append(dict(group="next",key=clip,**checks))
                if len(rows)%10==0:
                    print(len(rows),round(time.monotonic()-start,2),min(q["ratio"] for q in rows),flush=True)
    report = validate(dict(minima=rows,probes=records),ref)
    require(stamp==token(),"same audit")
    save(REPORT,dict(token=stamp,data=report))
    print("overall",min(rows,key=lambda r:r["ratio"]),{k:len(v)for k,v in csv_files(collect()).items()})


if __name__=="__main__":
    main()

