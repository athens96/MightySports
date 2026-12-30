"""Read only numeric blocks of two pinned SSAC 2023 files. Never unpickle or invoke any payload."""
from __future__ import annotations

import argparse
from collections import Counter, deque
from itertools import islice
from pathlib import Path
import pickletools
import struct

import numpy as np

from common import HERE, CACHE, OUT, RAW, file_hash, load, save, guard
import ussf_fetch as source

TAG="ussf-arrays"
ROWS={"women":103381,"men":104628}
FEATURES=("x","y","vx","vy","v","angle_v","dist_goal","angle_goal","dist_ball","angle_ball","att_team",
          "potential_receiver","sin_ax","cos_ay","a","sin_a","cos_a")
EDGES=("distance","speed_difference","cos_positions","sin_positions","cos_vs","sin_vs")
FOLDER=CACHE/TAG
# The 'x' field is an object-array container, with a memo reference to
# the name x in the feature list. No object is reconstructed.
PREFIX=b'h\x18h\x04h\x07K\x00\x85\x94h\t\x87\x94R\x94(K\x01J'
SUFFIX=b"\x85\x94hB\x89]\x94("
CODES=set(("FRAME","MEMOIZE","BINGET","BININT1","MARK","TUPLE1","TUPLE3","REDUCE","NEWFALSE",
           "TUPLE2","TUPLE","BUILD","APPENDS","BININT","EMPTY_LIST","BINBYTES"))


def implementation():
    return guard(TAG,[HERE/p for p in ("ussf_fetch.py","ussf_table.py","USSF.md")])


def intro(stream,n):
    numbers=[]
    names=[]
    dtypes=[]
    for tag,v,pos in islice(pickletools.genops(stream),220):
        # genops only tokenizes. Ignore all object/function descriptors.
        if tag.name=="SHORT_BINUNICODE":
            names.append(v)
        if tag.name=="BINBYTES":
            if len(v)!=n*4 or names[-1] not in ("<","i4"):
                raise ValueError("unexpected header")
            numbers.append(np.frombuffer(v,dtype="<i4").copy())
            if len(numbers)==2:
                break
        if tag.name=="BININT"and v>0:
            dtypes.append(v)
    if len(numbers)!=2 or dtypes!=[n,n]:
        raise ValueError("sample length")
    if names!=["id","numpy.core.multiarray","_reconstruct","numpy","ndarray","dtype","i4","<",
               "node_feature_names",*FEATURES,"edge_feature_names",*EDGES,"label","i4"]:
        raise ValueError("unexpected fields")
    return numbers


def locate(stream,n):
    start=stream.tell()
    key=PREFIX+struct.pack("<I",n)+SUFFIX
    tail=b""
    while start<650_000_000:
        block=stream.read(8<<20)
        if not block:
            break
        at=(tail+block).find(key)
        if at>=0:
            stream.seek(start-len(tail)+at)
            return stream.tell()
        start+=len(block)
        tail=block[-len(key):]
    raise ValueError("cannot locate numeric array")


def nodes(stream,n):
    # Raw row-major float64 blocks only. Verify their fixed metadata,
    # verify total count, and stop at the start of the unused edge field.
    recent=deque(maxlen=9)
    observed=0
    tokens=pickletools.genops(stream)
    for tag,v,pos in tokens:
        key=tag.name
        if key=="FRAME":
            continue
        if key=="SHORT_BINUNICODE"and v=="e":
            break
        if key not in CODES:
            raise ValueError("unexpected node marker")
        if key=="BINBYTES":
            m,extra=divmod(len(v),8*len(FEATURES))
            head=[("MEMOIZE",None),("MARK",None),("BININT1",1),("BININT1",m),("BININT1",len(FEATURES)),
                  ("TUPLE2",None),("MEMOIZE",None),("BINGET",85),("NEWFALSE",None)]
            if extra or not 12<=m<=23 or list(recent)!=head:
                raise ValueError(("unexpected node matrix",pos,len(v),recent))
            observed+=1
            if observed>n:
                raise ValueError("too many matrices")
            yield np.frombuffer(v,dtype="<f8").reshape(m,len(FEATURES))
            v=None
        recent.append((key,v))
    else:
        raise ValueError("edge delimiter missing")
    if observed!=n:
        raise ValueError("missing matrix")


def bounds(ids,y):
    if y.shape!=ids.shape or ids.ndim!=1 or len(ids)==0 or np.any(ids<1) or set(np.unique(y))!={0,1}:
        raise ValueError("unknown sequence format")
    # Original split_sequences.py groups IDs within outcome, not globally.
    begins=np.flatnonzero(np.r_[True,(np.diff(ids)!=0)|(np.diff(y)!=0)])
    ends=np.r_[begins[1:],len(y)]
    pairs=np.c_[ids[begins],y[begins]]
    if len(np.unique(pairs,axis=0))!=len(begins):
        raise ValueError("disconnected sequence")
    return begins,ends


def extract(path,group):
    n=ROWS[group]
    data=np.full((n,23,12),np.nan,dtype="f8")
    with path.open("rb")as f:
        ids,y=intro(f,n)
        offset=locate(f,n)
        for i,q in enumerate(nodes(f,n)):
            data[i,:len(q)-1]=q[:-1,:12]
            data[i,-1]=q[-1,:12]
        end=f.tell()
    return ids,y,data,offset,end


def save_array(path,**arrays):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix(".tmp")
    with temp.open("wb")as stream:
        np.savez(stream,**arrays)
    temp.replace(path)


def units(coords,a,b):
    # A normalized distance divided by the pitch diagonal depends only
    # on its aspect ratio. Fit that nuisance parameter per sequence,
    # independently check distance to the goal centre, and leave the
    # 105x68 coordinates for the desk unchanged.
    norm=coords[:,:,:2]
    dx,dy=(norm-norm[:,[-1]]).transpose(2,0,1)
    weight=dx**2-dy**2
    target=coords[:,:,8]**2-dy**2
    num=np.add.reduceat(np.nansum(weight*target,axis=1),a)
    den=np.add.reduceat(np.nansum(weight**2,axis=1),a)
    if np.any(den<=0):
        raise ValueError("unidentifiable shape")
    t=num/den
    regular=(t>0)&(t<1)
    r=np.where(regular,t/(1.-t),np.nan)
    r2=np.repeat(r,b-a)[:,None]
    x,y=norm.transpose(2,0,1)
    estimate=np.sqrt((r2*(x-1)**2+(y-.5)**2)/(r2+.25))
    error=np.abs(estimate-coords[:,:,6])
    return dict(identifiable=int(regular.sum()),
                ratioQuantiles=np.nanquantile(np.sqrt(r),[.05,.5,.95]).round(6).tolist(),
                goalResidual1e6=int(np.sum(error>1e-6)),
                goalResidual1e4=int(np.sum(error>1e-4)),
                goalObserved=int(np.isfinite(error).sum()))


def prepare(group,revision):
    name=group+"_imbalanced.pkl"
    raw=RAW/"ussf"/name
    checked=load(OUT/"ussf-inputs.json")["ussf/"+name]
    if raw.stat().st_size!=checked["size"] or file_hash(raw)!=checked["digest"]:
        raise ValueError("unpinned source")
    ids,y,values,offset,end=extract(raw,group)
    a,b=bounds(ids,y)
    labels=y[a]
    seen=np.isfinite(values[:,:,0])
    population=seen.sum(axis=1)
    flags=values[:,:,10]
    if not (np.isin(flags[seen],[0.,1.]).all()and np.isfinite(values[seen]).all()and np.all(seen[:,-1])):
        raise ValueError("invalid values or ball missing")
    if not np.all(values[:,-1,8]==0)or not np.all(flags[:,-1]==0):
        raise ValueError("last row is not the ball")
    xy=values[:,:,:2]*[105.,68.]
    dist=np.linalg.norm(xy-xy[:,[-1]],axis=2)/np.hypot(105.,68.)
    goal=np.linalg.norm(xy-[105.,34.],axis=2)/np.hypot(105.,34.)
    delta=np.abs(dist-values[:,:,8])
    error=np.abs(goal-values[:,:,6])
    counts=Counter(population.tolist())
    same=np.flatnonzero((np.diff(ids)==0)&(np.diff(y)!=0))+1
    subsets=np.unique(ids)
    # Only these coordinates, group-membership flags, and reset points
    # are consumed by the tactical runners. IDs and labels stay separate.
    save_array(FOLDER/f"{group}-play.npz",start=a,stop=b,xy=xy,team=flags)
    save_array(FOLDER/f"{group}-score.npz",label=labels,source=ids[a])
    summary=dict(version=revision,group=group,input=checked["digest"],frames=len(ids),segments=len(a),
       ids=len(subsets),reused=len(a)-len(subsets),adjacent=len(same),
       success=int(labels.sum()),successFrames=int(y.sum()),players={str(k-1):v for k,v in sorted(counts.items())},
       valid=int(seen.sum()),distanceOut=int(np.sum(delta>1e-5)),goalOut=int(np.sum(error>1e-5)),
       geometry=units(values,a,b),offset=offset,end=end,play=file_hash(FOLDER/f"{group}-play.npz"),
       labels=file_hash(FOLDER/f"{group}-score.npz"))
    save(OUT/TAG/(group+".json"),summary)
    print(group,summary,flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--group",action="append",choices=list(ROWS))
    todo=p.parse_args().group or ROWS
    rev=implementation()
    for collection in todo:
        prepare(collection,rev)

