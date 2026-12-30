"""Reconcile full and team arrays, quarantine conflicting clocks, keep histories private."""
from __future__ import annotations

import argparse
from io import BytesIO
import time
from zipfile import ZipFile

import numpy as np
from common import OUT, CACHE, HERE, save, load, guard, file_hash
import graph_tables as tables
from samba_source import SOURCE, PIN, require

TAG="response-clocks"
SIDES=np.array([0]*11+[1]*11+[2])
US=1_000_000
PER_FRAME=1/29.97


def version():
    return guard(TAG,[HERE/f for f in ("GRAPH_INPUT.md","GRAPH_CLOCK.md","graph_tables.py","graph_clock.py",
                                      "samba_source.py","common.py")])


def paths(game):
    return OUT/TAG/(str(game)+".json"),CACHE/TAG/(str(game)+".npz")


def read_view(archive,game,episode,view):
    n=episode["frames"]
    size=23 if view=="full"else 12
    key=tables.position_file(game,episode["id"],view)
    buf=BytesIO(tables.fetch(archive,key,1024**2))
    # Examine the ZIP table before loading either numerical array. Never load object arrays.
    with ZipFile(buf)as z:
        require(all(len(z.getinfo(v).filename)<128 for v in ("Xseq.npy","times.npy"))and
                z.getinfo("times.npy").file_size<=8*n+1024 and
                z.getinfo("Xseq.npy").file_size<=20*n*size+1024 and len(z.namelist())==len(set(z.namelist())),
                "bounded numeric arrays")
    buf.seek(0)
    with np.load(buf,allow_pickle=False,max_header_size=1024)as record:
        t,x=record["times"],record["Xseq"]
    require(t.shape==(n,)and t.dtype==np.float64 and x.shape==(n,size,5)and x.dtype==np.float32
             and np.isfinite(t).all()and not np.isinf(x).any(),"numeric graph shape")
    return t,x


def equal(a,b):
    return (a==b)|(np.isnan(a)&np.isnan(b))


def changes(a,b):
    return int(np.count_nonzero(~equal(a,b)))


def separate(archive,game,r,view,t,x):
    clock,loc=read_view(archive,game,r,view)
    j=r["team"]if view=="att"else 1-r["team"]
    base=np.concatenate((x[:,11*j:11*(j+1)],x[:,22:23]),axis=1)
    return dict(time=changes(clock,t),player=changes(loc[:,:11,:2],base[:,:11,:2]),
                ball=changes(loc[:,11,:2],base[:,11,:2]),number=changes(loc[:,:11,4],base[:,:11,4]))


def unique(t,x):
    ticks=np.rint(t*US).astype(np.int64)
    require(np.all(np.abs(t*US-ticks)<.0001)and np.all(np.diff(ticks)>=0),"source clock order")
    times,starts,counts=np.unique(ticks,return_index=True,return_counts=True)
    conflict=np.zeros(len(times),dtype=bool)
    xy=conflict.copy()
    for j in np.flatnonzero(counts>1):
        first=starts[j]
        v=x[first+1:first+counts[j]]
        xy[j]=not equal(v[...,:2],x[first,...,:2]).all()
        conflict[j]=xy[j]or not equal(v[...,4],x[first,...,4]).all()
    return times,starts,counts,conflict,xy


def nearest(times,sec):
    offset=np.abs(times-int(round(sec*US)))
    choice=int(np.argmin(offset))
    return choice if offset[choice]<=20000 else None


def available(points):
    return np.isfinite(points).all(axis=-1)


def inside(points):
    return available(points)&(np.abs(points[...,0])<=52.5)&(np.abs(points[...,1])<=34.)


def inspect(archive,source,r):
    game=source["game"]
    t,x=read_view(archive,game,r,"full")
    views={name:separate(archive,game,r,name,t,x)for name in ("att","def")}
    require(t[0]==r["start"]and t[-1]==r["end"],"endpoints")
    times,a,counts,bad,shift=unique(t,x)
    keep=a[~bad]
    points=x[keep,:,:2].copy()
    clean=times[~bad]
    mask=available(points)
    valid=inside(points)
    h=nearest(times,r["time"])
    live=h is not None and not bad[h]
    visible=bool(live and np.isfinite(x[a[h],22,:2]).all())
    active=bool(visible and inside(x[a[h],22,:2]))
    sides=inside(x[a[h],:22,:2]).reshape(2,11).sum(axis=1).tolist()if live else [0,0]
    pre=r["time"]-t[0]
    post=t[-1]-r["time"]
    labels=np.isfinite(x[:,:,3])
    d=dict(id=r["id"],seconds=float(t[-1]-t[0]),pre=float(pre),post=float(post),
        samples=len(x),unique=len(times),repeated=int((counts>1).sum()),multiple=int((counts-1).sum()),
        conflicts=int(bad.sum()),conflictingXY=int(shift.sum()),removed=int(counts[bad].sum()),
        remaining=len(clean),spaced=int((np.diff(times)>50000).sum()),
        ball=int(mask[:,22].sum()),inside=int(valid[:,22].sum()),players=int(mask[:,:22].sum()),
        people=int(valid[:,:22].sum()),unpaired=int(np.sum(np.isnan(x[:,:,0])!=np.isnan(x[:,:,1]))),
        mismatched=int(np.count_nonzero((x[:,:,3]!=SIDES)&labels)),
        speed=int(np.count_nonzero(np.isfinite(x[:,:,2])&(x[:,:,2]!=0))),
        unavailable=h is None,flagged=bool(h is not None and bad[h]),aligned=bool(live),
        visible=visible,insideNow=active,ready=bool(active and min(sides)>=8),view=views)
    require(d["unique"]+d["multiple"]==d["samples"]and d["unique"]-d["conflicts"]==d["remaining"] and
        int(d["aligned"])+int(d["unavailable"])+int(d["flagged"])==1 and
        d["conflictingXY"]<=d["conflicts"]<=d["repeated"],"clock totals")
    return d,clean,points


def identity(game,rev):
    return dict(game=game,code=rev,table=file_hash(tables.TARGET),archive=PIN)


def make(arc,source,sig):
    key=source["game"]
    mark=identity(key,sig)
    target,cache=paths(key)
    observations=[]
    clocks=[]
    tracks=[]
    starts=[0]
    for r in source["candidates"]:
        if not r["frames"]:continue
        d,t,xy=inspect(arc,source,r)
        observations.append(d)
        clocks.append(t)
        tracks.append(xy)
        starts.append(starts[-1]+len(t))
    tmp=cache.with_suffix(".work.npz")
    cache.parent.mkdir(parents=True,exist_ok=True)
    np.savez(tmp,offset=np.asarray(starts,"<i8"),time=np.concatenate(clocks),xy=np.concatenate(tracks))
    require(mark==identity(key,sig)and version()==sig,"game changed")
    tmp.replace(cache)
    save(target,dict(identity=mark,observations=observations,digest=file_hash(cache)))


def read(source,rev,positions=False):
    game=source["game"]
    target,cache=paths(game)
    doc=load(target)
    rows=doc["observations"]
    require(doc["identity"]==identity(game,rev)and [q["id"]for q in rows]==
            [r["id"]for r in source["candidates"]if r["frames"]],"match and episode order")
    if not positions:
        return rows
    require(doc["digest"]==file_hash(cache),"stored positions")
    with np.load(cache,allow_pickle=False)as v:
        starts,t,xy=v["offset"],v["time"],v["xy"]
    require(len(starts)==len(rows)+1 and starts[0]==0 and starts[-1]==len(t)and xy.shape==(len(t),23,2),
            "serialised positions")
    by_key={}
    for d,a,b in zip(rows,starts[:-1],starts[1:],strict=True):
        require(b-a==d["remaining"] and np.all(np.diff(t[a:b])>0),"one time per display")
        by_key[d["id"]]=(t[a:b],xy[a:b])
    return rows,by_key


def run(selected):
    sig=version()
    began=time.monotonic()
    require(file_hash(SOURCE)==PIN,"edition")
    with ZipFile(SOURCE)as z:
        games=tables.read()["groups"]
        require(not selected or set(selected)<={r["game"]for r in games},"unknown game")
        for record in games:
            key=record["game"]
            if selected and key not in selected:continue
            if not paths(key)[0].exists():
                make(z,record,sig)
            rows,series=read(record,sig,True)
            print(key,len(rows),sum(x["conflicts"]for x in rows),sum(x["ready"]for x in rows),
                  round(time.monotonic()-began,2),flush=True)
    require(sig==version()and file_hash(SOURCE)==PIN,"release stable")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--game",action="append",type=int)
    opt=cli.parse_args()
    run(opt.game)

