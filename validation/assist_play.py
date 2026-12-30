"""Corpus-wide production basketball pass replay, independent of event and shot labels."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import subprocess
import time

import numpy as np

from common import HERE, STUDIO, OUT, guard, load, save
import assist_tracks as tracks
from assist_tracks import require

TAG="assist-history"
RUNNER=HERE/"assist_runner.mjs"
RATES=(25,10)


def version():
    return guard(TAG,[HERE/"assist_play.py",RUNNER,HERE/"ASSIST.md",
                      *sorted((STUDIO/"web").glob("court-*.mjs")),STUDIO/"web/court-geometry.json"])


def target(key,hz):
    require(hz in RATES,"tracking rate")
    tracks.target(key)
    return OUT/TAG/str(hz)/(key+".json")


def scenes(ticks):
    delta=np.diff(ticks["stamp"])
    error=np.diff(ticks["clock"])+delta
    valid=ticks["available"]
    same=(valid[:-1]&valid[1:]&(np.diff(ticks["period"])==0)&(delta<=550)&(np.abs(error)<=250))
    return np.cumsum(np.r_[True,~same],dtype=np.int32)


def sample(ticks,hz):
    require(hz in RATES,"sample rate")
    ids=np.flatnonzero(ticks["available"])
    if hz==10:
        slots=(ticks["stamp"][ids]-ticks["stamp"][0])//100
        ids=ids[np.r_[True,np.diff(slots)>0]] if len(slots)else ids
    return ids


def attack(ticks):
    x=ticks["player"][:,:,0]
    a=ticks["team"]==1
    b=ticks["team"]==2
    ok=ticks["available"]&(a.sum(axis=1)==5)&(b.sum(axis=1)==5)
    out=[]
    signs=np.zeros(len(ticks),dtype=np.int8)
    for p in np.unique(ticks["period"][ticks["available"]]):
        group=ticks["period"]==p
        ids=ok&group
        diff=(x[ids[:,None]&b].mean()-x[ids[:,None]&a].mean()) if ids.any() else 0.
        sign=int(np.sign(diff))
        signs[group]=sign
        out.append(dict(q=int(p),complete=int(ids.sum()),diff=round(float(diff),6),sign=sign))
    return signs,out


def matrix(ticks,hz):
    scene=scenes(ticks)
    idx=sample(ticks,hz)
    sign,periods=attack(ticks)
    m=np.zeros((len(idx),36),dtype="<f8")
    m[:,0]=ticks["stamp"][idx]-ticks["stamp"][0]
    m[:,1]=scene[idx]
    m[:,2]=sign[idx]
    m[:,3:6]=ticks["ball"][idx]
    m[:,3:5]=np.round(m[:,3:5]*[28,15]/[94,50],5)
    m[:,6::3]=ticks["ids"][idx]*np.where(ticks["team"][idx]==1,1,-1)
    m[:,7::3]=np.round(ticks["player"][idx,:,0]*28/94,5)
    m[:,8::3]=np.round(ticks["player"][idx,:,1]*15/50,5)
    return m,periods


def execute(m,*options):
    proc=subprocess.run(["node",str(RUNNER),*options],input=m.tobytes(),stdout=subprocess.PIPE,check=True,timeout=90)
    r=json.loads(proc.stdout)
    if not r.get("log"):
        r.pop("log",None)
    require(0<=r["controls"]<=r["contacts"]<=r["frames"]==len(m),"history observations")
    kinds=Counter(e["kind"]for e in r["rows"])
    require(all(kinds[q]==r["counts"].get(q,0)for q in ("pass","change","gap")),"history counters")
    prev=-1
    valid={int(w):int(s)for w,s in m[:,:2]}
    for e in r["rows"]:
        require(e["release"]<e["arrival"]<=e["known"] and prev<=e["known"] and
                all(valid[e[x]]==e["scene"]for x in ("release","arrival","known")),"event times")
        for z in ("choice","early"):
            a=e.get(z)
            if a:
                require(len(a)==9 and len(set(a[1:5]))==4 and set(a[5:])<=set(a[1:5])
                        and valid[a[0]]==e["scene"] and (a[0]==e["release"]if z=="choice"else
                        e["release"]-560<=a[0]<=e["release"]-400),"option frame")
        prev=e["known"]
    return r


def read(key,hz,stamp,code):
    p=load(target(key,hz))
    require(p["key"]==key and p["hz"]==hz and p["payload"]==stamp and p["code"]==code,
            "stale replay")
    return p


def run(only):
    version_in=tracks.version()
    code=version()
    start=time.monotonic()
    series=only or tracks.games()
    for i,key in enumerate(series,1):
        if all(target(key,hz).exists()for hz in RATES):
            prev=tracks.read(key,version_in,False)
            for hz in RATES:
                read(key,hz,prev["payload"],code)
            continue
        q,t=tracks.read(key,version_in)
        for hz in RATES:
            if target(key,hz).exists():
                read(key,hz,q["payload"],code)
                continue
            m,periods=matrix(t,hz)
            result=execute(m)
            save(target(key,hz),dict(key=key,payload=q["payload"],code=code,hz=hz,
                                    origin=int(t["stamp"][0]),periods=periods,**result))
            if i%10==0 or i<=5:
                print(i,key,hz,len(m),result["counts"].get("pass",0),round(time.monotonic()-start,2),flush=True)
    print("done",len(series),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("games",nargs="*")
    run(cli.parse_args().games)

