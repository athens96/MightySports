"""Full DFL intervals. The inference process never reads labels, ball states or shirt numbers."""
from __future__ import annotations
from contextlib import contextmanager
import json
import subprocess
import time

import numpy as np
import feeds

from common import CACHE,HERE,OUT,SOCCER,guard,save,load,file_hash
from coordinate_match import identified
from football.possession import contact_radius
from field_play import require

TAG="wall-history"
BATCH=512
MODES=("strict","loose","wide")
RADII=(contact_radius(10),1.8,3.5)
WEB=SOCCER/"web"


def version():
    return guard(TAG,[HERE/f for f in ("WALL_EXTERNAL.md","wall_stream.py","wall_stream.mjs","feeds.py","field_play.py","common.py")]+
          [SOCCER/"tools"/"coordinate_match.py",SOCCER/"src"/"football"/"possession.py"]+list(WEB.glob("*.mjs")))


def paths(key):
    return OUT/TAG/(key+".json"),CACHE/TAG/(key+".npz")


def inputs(key):
    return feeds.BASE/(key+".json"),feeds.BASE/(key+".npz")


def signature(key,rev):
    return dict(key=key,code=rev,positions=[file_hash(f)for f in inputs(key)])


def games():
    keys=[q for q in feeds.games()if feeds.source(q)=="dfl"]
    require(len(keys)==7,"seven DFL games")
    return keys


@contextmanager
def engine():
    with subprocess.Popen(["node",HERE/"wall_stream.mjs",WEB],stdin=subprocess.PIPE,
                   stdout=subprocess.PIPE,text=True,encoding="utf8")as child:
        def call(key,samples,skip):
            child.stdin.write(json.dumps(dict(key=key,samples=samples,skip=skip),
                            allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            payload=json.loads(child.stdout.readline())
            n=len(samples)-skip
            require(key==payload["key"]and n>=1 and 3<=payload["verified"]<=9,"hold control")
            v=np.asarray(payload["readings"])
            require(v.shape==(3,n,2)and v.dtype.kind in "ui" and np.all((v==0)|((v>=3)&(v<=11)))and
               np.all((v[...,0]==0)|(v[...,1]==v[...,0])),"displayed membership counts")
            return v.astype("u1"),int(payload["verified"])
        try:yield call
        finally:
            child.stdin.close()
            if child.wait(timeout=45):raise RuntimeError("wall display engine")


def grid(n):
    require(n>0,"nonempty half")
    tick=np.arange((n-1)*2//5+1,dtype="i8")
    index=tick*5//2
    require(index[0]==0 and index[-1]<n and np.array_equal(tick*100-index*40,(tick%2)*20),"causal 25 to 10Hz")
    return index


def eligible(p):
    return np.isfinite(p).all(axis=-1)&(p[...,0]>=0)&(p[...,0]<=105)&(p[...,1]>=0)&(p[...,1]<=68)


def choices(points,valid):
    # Compute the nearest and second-nearest player on the same numeric precision as the program.
    d=np.linalg.norm(points[:,1:]-points[:,0:1],axis=-1)
    allowed=valid[:,1:]&valid[:,0:1]
    values=np.where(allowed,d,1e6)
    ix=values.argmin(axis=1)
    closest=np.partition(values,1,axis=1)[:,:2]
    gap=closest[:,1]-closest[:,0]
    return np.where((closest[:,:1]<=np.array(RADII)[None,:])&(gap[:,None]>=.25),ix[:,None]+1,0)


def prepare(samples,side,begin):
    keep=eligible(samples)
    ids=choices(samples,keep)
    entered=[]
    checked=0
    for j,(xy,mask,candidates)in enumerate(zip(samples,keep,ids,strict=True)):
        p=[[k,int(side[k]),float(xy[k,0]),float(xy[k,1])]for k in (np.flatnonzero(mask[1:])+1).tolist()]
        ball=xy[0].tolist()if mask[0]else None
        owners=[n or None for n in candidates.tolist()]
        if j in (0,len(samples)//2,len(samples)-1):
            actual=[[a,None,None,None,None,None,None,x,y]for a,t,x,y in p]
            require([identified(actual,ball,r,margin=.25)for r in RADII]==owners,"same proximity rule")
            checked+=1
        entered.append([begin+j,p,ball,owners])
    return entered,checked


def half_input(meta,positions,run):
    idx=grid(len(positions))
    tags=np.array([-1]+[int(p["side"]=="A")for p in meta["players"]])
    require(len(tags)==positions.shape[1]and positions.shape[-1]==2,"same team slots")
    total=np.zeros((3,len(idx),2),dtype="u1")
    matches=checks=0
    for begin in range(0,len(idx),BATCH):
        end=min(begin+BATCH,len(idx))
        start=max(0,begin-22)
        q,n=prepare(positions[idx[start:end]].astype("f8"),tags,start)
        response,m=run(begin,q,begin-start)
        total[:,begin:end]=response
        matches+=n
        checks+=m
    return total,matches,checks


def read(key,rev):
    receipt,cache=paths(key)
    q=load(receipt)
    require(q["signature"]==signature(key,rev)and file_hash(cache)==q["digest"],"same continuous data")
    with np.load(cache,allow_pickle=False)as f:
        seq=[f["p"+str(i)]for i in range(1,3)]
    require(q["ticks"]==[x.shape[1]for x in seq]and
            all(x.shape[0]==3 and x.shape[2]==2 and x.dtype==np.uint8 for x in seq),"both halves")
    return q,seq


def analyze(key,rev,run):
    meta_path,source=inputs(key)
    meta=load(meta_path)
    receipt,cache=paths(key)
    sig=signature(key,rev)
    require(meta["rate"]==25 and meta["key"]==key and meta["source"]=="dfl"and
            meta["adapter"]==file_hash(HERE/"feeds.py"),"only checked DFL files")
    total=[]
    verified=owners=0
    with np.load(source,allow_pickle=False)as f:
        period,positions=f["period"],f["xy"]
        for h in (1,2):
            pos=positions[period==h]
            require(len(pos)==meta["halves"][h-1],"interval length")
            data,a,b=half_input(meta,pos,run)
            owners+=a
            verified+=b
            total.append(data)
    require(sig==signature(key,rev),"unchanged game")
    cache.parent.mkdir(exist_ok=True,parents=True)
    part=cache.with_suffix(".work.npz")
    np.savez_compressed(part,p1=total[0],p2=total[1])
    part.replace(cache)
    save(receipt,dict(signature=sig,digest=file_hash(cache),ticks=[x.shape[1]for x in total],
             owners=owners,verified=verified))


def run():
    start=time.monotonic()
    rev=version()
    with engine()as apply:
        for key in games():
            if not paths(key)[0].exists():analyze(key,rev,apply)
            outcome,halves=read(key,rev)
            print(key,sum(outcome["ticks"]),np.count_nonzero(np.concatenate(halves,axis=1),axis=1).tolist(),
                 round(time.monotonic()-start,1),flush=True)
    require(rev==version(),"check code")


if __name__=="__main__":run()
