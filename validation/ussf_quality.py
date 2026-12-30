"""USSF release checks before scoring. Neither labels nor file order reach the desk."""
from __future__ import annotations

import hashlib
import numpy as np

from common import HERE,OUT,file_hash,guard,load,save
import ussf_table as src

TAG="ussf-quality"
PITCH=np.array([105.,68.])
GROUPS=("women","men")


def signature():
    return guard(TAG,[HERE/k for k in ("ussf_quality.py","USSF.md","ussf_table.py","ussf_fetch.py")])


def labels(group):
    q=load(OUT/src.TAG/(group+".json"))
    path=src.FOLDER/f"{group}-score.npz"
    if q["labels"]!=file_hash(path)or q["group"]!=group:
        raise ValueError("wrong sequence key")
    with np.load(path,allow_pickle=False)as rows:
        return rows["label"],rows["source"]


def play(group):
    q=load(OUT/src.TAG/(group+".json"))
    path=src.FOLDER/f"{group}-play.npz"
    if q["play"]!=file_hash(path)or q["group"]!=group:
        raise ValueError("wrong cohort")
    with np.load(path,allow_pickle=False)as rows:
        if set(rows.files)!={"start","stop","xy","team"}:
            raise ValueError("unexpected attributes")
        a,z,x,flags=(rows[k] for k in ("start","stop","xy","team"))
        if not np.all(z[:-1]==a[1:]) or a[0]!=0 or z[-1]!=len(x) or np.any(a>=z):
            raise ValueError("sequence boundaries")
        if len(a)!=q["segments"] or len(x)!=src.ROWS[group] or x.shape!=(len(x),23,2)or flags.shape!=x.shape[:2]:
            raise ValueError("coordinate dimensions")
        return a,z,x,flags


def direction(x,flags):
    # Closer extreme to the left and more distant extreme from the right.
    # Team membership is fixed in a sequence. Do not look past frame 0 for the direction.
    spans=[]
    for flag in (0,1):
        team=np.where(flags[...,:-1]==flag,x[...,:-1,0],np.nan)
        spans.append(np.nanmin(team,axis=-1)+np.nanmax(team,axis=-1))
    return spans[0]-spans[1]


def digest_frames(points,team):
    # Hash unordered, rounded coordinates. Ignore team labels and player order.
    idx=np.lexsort((points[:,:-1,1],points[:,:-1,0]),axis=1)
    same=np.take_along_axis(points[:,:-1],idx[:,:,None],axis=1)
    # 1 cm rounding absorbs inconsequential floating point differences.
    fixed=np.rint(np.nan_to_num(np.concatenate([same,points[:,[-1]]],axis=1),nan=-1.)*100).astype("<i2")
    if fixed.shape!=points.shape or team.shape!=points.shape[:2]:
        raise ValueError("invalid shape")
    return [hashlib.sha256(r.tobytes()).digest() for r in fixed]


def profile(group,other=None):
    src_data=load(OUT/src.TAG/(group+".json"))
    a,b,x,t=play(group)
    y,ids=labels(group)
    if len(y)!=len(a)or len(set(zip(y.tolist(),ids.tolist())))!=len(a):
        raise ValueError("duplicate key")
    ball=x[:,-1]
    field=x[:,:-1]
    dist=np.linalg.norm(field-ball[:,None,:],axis=2)
    near=np.nanargmin(dist,axis=1)
    which=np.arange(len(near))
    first=t[which,near]
    margin=direction(x,t)
    team=(margin[a]>=0).astype(np.int8)
    fill=np.repeat(team,b-a)
    present=t[:,:-1]
    seen=np.isfinite(present)
    if np.any(~np.isfinite(ball)) or np.any(seen!=np.all(np.isfinite(field),axis=2)):
        raise ValueError("missing coordinates")
    roster=(present==1).sum(axis=1)
    opponent=(present==0).sum(axis=1)
    step=np.r_[False,np.ones(len(x)-1,dtype=bool)]
    step[a]=False
    where=np.flatnonzero(step)
    delta=np.r_[0.,np.linalg.norm(np.diff(ball,axis=0),axis=1)]
    jump=step&(delta>5.4+1e-6)
    roster_changes=step&((roster!=np.roll(roster,1))|(opponent!=np.roll(opponent,1)))
    ball_out=np.any((ball<0)|(ball>PITCH),axis=1)
    people_out=np.any((field<0)|(field>PITCH),axis=2)
    index_shift=step&np.r_[False,np.any(np.linalg.norm(np.diff(field,axis=0),axis=2)>2,axis=1)]
    tight=dist[which,near]<=1.55
    advances=ball[b-1,0]-ball[a,0]
    marks=digest_frames(x,t)
    sets,segments={},{}
    repeats=0
    repeated_sequences=0
    overlap=set()
    within=sum(marks[j]==marks[j-1] for j in where)
    invalid=[]
    for i,(lo,hi)in enumerate(zip(a,b,strict=True)):
        row=marks[lo:hi]
        k=hashlib.sha256(b"".join(row)).digest()
        if k in segments:
            repeated_sequences+=1
            invalid.append(i)
        segments[k]=i
        for f in row:
            if f in sets and sets[f]!=i:
                repeats+=1
                invalid.append(i)
            sets[f]=i
            if other and f in other:
                overlap.add(i)
    bad=np.logical_or.reduceat(jump|ball_out|roster_changes,a)
    collision=sorted(set(invalid))
    shape=dict(sameSide=int(team.sum()),tie=int((margin[a]==0).sum()),
        flipped=int(np.sum((margin[b-1]>=0)!=team)),
        earlyOrdinal=int(first[a].sum()),earlyShape=int((first[a]==team).sum()),
        nearby=int(tight.sum()),ordinalNear=int(first[tight].sum()),
        shapeNear=int((first[tight]==fill[tight]).sum()))
    result=dict(group=group,arrays=src_data,shape=shape,fromOwn=int(np.sum(ball[a,0]<=52.5)),
         advanced=int(np.sum(advances>0)),atLeast10=int(np.sum(advances>=10)),short=int(np.sum((b-a)<21)),
         medianLength=float(np.median(b-a)),advMedian=round(float(np.median(advances)),3),
         duplicateSegments=repeated_sequences,overlapElsewhere=len(overlap),sharedFrames=repeats,
         sharedSequences=len(collision),consecutive=within,frames=len(marks),unique=len(sets),
         jumps=int(jump.sum()),steps=len(where),playerOut=int(people_out.sum()),people=int(seen.sum()),
         ballOut=int(ball_out.sum()),shuffles=int(index_shift.sum()),rosterChanges=int(roster_changes.sum()),
         warnings=int(bad.sum()),nearBoundaryId=int(np.sum(ids[:-1]==ids[1:])))
    return result,sets


def run(rev):
    groups={}
    prior=None
    for k in GROUPS:
        result,seen=profile(k,prior)
        groups[k]=result
        prior=seen
        print(k,{s:v for s,v in result.items()if s!="arrays"},flush=True)
    if any(r["nearBoundaryId"]!=r["arrays"]["adjacent"] for r in groups.values()):
        raise ValueError("conflicting sequence metadata")
    if any(r["sharedFrames"] or r["duplicateSegments"] or r["overlapElsewhere"] for r in groups.values()):
        raise ValueError("resolve cross-sequence collisions before transfer")
    save(OUT/TAG/"quality.json",dict(version=rev,groups=groups))


if __name__=="__main__":
    run(signature())

