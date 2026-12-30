"""Label-free proposals for a planar pitch and their reliability features."""
from __future__ import annotations

import argparse
from collections import Counter
import time
import cv2 as cv
import numpy as np

from common import CACHE,HERE,OUT,file_hash,guard,save,load
from camera_inventory import require
import camera_predict as image
import pitch_fit as free
import pitch_pose as pose

TAG="mark-candidates"
BANDS=((.3434,.68),(.235,.52),(.17,.4),(.095,.28))
# A grid over the image, not the pitch. Its extent is fixed before calibration.
XY=np.array([(x,y)for y in (80,180,270,360,460)for x in (96,288,480,672,864)],float)
GRID=free.homogeneous(XY)
DIMENSION=58
BOUNDS=1.e4


def version():
    return guard(TAG,[HERE/n for n in ("CAMERA_FIT.md","camera_candidates.py","pitch_fit.py",
                                      "pitch_pose.py","camera_predict.py")])


def path(kind,part):
    return CACHE/TAG/kind/(part+".json")


def signature(kind,part,sig,v):
    return dict(source=sig,part=part,blob=file_hash(image.path(kind,part)),version=v,
                dictionary=file_hash(OUT/"pnl-layout-inputs.json"))


def corners(obs):
    pts=obs.pixels()
    if len(pts)<2:return [0.]*6
    scale=np.ptp(pts,axis=0)
    center=pts.mean(axis=0)
    return [*scale,*center,*np.linalg.svd(pts-center,compute_uv=False)]


def confidence(values):
    if not len(values):return [0.]*5
    return [values.sum(),values.mean(),values.min(),values.max(),values.std()]


def projected(solution):
    h=np.asarray(solution["matrix"])
    v=GRID@h.T
    den=v[:,2,None]
    # An undefined or distant projection should look untrustworthy, not close.
    pts=np.divide(v[:,:2],den,out=np.full((len(GRID),2),-BOUNDS),where=abs(den)>1.e-6)
    return np.clip(pts,-BOUNDS,BOUNDS)


def signals(obs,estimate,z):
    h=np.array(estimate["matrix"])
    g=free.invert(h)
    jac=g[:2,:2]-np.outer(g[:2,2],g[2,:2])
    dx,dy=jac.T
    s,d=np.linalg.norm(dx),np.linalg.norm(dy)
    orth=abs(dx@dy)/max(.000001,s*d)
    shape=estimate["method"]=="pose"
    r=free.residual(g,obs)
    a=np.abs(r)
    p,edges=free.partition(r,len(obs.image))
    pos=((z[:,0]>=-4)&(z[:,0]<=109)&(z[:,1]>=-4)&(z[:,1]<=72))
    return [
        len(obs.image),len(obs.cut),*confidence(obs.confidence),*confidence(obs.weights),
        *corners(obs),estimate["points"],estimate["ends"],estimate["inside"],estimate["total"],
        estimate["inside"]/estimate["total"],estimate["area"],estimate["loss"],estimate["condition"],
        np.median(a),np.mean(a),np.max(a),np.sum(p<=5),np.sum(abs(edges)<=5),np.mean(a<=3),
        int(shape),estimate.get("height",0),estimate.get("focal",0),abs(estimate.get("roll",0)),
        s,d,d/max(s,1.e-5),orth,g[2,0],g[2,1],np.linalg.det(jac),np.arctan2(dx[1],dx[0]),
        z[12,0],z[12,1],pos.sum(),np.max(abs(z)),np.ptp(z[:,0]),np.ptp(z[:,1])]


def vector(values):
    x=np.array(values,float)
    require(x.shape==(DIMENSION,) and np.isfinite(x).all(),"candidate features "+str(x.shape))
    return np.round(np.clip(x,-BOUNDS,BOUNDS),6).tolist()


def condition(name,obs,solution):
    z=projected(solution)
    return name,solution,z,signals(obs,solution,z)


def extend(data):
    expanded=[]
    for band,est,z,x in data:
        diffs=[np.linalg.norm(z-other,axis=1) for key,_,other,_ in data if key!=band]
        extra=[float(band),len(data)]
        if diffs:
            med=np.median(diffs,axis=1)
            extra+= [np.min(med),np.mean(med),np.max(med),np.mean(np.asarray(diffs)<=2),
                     np.mean(np.asarray(diffs)>5),np.mean(np.asarray(diffs)[:,12])]
        else:
            extra+=[-1.]*6
        expanded.append(dict(band=band,fit=est,features=vector(x+extra)))
    return expanded


def candidates(row):
    # OpenCV RANSAC is deterministic here. Seed per image for reproducibility.
    cv.setRNGSeed(137)
    points=free.fit(free.observed(row,*BANDS[0],include_lines=False),False)
    joint=None
    data=[]
    for band,(t,l) in enumerate(BANDS):
        obs=free.observed(row,t,l)
        baseline=free.fit(obs)
        if band==1:joint=baseline
        if baseline is None:continue
        found=pose.select(baseline,pose.limited(obs,baseline))
        data.append(condition(band,obs,found))
    return dict(name=row["name"],jpeg=row["jpeg"],input=row["input"],points=points,joint=joint,
                candidates=extend(data))


def checked(doc,source,frames):
    require(doc["signature"]==source and len(doc["rows"])==len(frames),"candidate provenance")
    for row,ref in zip(doc["rows"],frames,strict=True):
        require(all(row[k]==ref[k]for k in ("name","jpeg","input")),"proposal identity")
        ids=set()
        for c in row["candidates"]:
            require(c["band"]not in ids and 0<=c["band"]<len(BANDS) and len(c["features"])==DIMENSION and
                    c["fit"]["method"]in ("blend","points","pose"),"candidate type")
            ids.add(c["band"])
    return doc["rows"]


def read(kind,part,code,sig):
    return checked(load(path(kind,part)),signature(kind,part,sig,code),image.read(kind,part,sig))


def run(kinds,device,partial):
    cv.setNumThreads(1)
    code=version()
    v=image.version()
    begin=time.monotonic()
    for kind in kinds:
        sig=image.signature(kind,device,v)
        parts=image.pieces(kind)
        count=Counter()
        done=0
        for part in parts:
            if not image.path(kind,part).is_file()and partial:
                continue
            frames=image.read(kind,part,sig)
            source=signature(kind,part,sig,code)
            dest=path(kind,part)
            if dest.exists():
                data=load(dest)
            else:
                data=dict(signature=source,rows=[candidates(r)for r in frames])
                checked(data,source,frames)
                save(dest,data)
            records=checked(data,source,frames)
            count.update(len(f["candidates"])for f in records)
            done+=1
            if done%20==0 or done<=2:
                print(kind,done,len(parts),round(time.monotonic()-begin,2),flush=True)
        print(kind,done,len(parts),count,round(time.monotonic()-begin,2),flush=True)
        require(done==len(parts)or partial,"missing feature maps")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("kinds",nargs="+",choices=image.KINDS)
    cli.add_argument("--device",choices=("mps","cpu"),default="mps")
    cli.add_argument("--partial",action="store_true",help="only completed batches, no model fitting or scoring")
    args=cli.parse_args()
    run(args.kinds,args.device,args.partial)

