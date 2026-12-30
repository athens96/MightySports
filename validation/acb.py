"""Replay ACB tracking via the unmodified basketball engine without any action labels."""
from __future__ import annotations
import argparse
import time
from collections import Counter
import numpy as np

from acb_source import TRACK, DIRECTIONS, FT, HZ, fixtures
from common import CACHE, HERE, STUDIO, load, save, guard, file_hash
from nba import REACH, MARGIN, MAX_Z, court_session

PRED=CACHE/"acb"
CELLS={"full25":(25,False), "seen25":(25,True),"full10":(10,False),"seen10":(10,True)}


def replay_grid(t,hz):
    if hz==HZ:
        return np.ones(len(t),bool)
    assert hz==10
    # First 25-Hz tick in each tenth of a second, relative to frame zero.
    return np.isin(t[:,0].astype(int)%5,[0,3])


def stretches(t,b):
    # A missing raw frame / quarter change / untracked row hard-resets the state.
    active=b[:,3]>=0
    gap=(np.diff(t[:,0])!=1)|(np.diff(t[:,1])!=0)
    begin=np.flatnonzero(active & np.r_[True,gap|~active[:-1]])
    end=np.flatnonzero(active & np.r_[gap|~active[1:],True])+1
    yield from zip(begin,end,strict=True)


def positions(p,b,seen):
    players=p.copy()
    balls=b.copy()
    for rows,k in ((players,1),(balls,0)):
        rows[...,k]=(14+FT*rows[...,k]).round(5)
        rows[...,k+1]=(7.5-FT*rows[...,k+1]).round(5)
    usable=(players[:,:,0]>0)&((players[:,:,3]>0)if seen else True)
    d=np.hypot(players[:,:,1]-balls[:,0,None], players[:,:,2]-balls[:,1,None])
    d[~usable]=np.inf
    top=np.partition(d,1,axis=1)
    ok=(np.sum(usable,axis=1)>=2)&(balls[:,2]>=0)&(balls[:,2]<=MAX_Z)&(top[:,0]<=REACH)
    ok &= top[:,1]>=top[:,0]+MARGIN
    nearest=players[np.arange(len(p)),np.argmin(d,axis=1),0]
    contacts=np.where(ok,nearest,0).astype(int)
    players[~usable]=0
    return players,balls,contacts


def make_frames(period,t,p,b,contacts):
    frames=[]
    for tick,rows,(x,y,z,_,_),c in zip(t[:,0].tolist(),p.tolist(),b.tolist(),contacts.tolist(),strict=True):
        players=[dict(id=str(int(j)),side="A"if slot<5 else"B",x=a,y=d,q=1)
                 for slot,(j,a,d,_)in enumerate(rows)if j]
        ball=dict(x=x,y=y,z=z,q=1,source="coordinates",u=max(0,min(1,x/28)),v=max(0,min(1,y/15)),w=.24/28,h=.24/15)
        contact=dict(id=str(c),q=.90,evidence="reach")if c else None
        frames.append(dict(t=int(tick)/HZ,scene=period,status="play",players=players,
                           ball=ball,rims=[],contact=contact))
    return frames


def run_game(execute,name,arrays,sides,cell):
    hz,seen=CELLS[cell]
    t,p,b=arrays
    events=[]
    grid=replay_grid(t,hz)
    counts=Counter()
    controls=np.zeros(len(t),np.int64)
    contact_id=np.zeros(len(t),np.int64)
    for L,R in stretches(t,b):
        ix=np.flatnonzero(grid[L:R])+L
        if not len(ix):
            continue
        period=int(t[ix[0],1])
        attack=sides[str(period)]
        a,v,c=positions(p[ix],b[ix],seen)
        frames=make_frames(period,t[ix],a,v,c)
        req=dict(name=f"{name}:{L}",sport="basketball",config=dict(attack=attack,fps=hz),frames=frames,edits=[])
        res=execute(req)
        assert len(res["control"])==len(frames)
        controls[ix]=[int(x or 0)for x in res["control"]]
        contact_id[ix]=c
        assert np.all((controls[ix]==0)|(controls[ix]==c))
        ticks={f["t"]for f in frames}
        for r in res["actions"]:
            assert r["scene"]==period and r["known"]in ticks and r["t"]in ticks and r["known"]>=r["t"]
            if 'received'in r:
                assert r["received"]in ticks and r["t"]<=r["received"]<=r["known"]
            events.append(r)
        counts["players"]+=int((a[:,:,0]>0).sum())
        counts["tracked"]+=len(ix)
        counts["sections"]+=1
    assert counts["tracked"]==np.count_nonzero(grid&(b[:,3]>=0))
    counts.update(ticks=int(grid.sum()),controls=int(np.count_nonzero(controls)),
                  contacts=int(np.count_nonzero(contact_id)))
    return dict(stats=dict(counts),types=dict(Counter(e["kind"]for e in events)),events=events),controls,contact_id


def run(cells,limit):
    files=[*(STUDIO/"web").glob("court-*.mjs"),STUDIO/"web/court-geometry.json"]
    version=guard("acb",[HERE/x for x in ("acb.py","acb_source.py","nba.py","court_runner.mjs","ACB.md")]+files)
    start=time.monotonic()
    with court_session()as execute:
        for k in list(fixtures())[:limit]:
            f=TRACK/f"{k}.npz"
            sides=load(DIRECTIONS/f"{k}.json")
            digest=file_hash(f)
            data=None
            for cell in cells:
                dst=PRED/cell/f"{k}.json"
                aux=dst.with_suffix(".npz")
                if dst.exists():
                    q=load(dst)
                    assert q["source"]==digest and q["sides"]==sides and q["version"]==version
                    assert q["controlHash"]==file_hash(aux)
                    continue
                if data is None:
                    with np.load(f)as study:
                        data=study["t"],study["p"],study["b"]
                print("start",k,cell,flush=True)
                report,u,contact=run_game(execute,f"{k}:{cell}",data,sides,cell)
                dst.parent.mkdir(parents=True,exist_ok=True)
                tmp=aux.with_suffix(".tmp.npz")
                np.savez_compressed(tmp,control=u,contact=contact)
                tmp.replace(aux)
                save(dst,dict(game=k,cell=cell,source=digest,controlHash=file_hash(aux),
                              sides=sides,version=version,**report))
                print("done",k,cell,report["stats"],report["types"],round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--limit",type=int)
    ap.add_argument("--cells",nargs="+",choices=tuple(CELLS),default=list(CELLS))
    args=ap.parse_args()
    run(args.cells,args.limit)
