"""Audit 3-D estimates on APIDIS with frozen clocks and real detections."""
from __future__ import annotations

import argparse
from itertools import groupby
from pathlib import Path

import numpy as np

from common import CACHE, OUT, HERE, file_hash, load, save, guard
from court_depth import CalibratedArray, TICKS, WORLD, CAMERAS
import apidis_raw as src
import apidis_reference as reference
import apidis_run as app

TAG="apidis-depth"
ARMS=("past","closest","bracket")
ALL=(*ARMS,"offset")
EXPOSURE_LIMIT=80_000


def truth():
    path,=(src.AP/"all/ball").glob("*/*3Dballposition.txt")
    src.checked(path)
    data=np.loadtxt(path)
    assert data.shape==(4501,4)
    stamp=np.rint(1000*data[:,0]).astype(np.int64)
    clock=(stamp//100000-1847)*60_000+stamp%100000
    assert np.array_equal(clock,np.arange(4501)*40)
    return data[:-1,1:]*WORLD


def load_stream(cam,manual):
    ref=load(CACHE/reference.TAG/f"{cam}.json")
    # The byte offsets and timestamps were cross-checked by apidis_reference.
    time=[]
    for minute in src.MINUTES:
        path=src.ALT if (cam,minute)==(2,47) else Path(str(src.raw(cam,minute))+".idx")
        src.checked(path)
        _,us=src.parse_idx(path)
        time.extend(us.tolist())
    time=np.asarray(time,np.int64)
    assert np.array_equal(np.rint(time/1000),ref["ticks"]) and np.all(np.diff(time)>0)
    if manual:
        marks=reference.clock(ref["centers"])
        x=[marks.get(t,[np.nan,np.nan])for t in ref["ticks"]]
    else:
        doc=load(CACHE/app.TAG/"raw"/f"{cam}.json")
        assert doc["camera"]==cam and doc["times"]==ref["ticks"]
        assert doc["signature"]==file_hash(OUT/(app.TAG+"-implementation.json"))
        assert all(abs(t-1_000_000*f["t"])<51 for t,f in zip(time,doc["native"],strict=True))
        x=[[b["u"]*1600,b["v"]*1200]if b else [np.nan,np.nan] for b in (row["ball"]for row in doc["native"])]
    return time,np.array(x,float)


def resample(t,xy,target,policy):
    """Select by time before looking at the values, without searching for better detections."""
    assert len(xy)==len(t) and np.all(np.diff(t)>0)
    next_id=np.searchsorted(t,target)
    left_id=np.searchsorted(t,target,side="right")-1
    i=np.clip(left_id,0,len(t)-1)
    j=np.clip(next_id,0,len(t)-1)
    age=target-t[i]
    delay=t[j]-target
    valid=(left_id>=0)&(next_id<len(t))
    if policy=="past":
        ok=(left_id>=0)&(age<=EXPOSURE_LIMIT)
        return np.where(ok[:,None],xy[i],np.nan),np.where(ok,0.,np.nan)
    if policy=="closest":
        side=np.where((left_id<0)|((next_id<len(t))&(delay<age)),j,i)
        ok=np.abs(t[side]-target)<=EXPOSURE_LIMIT//2
        return np.where(ok[:,None],xy[side],np.nan),np.where(ok,np.maximum(t[side]-target,0),np.nan)
    assert policy=="bracket"
    span=t[j]-t[i]
    weight=age/np.maximum(1,span)
    estimates=xy[i]+weight[:,None]*(xy[j]-xy[i])
    ok=valid&(span<=EXPOSURE_LIMIT)
    return np.where(ok[:,None],estimates,np.nan),np.where(ok,delay,np.nan)


def sample_all(streams,policy):
    samples=[];future=[]
    for cam in CAMERAS:
        timer=TICKS if policy!="offset" else (TICKS+1_000_000*(cam-1))%180_000_000
        xy,lag=resample(*streams[cam],timer,"past"if policy=="offset"else policy)
        assert np.all(np.isfinite(lag[np.isfinite(xy).all(axis=1)]))
        samples.append(xy)
        future.append(lag)
    return np.stack(samples,axis=1),np.stack(future,axis=1)


def synthetic_check(cal,positions):
    """A numerical round trip only. Not included in the measured event rates."""
    expected=np.stack([cam.project(positions)for cam in cal.cameras],axis=1)
    expected[((expected<0)|(expected>=(1600,1200))).any(axis=-1)]=np.nan
    result=cal.reconstruct(expected)
    distances=np.linalg.norm(result["xyz"]-positions,axis=-1)
    assert len(distances)==4500 and np.max(distances)<1e-6
    return dict(total=len(positions),worst=float(distances.max()),cameras=int(np.isfinite(expected[:,:,0]).sum()))


def buffer(cal,streams,policy):
    xy,lag=sample_all(streams,policy)
    result=cal.reconstruct(xy)
    delay=np.max(np.where(result["mask"],lag,0),axis=1)
    if policy=="past":
        assert np.all(delay==0)
    return dict(**result,delay=delay)


def runs(mask):
    return [sum(1 for _ in g)for active,g in groupby(mask.tolist())if active]


def quantiles(a):
    if not len(a):
        return dict(median=None,p90=None,mean=None)
    assert np.all(np.isfinite(a))
    p=np.quantile(a,[.5,.9])
    return dict(median=round(float(p[0]),5),p90=round(float(p[1]),5),mean=round(float(a.mean()),5))


def part(result,position,keep):
    active=(result["support"]>0)&keep
    d=result["xyz"][active]-position[active]
    err=np.linalg.norm(d,axis=1)
    height=abs(d[:,2])
    horizontal=np.linalg.norm(d[:,:2],axis=1)
    return dict(n=int(keep.sum()),enough=int(np.sum((result["count"]>=2)&keep)),
       geometries=int(np.sum((result["rays"]>=2)&keep)),calls=len(d),
       close=int((err<=.25).sum()),hit=int((err<=.5).sum()),coarse=int((err<=1).sum()),
       medianViews=quantiles(result["support"][active])["median"],error=quantiles(err),vertical=quantiles(height),
       floor=quantiles(horizontal),inImage=quantiles(result["reproject"][active]),
       wait=quantiles(result["delay"][active]/1000),strong=int(np.sum(result["support"][active]>=3)),
       singlePair=int(np.sum(result["support"][active]==2)),strongHits=int(np.sum((result["support"][active]>=3)&(err<=.5))))


def evaluate(result,position,marked):
    active=result["support"]>0
    difference=result["xyz"]-position
    distances=np.linalg.norm(difference,axis=1)
    hit=distances<=.5
    both=active[1:]&active[:-1]
    jump=np.linalg.norm(np.diff(difference,axis=0),axis=1)
    streaks=runs(active)
    full=part(result,position,np.ones(len(TICKS),bool))
    cover=part(result,position,marked)
    missing=part(result,position,~marked)
    assert all(full[k]==cover[k]+missing[k]for k in ("n","calls","hit","close","coarse","enough","strongHits"))
    return dict(total=full,marked=cover,single=missing,continuous=dict(
             longest=max(streaks,default=0),blocks=len(streaks),holes=max(runs(~active),default=0),
             close=max(runs(hit),default=0),paired=int(both.sum()),delta=quantiles(jump[both])),
             states="".join("A" if h else "B" if a else "C" if k>=2 else "D"
                            for h,a,k in zip(hit,active,result["count"],strict=True)))


def save_local(key,q,xyz):
    path=CACHE/TAG/(key+".npz")
    path.parent.mkdir(parents=True,exist_ok=True)
    np.savez_compressed(path,**q,target=xyz)


def study(manual):
    cal=CalibratedArray()
    points=cal.landmarks()
    # The detection pass and its support have no access to the reference trajectory.
    streams={j:load_stream(j,manual)for j in CAMERAS}
    predictions={k:buffer(cal,streams,k) for k in (ARMS if manual else ALL)}
    target=truth()
    source=streams if manual else {j:load_stream(j,True)for j in CAMERAS}
    marked=np.sum(np.isfinite(sample_all(source,"closest")[0][:,:,0]),axis=1)>=2
    loop=synthetic_check(cal,target)
    result=dict(manual=manual,n=len(TICKS),marked=int(marked.sum()),landmarks=points,loop=loop,modes={})
    for policy,obs in predictions.items():
        key=("manual" if manual else "app")+"-"+policy
        item=evaluate(obs,target,marked)
        save_local(key,obs,target)
        result["modes"][policy]=item
        print(key,{k:item["total"][k]for k in ("n","enough","calls","hit","strong","error","vertical")},flush=True)
    return result


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--only",choices=("manual","app"))
    args=cli.parse_args()
    version=guard(TAG,[HERE/name for name in ("court_depth.py","apidis_depth.py","DEPTH.md",
                    "apidis_raw.py","apidis_run.py","apidis_reference.py")])
    for key in ([args.only]if args.only else ["manual","app"]):
        d=study(key=="manual")
        save(OUT/TAG/(key+".json"),dict(**d,version=version))

