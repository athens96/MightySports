"""Read the provider's match state only after the baseline decisions exist."""
from __future__ import annotations

import argparse
import mmap
import re
import time

import numpy as np
from common import OUT, CACHE, HERE, guard, save, load, file_hash
import feeds
import field_play as p
from field_play import require

TAG="pitch-status"
LABELS=("active","inactive","unknown")


def version():
    return guard(TAG,[HERE/k for k in ("PITCH_STATUS.md","feeds.py","field_play.py","pitch_status.py","common.py")])


def paths(key):
    return OUT/TAG/(key+".json"), CACHE/TAG/(key+".npz")


def identity(key,rev):
    return dict(key=key,revision=rev,meta=file_hash(feeds.BASE/(key+".json")),data=file_hash(feeds.BASE/(key+".npz")))


def matches():
    return [key for key in p.keys()if key!="M3"]


def columns(array):
    return {k:array[:,i] for i,k in enumerate(("status","possession","height"))}


def summarize(rows):
    q=columns(rows)
    valid=q["status"]>=0
    active=q["status"]==1
    height=q["height"]
    owning=q["possession"]
    require(np.isin(q["status"],[-1.,0.,1.]).all()and np.array_equal(valid,np.isfinite(height))and
            np.all(np.isfinite(owning))and np.all(owning[~valid]==-1)and
            np.isin(owning[valid],[0.,1.,2.]).all(),"match state schema")
    return dict(n=len(rows),active=int(active.sum()),inactive=int((q["status"]==0).sum()),
        unknown=int((~valid).sum()),high=int((active&(height>2)).sum()),negative=int((height<0).sum()),
        low=float(height[valid].min()),peak=float(height[valid].max()),
        home=int((active&(owning==1)).sum()),away=int((active&(owning==2)).sum()),
        neither=int((active&(owning==0)).sum()))


def read_columns(xml,meta,h,truth):
    seek=meta["clocks"][h-1]
    section=("firstHalf","secondHalf")[h-1]
    out=np.tile(np.array([-1.,-1.,np.nan]),(len(truth),1))
    reconstructed=np.full((len(truth),2),np.nan)
    kept=0
    for hit in re.finditer(rb'<FrameSet [^>]+>',xml):
        if b'TeamId="BALL"'not in hit[0]:continue
        head=feeds.xml.fromstring(hit[0][:-1]+b"/>")
        if head.get("GameSection")!=section:continue
        stop=xml.find(b"</FrameSet>",hit.end())
        require(stop>hit.end(),"BALL section")
        area=xml[hit.end():stop]
        def values(name):
            return re.findall(b' '+name+b'="([^"]+)"',area)
        n=area.count(b"<Frame ")
        require(n>0 and area.count(b"/>")==n and all(line.count(b"<Frame ")==1 for line in area.splitlines()
                if line.strip()),"single frame per line")
        slots=values(b"N")
        stamps=values(b"T")
        axes={k:values(k)for k in (b"X",b"Y",b"Z",b"BallPossession",b"BallStatus")}
        require(len(slots)==len(stamps)==n and all(len(x)==n for x in axes.values()),"complete frame attributes")
        t=np.asarray(slots,dtype="i8")-seek["first"]
        require(t[0]>=0 and t[-1]<len(out) and np.all(np.diff(t)>0)and np.all(out[t,0]==-1),"unique frame")
        utc=np.fromiter(map(feeds.iso,stamps),float,count=n)
        require(np.all(np.abs(utc-seek["utc"]-t/25)<.002),"XML timestamps")
        reconstructed[t]=np.asarray([axes[b"X"],axes[b"Y"]],float).T
        out[t]=np.asarray([axes[b"BallStatus"],axes[b"BallPossession"],axes[b"Z"]],float).T
        kept+=n
    valid=np.isfinite(truth).all(axis=-1)
    require(kept==int(valid.sum())and np.array_equal(out[:,0]>=0,valid),"all original samples present")
    xy=reconstructed*([105.,-68.]/np.asarray(meta["pitch"])) +[52.5,34.]
    require(np.allclose(truth,xy,atol=2.e-5,rtol=0,equal_nan=True),"same normalized positions")
    return out


def read(key,rev):
    item,cache=paths(key)
    q=load(item)
    require(q["source"]==identity(key,rev) and q["hash"]==file_hash(cache),"status sources")
    with np.load(cache,allow_pickle=False)as z:
        sections=[z["half"+str(i)]for i in (1,2)]
    require(q["halves"]==[summarize(x)for x in sections],"status counts")
    return q,sections


def run(keys):
    rev=version()
    started=time.monotonic()
    for key in keys:
        require(key in matches(),"DFL high rate")
        feeds.build(key)
        dest,cache=paths(key)
        if not dest.exists():
            source=identity(key,rev)
            meta=load(feeds.BASE/(key+".json"))
            with feeds.inputs(key)[1].open("rb")as f,mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)as xml:
                values={f"half{h}":read_columns(xml,meta,h,p.records(key,h)["reference"][:,0])for h in (1,2)}
            counts=[summarize(rows)for rows in values.values()]
            require(source==identity(key,rev)and version()==rev,"source changed")
            cache.parent.mkdir(exist_ok=True,parents=True)
            tmp=cache.with_suffix(".stage.npz")
            np.savez_compressed(tmp,**values)
            tmp.replace(cache)
            save(dest,dict(source=source,hash=file_hash(cache),halves=counts))
        row,_=read(key,rev)
        print(key,row["halves"],round(time.monotonic()-started,2),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--key",action="append")
    args=cli.parse_args()
    run(args.key or matches())

