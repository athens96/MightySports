"""Build local SportVU rim approaches. Never opens the score sheet, player labels or app events."""
from __future__ import annotations

import argparse
import time
from collections import defaultdict

import numpy as np
from scipy.signal import find_peaks

from common import HERE, OUT, CACHE, file_hash, guard, load, save
import assist_play as play
import assist_tracks as tracks
from assist_tracks import require

TAG="arc-input"
SPLITS=("learn","tune","check")
OFFSETS=np.array([-1600,-1280,-1040,-880,-720,-560,-400,-280,-160,-80,0,80,160,280,440,640,880,1120,1280])
XY_NAMES=("r","depth","lateral","nearest","second","nearestRim","underRim","playersMean","motionClock","valid")
Z_NAMES=("height","error")
PAD=-1000.
MAX_RADIUS=4.0
MIN_SEPARATION=600
RECENT=1600


def groups():
    keys=list(tracks.games())
    require(len(keys)==631 and keys[99]=="0021500105" and keys[199]=="0021500205","id split")
    return {k:("learn"if i<100 else"tune"if i<200 else"check")for i,k in enumerate(keys)}


def version():
    return guard(TAG,[HERE/s for s in ("arc_data.py","ARC_PROTOCOL.md","assist_play.py","assist_tracks.py")])


def path(key):
    tracks.target(key)
    return CACHE/TAG/(key+".npz")


def record(key):
    tracks.report(key)
    return OUT/TAG/(key+".json")


def approach(t,scene):
    x,y,z=t["ball"].T
    r=np.hypot(np.minimum(x,94-x)-5.25,y-25)
    d=np.nan_to_num(np.hypot(r,z-10),nan=1000)
    d[~t["available"]]=1000
    # Include local minima at all scene boundaries, then suppress near-duplicates by real time.
    boundary=np.r_[True,np.diff(scene)!=0]
    minima=find_peaks(-np.r_[1001.,d,1001.],height=-MAX_RADIUS)[0]-1
    edge=np.flatnonzero((boundary|np.r_[boundary[1:],True])&(d<=MAX_RADIUS))
    positions=np.union1d(minima,edge)
    stamp=t["stamp"]
    bins=defaultdict(list)
    keep=[]
    for j in positions[np.argsort(d[positions],kind="stable")]:
        tick=int(stamp[j])
        group=int(scene[j])
        k=tick//MIN_SEPARATION
        if any(abs(v-tick)<MIN_SEPARATION for i in (k-1,k,k+1)for v in bins[(group,i)]):
            continue
        bins[(group,k)].append(tick)
        keep.append(int(j))
    return np.array(sorted(keep),dtype=int),d


def sample_at(stamp,scene,idx):
    target=stamp[idx,None]+OFFSETS[None,:]
    b=np.minimum(stamp.searchsorted(target),len(stamp)-1)
    a=np.maximum(b-1,0)
    take=np.where(abs(stamp[a]-target)<=abs(stamp[b]-target),a,b)
    valid=(scene[take]==scene[idx,None])&(abs(stamp[take]-target)<=35)
    return take,valid


def features(t,scene,idx,d):
    k,in_scene=sample_at(t["stamp"],scene,idx)
    x,y,z=t["ball"][k].transpose(2,0,1)
    left=t["ball"][idx,0,None]<47
    px,py=t["player"][k].transpose(3,0,1,2)
    depth=np.where(left,x-5.25,88.75-x)
    lateral=np.where(left,y-25,25-y)
    r=np.hypot(depth,lateral)
    pr=np.hypot(px-np.where(left,5.25,88.75)[:,:,None],py-25)
    gap=np.hypot(px-x[:,:,None],py-y[:,:,None])
    near=np.sort(gap,axis=2)
    usable=in_scene&np.isfinite(x)
    count=np.isfinite(pr).sum(axis=2)
    center=np.nansum(pr,axis=2)/np.maximum(1,count)
    center[count==0]=np.nan
    dry=np.where(t["clock"][k]==t["clock"][idx,None],0.,1.)
    xy=np.stack([r,depth,lateral,near[:,:,0],near[:,:,1],np.sort(pr,axis=2)[:,:,0],
                 (pr<=6).sum(axis=2),center,dry,usable.astype(float)],axis=2)
    zz=np.stack([z,d[k]],axis=2)
    xy[~usable,:-1]=np.nan
    zz[~usable]=np.nan
    mat=lambda a:np.nan_to_num(a.reshape((len(idx),a.shape[1]*a.shape[2])),nan=PAD).astype("<f4")
    return mat(xy),mat(zz)


def handlers(t,scene,idx):
    # Backtrack from rim to the latest ascent through about 8.5 ft,
    # then score players near the ball shortly before that ascent. No team prior.
    rate=np.arange(-50,1)
    k=np.maximum(0,idx[:,None]+rate)
    dt=t["stamp"][k]-t["stamp"][idx,None]
    ball=t["ball"][k]
    z=ball[:,:,2]
    valid=(scene[k]==scene[idx,None])&(dt>=-RECENT)&np.isfinite(z)&(z>=0)
    low=valid&(z<=8.5)&(dt<=-80)
    # Require a rise above the release plane, not a descent over the rim.
    high=(np.maximum.accumulate(np.where(valid,z,-1)[:,::-1],axis=1)[:,::-1]>=9.2)
    cross=(low&high)
    anchor=np.max(np.where(cross,dt,-9999),axis=1)
    allowed=valid&(dt>=anchor[:,None]-240)&(dt<=anchor[:,None])&(z<=9.0)
    bodies=t["player"][k]
    gap=np.linalg.norm(bodies-ball[:,:,None,:2],axis=3)
    distance=gap+.0027*(anchor[:,None,None]-dt[:,:,None])
    distance=np.where(allowed[:,:,None]&np.isfinite(gap),distance,np.inf)
    target=distance.reshape((len(idx),510)).argmin(axis=1)
    row,col=np.divmod(target,10)
    pos=np.arange(len(idx)),row,col
    good=(anchor>-9999)&(gap[pos]<=5.5)&np.isfinite(distance[pos])
    release=k[np.arange(len(idx)),row]
    who=np.where(good,t["ids"][release,col],0)
    side=np.where(good,t["team"][release,col],0)
    player=t["player"][release,col]
    return good,release,who,side,player,gap[pos],anchor


def extract(t):
    scene=play.scenes(t)
    signs,_=play.attack(t)
    idx,d=approach(t,scene)
    xy,z=features(t,scene,idx,d)
    good,where,who,side,player,gap,anchor=handlers(t,scene,idx)
    stamp=t["stamp"]
    rows=[]
    for n,i in enumerate(idx):
        left=t["ball"][i,0]<47
        sign=int(signs[i])
        expected=((1 if ((sign==-1)==left)else 2)if sign else 0)
        loc=None
        if good[n]:
            x,y=player[n]
            # SportVU's vertical axis in these feeds is inverted relative to the chart.
            loc=[round(float(25-y if left else y-25),4),round(float(x-5.25 if left else 88.75-x),4)]
        rows.append(dict(time=int(stamp[i]-stamp[0]),scene=int(scene[i]),quarter=int(t["period"][i]),
           clock=int(t["clock"][i]),radius=round(float(d[i]),6),hoop=-1 if left else 1,attack=expected,
           handler=int(who[n]),team=int(side[n]),position=loc,
           release=int(stamp[where[n]]-stamp[0])if good[n]else None,
           reach=round(float(gap[n]),4)if good[n]else None,
           rise=int(anchor[n]) if anchor[n]>-9999 else None))
    return rows,xy,z


def validate(rows,xy,z):
    require(xy.shape==(len(rows),len(OFFSETS)*len(XY_NAMES))and z.shape==(len(rows),len(OFFSETS)*len(Z_NAMES))
            and np.isfinite(xy).all()and np.isfinite(z).all(),"features")
    prev=None
    for r in rows:
        require(not prev or (prev["time"]<r["time"]and
                (prev["scene"]!=r["scene"] or r["time"]-prev["time"]>=MIN_SEPARATION)),"duplicate approach")
        require((r["handler"]>0)==(r["team"]>0)==(r["release"]is not None)==(r["position"]is not None)
                and (r["release"]is None or r["release"]<r["time"]),"release")
        prev=r


def read(key,code,check=True):
    m=load(record(key))
    require(m["key"]==key and m["code"]==code and m["digest"]==file_hash(path(key)),"stale arcs")
    if not check:
        return m
    with np.load(path(key),allow_pickle=False) as payload:
        x,z=payload["xy"],payload["z"]
    validate(m["rows"],x,z)
    return m,x,z


def run(split):
    code=version()
    team=tracks.version()
    start=time.monotonic()
    keys=[k for k,v in groups().items()if v==split]
    for i,key in enumerate(keys,1):
        dest=path(key)
        if record(key).exists():
            m=read(key,code,False)
            require(m["group"]==split and m["source"]==tracks.read(key,team,False)["payload"],"arc group")
            continue
        meta,t=tracks.read(key,team)
        rows,xy,z=extract(t)
        validate(rows,xy,z)
        dest.parent.mkdir(parents=True,exist_ok=True)
        tmp=dest.with_suffix(".partial")
        with tmp.open("wb")as f:
            np.savez_compressed(f,xy=xy,z=z)
        tmp.replace(dest)
        save(record(key),dict(key=key,group=split,source=meta["payload"],code=code,rows=rows,digest=file_hash(dest)))
        if i%20==0 or i<=3:
            print(split,i,key,len(rows),round(time.monotonic()-start,2),flush=True)
    print("done",split,len(keys),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("split",choices=SPLITS)
    run(cli.parse_args().split)

