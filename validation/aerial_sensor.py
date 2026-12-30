"""Compare published player annotations with GNSS, with fixed calibration on a disjoint prefix."""
from __future__ import annotations

from collections import defaultdict
import csv
from datetime import time
import re

import cv2 as cv
import numpy as np
from scipy.optimize import linear_sum_assignment

from common import OUT,HERE,guard,load,save,ratio,rates
from aerial_reference import TAG as BASE,matrices
from aerial_run import INPUT

TAG="aerial-sensor"
TOTAL=9000
FIT=1800
AFTER=5100
RATE=10
TYPES={"top_view":"drone","wide_view":"fisheye"}
CLOCKS=("pts","order")
STAGES=("number","id","ordinal","fixed","future")


def keypoints(name):
    source=load(INPUT/(name+"_keypoints.json"))
    parsed=[]
    for text in source:
        match=re.fullmatch(r"\(\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)\s*\)",text)
        if not match:
            raise ValueError(text[:50])
        parsed.append((float(match[1]),float(match[2])))
    measured=np.array(list(source.values()),float)
    pitch=np.array(parsed,float)
    assert measured.shape==pitch.shape==(65,2) and np.isfinite(measured).all()
    return measured,pitch


def setup(name):
    actual,pitch=keypoints(name)
    center=actual.mean(axis=0)if name=="gnss"else np.zeros(2)
    mult=100000 if name=="gnss"else 1
    fit=cv.findHomography((actual-center)*mult,pitch,0)[0]
    assert np.isfinite(fit).all()
    def project(x):
        a=np.asarray(x,dtype=float)
        assert a.ndim>=2 and a.shape[-1]==2
        mask=np.isfinite(a).all(axis=-1)
        q=np.full(a.shape,np.nan,float)
        valid=(a[mask]-center)*mult
        if len(valid):
            q[mask]=cv.perspectiveTransform(valid[:,None],fit)[:,0]
        return q
    residual=np.linalg.norm(project(actual)-pitch,axis=1)
    return project,stats(residual)


def stats(x):
    a=np.asarray(x,float)
    a=a[np.isfinite(a)]
    if not len(a):
        return dict(n=0,median=None,p90=None,mean=None)
    return dict(n=len(a),median=round(float(np.median(a)),5),p90=round(float(np.percentile(a,90)),5),
                mean=round(float(a.mean()),5))


def sensors():
    rows=defaultdict(list)
    files=sorted((INPUT/"GNSS").glob("*.csv"))
    assert len(files)==30
    for i,path in enumerate(files):
        assert path.stem.endswith(f"_{i*30:04}_{i*30+30:04}")
        with path.open(encoding="utf-8-sig",newline="")as stream:
            records=csv.reader(stream)
            teams,players,fields,header=[next(records)for _ in range(4)]
            assert teams[1:]==["0"]*22+["1"]*22
            assert players[1:]==[str(k)for _ in range(2)for k in range(11)for j in range(2)]
            assert fields[1:]==["Lat","Lon"]*22 and header[0]=="Time"
            for row in records:
                h=time.fromisoformat(row[0])
                assert h.microsecond%100000==0
                t=((h.hour*60+h.minute)*60+h.second-49218)*RATE+h.microsecond//100000-1
                assert 300*i<=t<300*(i+1)
                rows[t].append(np.asarray(row[1:],float).reshape(22,2)[:,::-1])
    coords=np.full((TOTAL,22,2),np.nan)
    for t,readings in rows.items():
        if len(readings)==1:
            coords[t]=readings[0]
    active=np.isfinite(coords).all(axis=(1,2))
    keep=int(active.sum())
    assert keep==8903 and len(rows)==8977
    project,error=setup("gnss")
    return project(coords),dict(n=TOTAL,sourceRows=sum(map(len,rows.values())),unique=keep,
                                ambiguous=len(rows)-keep,gaps=TOTAL-len(rows),fit=error)


def nearest_tie_back(ticks,values):
    b=np.searchsorted(ticks,values)
    next_=np.minimum(b,len(ticks)-1)
    previous=np.maximum(0,b-1)
    return np.where(abs(ticks[previous]-values)<=abs(ticks[next_]-values),previous,next_)


def observations(cam):
    project,check=setup(TYPES[cam])
    rows=sorted((load(f)for f in (OUT/BASE).glob("*.json")if f.name.startswith("D"if cam=="top_view"else"F")),
                key=lambda q:q["seq"])
    assert len(rows)==(60 if cam=="top_view"else 66)
    by_time=[]
    sequence=[]
    for j,m in enumerate(rows):
        assert m["camera"]==cam and int(m["seq"].split("_")[-2])==30*j
        b,t=matrices(m)
        rect=b[:,np.argsort(m["index"])[:22]]
        valid=np.isfinite(rect).all(2)&(rect[:,:,:2]>=0).all(2)&(rect[:,:,2:]>0).all(2)
        factor=np.array([.5,.5 if cam=="top_view"else 1])
        pos=project(np.where(valid[:,:,None],rect[:,:,:2]+factor*rect[:,:,2:],np.nan))
        sequence.append(pos)
        chosen=nearest_tie_back(t,np.arange(300)*100000)
        assert len(np.unique(chosen))==300
        by_time.append(pos[chosen])
    data=dict(pts=np.concatenate(by_time)[:TOTAL],order=np.concatenate(sequence)[::3][:TOTAL])
    assert all(v.shape==(TOTAL,22,2)for v in data.values())
    return data,check


def assignment(ground,views):
    """Match labels within a team. No shirt, team, frame or identity matching on later rows."""
    order=[]
    for side in (0,11):
        a=ground[:,side:side+11]
        b=views[:,side:side+11]
        cost=np.nanmedian(np.linalg.norm(a[:,:,None]-b[:,None],axis=-1),axis=0)
        if not np.isfinite(cost).all():
            raise ValueError("incomplete calibration prefix")
        i,j=linear_sum_assignment(cost)
        assert list(i)==list(range(11))
        order.extend((j+side).tolist())
    return order


def shift_view(values,lag):
    """Shift in integer tenths. Never cross a calibration/evaluation boundary."""
    y=np.full_like(values,np.nan)
    if lag>0:
        y[:-lag]=values[lag:]
    elif lag<0:
        y[-lag:]=values[:lag]
    else:
        y[:]=values
    return y


def fit(ground,streams):
    if len(ground)!=FIT or any(len(v)!=FIT for v in streams.values()):
        raise ValueError("use only the prefix")
    matches={k:assignment(ground,v)for k,v in streams.items()}
    trials=[]
    for k,v in streams.items():
        linked=v[:,matches[k]]
        for delta in range(-20,21):
            drift=ground-shift_view(linked,delta)
            offset=np.nanmedian(drift,axis=(0,1))
            median=np.nanmedian(np.linalg.norm(drift-offset,axis=-1))
            trials.append((median,abs(delta),CLOCKS.index(k),delta,offset))
    winner,_,method,lag,offset=min(trials,key=lambda t:t[:4])
    return dict(clock=CLOCKS[method],lag=lag,offset=offset.tolist(),before=round(float(winner),5),
                assignments=matches)



def windows(ground,data,cal,start=AFTER):
    sliced={k:z[start:]for k,z in data.items()}
    assignments=cal["assignments"]
    linked={k:v[:,assignments[k]]for k,v in sliced.items()}
    corrected=shift_view(linked[cal["clock"]],cal["lag"])+cal["offset"]
    return ground[start:],dict(number=sliced["pts"],id=linked["pts"],ordinal=linked["order"],fixed=corrected,
                               future=shift_view(corrected,RATE*10))


def finite(x):
    return np.isfinite(x).all(axis=-1)


def paired_teams(a,b):
    aa=a.reshape(-1,11,2)
    bb=b.reshape(-1,11,2)
    present=(finite(aa)&finite(bb)).all(axis=1)
    return aa[present],bb[present]


def nearby(points):
    x,y=np.triu_indices(11,k=1)
    return np.linalg.norm(points[:,x]-points[:,y],axis=-1)<=10.


def observe(a,b):
    keep=finite(a)&finite(b)
    d=np.linalg.norm(a[keep]-b[keep],axis=-1)
    delta_a=a[RATE:]-a[:-RATE]
    delta_b=b[RATE:]-b[:-RATE]
    both=finite(delta_a)&finite(delta_b)
    va,vb=delta_a[both],delta_b[both]
    dist=np.linalg.norm(va-vb,axis=-1)
    la,lb=np.linalg.norm(va,axis=-1),np.linalg.norm(vb,axis=-1)
    fast=la>=3
    align=(np.einsum("ij,ij->i",va,vb)>=np.cos(np.pi/6)*la*lb)&(lb>0)
    x,y=paired_teams(a,b)
    center=np.linalg.norm(x.mean(axis=1)-y.mean(axis=1),axis=-1)
    diff=np.abs(np.ptp(x,axis=1)-np.ptp(y,axis=1))
    original=nearby(x)
    selected=nearby(y)
    return dict(records=int(finite(a).sum()),distance=stats(d),within2=int((d<=2.).sum()),within5=int((d<=5.).sum()),
                displacement=stats(dist),moves=int(fast.sum()),direction=int((align&fast).sum()),
                center=stats(center),length=stats(diff[:,0]),width=stats(diff[:,1]),
                pairs=rates(int((selected&original).sum()),int(selected.sum()),int(original.sum())))


def intervals(a,b):
    assert len(a)==len(b)==TOTAL-AFTER
    out=[]
    for i in range(0,len(a),300):
        t=(AFTER+i)//10
        p=a[i:i+300]
        q=b[i:i+300]
        item=observe(p,q)
        # Bin-specific motion does not cross the 30 s boundary. Aggregate first on the full timeline.
        out.append(dict(start=t,end=t+30,**item))
    return out


def evaluate(g,cam):
    streams,landmarks=observations(cam)
    calibration=fit(g[:FIT],{k:v[:FIT] for k,v in streams.items()})
    a,treatments=windows(g,streams,calibration)
    normal={k:observe(a,b) for k,b in treatments.items()}
    by_clip={k:intervals(a,b) for k,b in treatments.items()}
    for key,out in normal.items():
        assert sum(r["distance"]["n"]for r in by_clip[key])==out["distance"]["n"]
        assert sum(r["center"]["n"]for r in by_clip[key])==out["center"]["n"]
        assert sum(r["pairs"]["tp"]for r in by_clip[key])==out["pairs"]["tp"]
    mask=np.logical_and.reduce([finite(z)for z in [a,*treatments.values()]])
    # Only make comparisons when each arm has the same positions available.
    shared=np.where(mask[:,:,None],a,np.nan)
    matched={k:observe(shared,b) for k,b in treatments.items()}
    assert len({(q["records"],q["distance"]["n"],q["moves"],q["pairs"]["ref"],q["width"]["n"])for q in matched.values()})==1
    assert int(mask.sum())==matched["fixed"]["distance"]["n"]
    params=dict(method=calibration["clock"],lag=calibration["lag"]/RATE,fitMedian=calibration["before"],
                replaced={k:sum(int(i!=v)for i,v in enumerate(y))for k,y in calibration["assignments"].items()},
                norm=round(float(np.linalg.norm(calibration["offset"])),4))
    return dict(key=cam,landmarks=landmarks,calibration=params,full=normal,common=matched,timeline=by_clip)


def main():
    guard(TAG,[HERE/f for f in ("SENSOR.md","aerial_sensor.py","aerial_reference.py","aerial_run.py")])
    g,src=sensors()
    for cam in TYPES:
        result=evaluate(g,cam)
        save(OUT/TAG/(cam+".json"),dict(**result,sensor=src,start=AFTER//RATE,end=TOTAL//RATE,fitEnd=FIT//RATE))
        for k,q in result["common"].items():
            print(cam,k,q["distance"]["median"],q["center"]["median"],q["width"]["median"],q["pairs"]["f1"],
                  ratio(q["direction"],q["moves"]),flush=True)


if __name__=="__main__":
    main()

