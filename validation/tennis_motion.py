"""Offline validation-only trajectory model. Fixed disjoint hidden windows.

No frame, actor or game identity reaches the classifier. No coordinates from
the scored block reach its own prediction. No postprocessing between blocks.
"""
from __future__ import annotations

from dataclasses import dataclass
import math

import cv2 as cv
import numpy as np

from tennis_events import Observations, Exemplar

WIDTH = 5
CONTEXT = 26
SEED = 700521
TREES = 180
CLASSES = ("air","H","B")


@dataclass(frozen=True)
class Sample:
    frame: int
    half: int
    left: int
    right: int
    known: int
    features: tuple


def velocities(t,xy):
    """Robust velocities from separated pairs at the two ends of one observed arc."""
    i,j=np.triu_indices(len(t),1)
    dt=t[j]-t[i]
    use=dt>=min(2.,.3*(t[-1]-t[0]))
    i,j=i[use],j[use]
    slopes=(xy[j]-xy[i])/(t[j]-t[i])[:,None]
    vel=np.median(slopes,axis=0)
    origin=np.median(xy-t[:,None]*vel,axis=0)
    err=np.linalg.norm(xy-origin-vel*t[:,None],axis=1)
    jitter=np.median(np.abs(slopes-vel),axis=0)
    return origin,vel,jitter,np.quantile(err,[.5,.9])


def arc(t,xy):
    """Use a short view near the boundary and the complete visible side."""
    turn=np.argsort(abs(t))
    closest=turn[0]
    short=np.sort(turn[:max(3,int(np.sum(abs(t)<16)))])
    a,u,ju,eu=velocities(t[short],xy[short])
    p,v,jv,ev=velocities(t,xy)
    s=float(np.linalg.norm(v))
    features=(*xy[closest], *p,*v,s,*jv,*ev,*a,*u,*ju,*eu,*(v-u),*(a-p),
              abs(t[closest]),abs(t[turn[-1]]),float(np.diff(t).max()),len(t))
    return features,a,u,p,v


def compare_paths(a,v,b,w):
    gap=b-a
    great=w-v
    speed=np.linalg.norm(v)
    after=np.linalg.norm(w)
    denom=max(.0001,speed*after)
    total=float(great@great)
    # Time of closest approach for two separately extrapolated image tracks.
    offset=float(-gap@great/max(1.e-5,total))
    closest=np.linalg.norm(gap+offset*great)
    return (*gap,*great,*np.abs(gap),*np.abs(great),*np.abs(v),*np.abs(w),*(v*w),
            speed,after,after-speed,abs(after-speed),after/max(.001,speed),float(v@w/denom),
            abs(v[0]*w[1]-v[1]*w[0])/denom,np.linalg.norm(gap),math.sqrt(total),
            *(.5*(a+b)),*abs(.5*(a+b)-(960,540)),offset,abs(offset),closest,
            float(v[1]*w[1]<0),float(v[0]*w[0]<0))


def window(track: Observations,frame,first,last,half,step):
    """Test a location using only the two flanks of this contiguous segment."""
    # Offsets from the trial time, scaled for the camera acquisition rate.
    radius=round(CONTEXT*step)
    if first>frame-radius or frame+radius>last:
        return None
    anchors=[]
    for lo,hi in ((frame-radius,frame-half-1),(frame+half+1,frame+radius)):
        segment=slice(*np.searchsorted(track.frame,[lo,hi+1]))
        ids=track.frame[segment]
        assert len(ids)==hi-lo+1 and ids[0]==lo and ids[-1]==hi
        valid=track.visible[segment]
        if valid.sum()<3:
            return None
        t=(ids[valid]-frame)/step
        if np.min(abs(t))>16:
            return None
        anchors.append((t,track.xy[segment][valid]))
    (tl,xl),(tr,xr)=anchors
    fl,a,v,p,r=arc(tl,xl)
    fr,b,w,q,s=arc(tr,xr)
    derived=(*fl,*fr,*compare_paths(a,v,b,w),*compare_paths(p,r,q,s))
    return Sample(frame,half,int(len(tl)),int(len(tr)),frame+radius,tuple(float(z)for z in derived))


def samples(track: Observations):
    step=track.fps/60 if track.fps else 1.
    half=round(WIDTH*step)
    width=2*half+1
    rows=[]
    for ids in track.segments:
        first,last=int(track.frame[ids[0]]),int(track.frame[ids[-1]])
        for frame in range(first//width*width+half,last+1,width):
            value=window(track,frame,first,last,half,step)
            if value is not None:
                rows.append(value)
    assert all(a.frame+2*half+1<=b.frame for a,b in zip(rows,rows[1:]))
    return rows


def targets(data: Exemplar, windows):
    values=[]
    for row in windows:
        near=[q for q in data.events if abs(q["frame"]-row.frame)<=row.half]
        if not near:
            values.append(0)
        else:
            event=min(near,key=lambda q:(abs(q["frame"]-row.frame),q["frame"]))
            values.append(CLASSES.index(event["label"]))
    return np.asarray(values,np.int32)


def prepare(groups):
    data=[]; response=[]
    for clip in groups:
        rows=samples(clip.track)
        data.extend(q.features for q in rows)
        response.extend(targets(clip,rows))
    x=np.asarray(data,np.float32)
    y=np.asarray(response,np.int32)
    assert np.isfinite(x).all() and set(y)=={0,1,2} and len(x)==len(y)
    return x,y


def fit(x,y):
    cv.setNumThreads(1)
    cv.setRNGSeed(SEED)
    classifier=cv.ml.RTrees_create()
    classifier.setMaxDepth(12)
    classifier.setMinSampleCount(5)
    classifier.setCVFolds(0)
    classifier.setMaxCategories(3)
    classifier.setTermCriteria((cv.TERM_CRITERIA_MAX_ITER,TREES,0))
    assert classifier.train(x,cv.ml.ROW_SAMPLE,y)
    return classifier


def estimates(net,rows):
    if not rows:
        return []
    votes=net.getVotes(np.array([p.features for p in rows],np.float32),cv.ml.DTREES_PREDICT_AUTO)
    assert votes[0].tolist()==[0,1,2] and np.all(votes[1:].sum(axis=1)==TREES)
    return [dict(frame=r.frame,known=r.known,left=r.left,right=r.right,hit=int(freq[1]),bounce=int(freq[2]))
            for r,freq in zip(rows,votes[1:],strict=True)]


def classify(votes,threshold):
    predictions=[]
    for r in votes:
        # Resolve the class before thresholding. A tie favors a hit.
        value=max(r["hit"],r["bounce"])
        if value/TREES>=threshold:
            predictions.append(dict(**r,label="H" if r["hit"]>=r["bounce"] else "B"))
    return predictions

