"""Independent checks on coincident player positions and track membership."""
from __future__ import annotations

from collections import Counter
from itertools import groupby

import numpy as np

from common import OUT, HERE, guard, file_hash, load, save
import posture_data as pose
import player_scope as scope
from posture_data import require

TAG="pose-alignment"
RESULT=OUT/TAG/"summary.json"
OFFSETS=(-25,-5,-2,-1,0,1,2,5,25)


def join(a,ticks,period,offset=0):
    require(np.asarray(ticks).dtype.kind in "iu","integer frames")
    ref=np.flatnonzero(ticks%2==0)
    idx=ticks[ref]*5//2+offset
    valid=(idx>=0)&(idx<len(a["period"]))
    idx=idx[valid]
    ref=ref[valid]
    same=period[ref]==a["period"][idx]
    return ref[same],idx[same]


def clocks(a,h):
    valid=np.flatnonzero(a["period"]==h)
    t=a["ms"][valid]
    require(len(valid)>0 and np.all(np.diff(valid)==1),"period continuity")
    bad=np.flatnonzero(np.diff(t)!=40)
    notes=[dict(first=int(valid[i]),second=int(valid[i+1]),ms=int(t[i+1]-t[i]))for i in bad]
    return dict(half=h,total=len(t),start=int(valid[0]),end=int(valid[-1]),first=int(t[0]),last=int(t[-1]),
                anomalies=len(notes),reversed=sum(q["ms"]<0 for q in notes),
                repeated=sum(q["ms"]==0 for q in notes),changes=notes)


def gaps(x):
    x=np.asarray(x)
    x=x[np.isfinite(x)]
    return dict(n=len(x),near10=int((x<=.1).sum()),near50=int((x<=.5).sum()),
                near100=int((x<=1).sum()),over200=int((x>2).sum()),over500=int((x>5).sum()),
                **{k:round(float(np.percentile(x,p)),5)if len(x)else None
                   for k,p in (("median",50),("p90",90),("p99",99),("worst",100))})


def span(records,selection):
    return {k:int(v[selection].sum()) for k,v in records.items()}


def counts(m,raw,coord,seen,valid,flag,pose_mask):
    require(m.shape==coord.shape==seen.shape==valid.shape==flag.shape==pose_mask.shape,"mask shape")
    active=m
    tracked=coord & m
    registered=valid & m
    same=np.any(tracked,axis=1)
    flagTrue=flag&m
    result=dict(slots=raw,members=active,tracked=tracked,registered=registered,
             poseExtra=valid&~active,missingTrack=active&~coord,poses=pose_mask,
             posesWhileActive=pose_mask&active,posesOutside=pose_mask&~active,withoutFlag=pose_mask&~flag,
             onlyPose=pose_mask&~coord,emptyFramePose=pose_mask&~same[:,None],both=pose_mask&tracked,
             flags=flagTrue,visible=seen&tracked,alsoVisible=pose_mask&seen&tracked,
             alsoFlagged=pose_mask&seen&tracked&flagTrue,agree=seen&tracked&flagTrue,
             trackOnly=seen&tracked&~flagTrue,flagOnly=~seen&tracked&flagTrue)
    require(not np.any(result["poses"] & ~raw),"pose without associated player")
    return result


def measure(key):
    _,a,joints,inventory=pose.read(key)
    config,meta,ticks,per,live,xy,seen=scope.tracking(key)
    r,f=join(a,ticks,per)
    require(len(f)==np.count_nonzero(ticks%2==0),"unstable wall clock")
    ids=a["ix"][f,1:]
    expected=xy[r,1:]
    # Translate the centred, up-positive representation into the tactical board.
    def locate(index):
        return a["xy"][index,1:]*np.array([1.,-1.])+np.array([52.5,34.])
    pos=locate(f)
    active=live[r,1:]
    valid=np.isfinite(expected).all(axis=-1)
    found=np.isfinite(pos).all(axis=-1)
    logged=a["present"][f,1:]
    flag=a["detection"][f,1:]==1
    body=ids>=0
    flags=counts(active,logged,valid,seen[r,1:],found,flag,body)
    dist=np.linalg.norm(pos-expected,axis=-1)
    masks={k:flags[k]for k in ("tracked","visible","both","alsoVisible","alsoFlagged")}
    err=[dict(name=k,**gaps(dist[v]))for k,v in masks.items()]
    change=[]
    # Enforce a shared set of observations for all offsets before comparing timing.
    common=flags["alsoFlagged"].copy()
    for offset in OFFSETS:
        sample=f+offset
        safe=np.clip(sample,0,len(a["period"])-1)
        frame=(safe==sample)&(a["period"][safe]==per[r])
        common&=frame[:,None]&(a["ix"][safe,1:]>=0)&(a["detection"][safe,1:]==1)
    ii,jj=np.nonzero(common)
    for offset in OFFSETS:
        current=locate(np.clip(f+offset,0,len(a["period"])-1))
        drift=np.linalg.norm(current[ii,jj]-expected[ii,jj],axis=-1)
        change.append(dict(ticks=offset,ms=40*offset,**gaps(drift)))
    ib,jb=np.nonzero(flags["alsoFlagged"])
    hip=joints[ids[ib,jb],pose.SLOT["midHip"],:2]*[1,-1]+[52.5,34]
    err.append(dict(name="pelvis",**gaps(np.linalg.norm(hip-expected[ib,jb],axis=-1))))
    err.append(dict(name="centre",**gaps(np.linalg.norm(hip-pos[ib,jb],axis=-1))))
    rows=[]
    time=per[r]
    for h in (1,2):
        frames=np.flatnonzero(time==h)
        local=f[frames]
        group=(local-local[0])//7500
        for slot in np.unique(group):
            pick=frames[group==slot]
            rows.append(dict(game=key,half=h,slot=int(slot),frames=len(pick),
                  allMissing=int((~valid[pick].any(1)).sum()),
                  **span(flags,pick),**gaps(dist[pick][flags["alsoVisible"][pick]])))
    audit=span(flags,slice(None))
    require(all(sum(d[k]for d in rows)==x for k,x in audit.items()),"rollup")
    return dict(key=key,title=meta["title"],frames=len(f),empty=int((~valid.any(1)).sum()),
                audit=audit,inventory=inventory,
                clocks=[clocks(a,h)for h in (1,2)],rows=rows,errors=err,offsets=change)


def version():
    return dict(code=guard(TAG,[HERE/n for n in ("pose_alignment.py","player_scope.py","POSE_INPUT.md")]),
                input=pose.version(),frames=[file_hash(pose.REPORT/(k+".json")) for k in pose.KEYS])


def read():
    data=load(RESULT)
    require(data["version"]==version(),"different alignment")
    return data["rows"]


if __name__=="__main__":
    rows=[]
    for key in pose.KEYS:
        data=measure(key)
        print(key,data["audit"],[v["median"] for v in data["offsets"]],flush=True)
        rows.append(data)
    save(RESULT,dict(version=version(),rows=rows))

