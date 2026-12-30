"""Receive the same sampled records at the application's nominal screen-share update spacing."""
from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import tempfile
import time

import numpy as np

from common import CACHE, HERE, OUT, guard, load, save, file_hash, ratio
import field_metrics as metric
import field_play as p
from field_play import HALVES, SPEEDS, require

TAG="follow-timing"
MODES=("latest","half","full","bound","extra","long")


def version():
    application=(p.WEB/"app.mjs").read_text()
    controls=(p.WEB/"tactics-board.mjs").read_text()
    require("setTimeout(poll, sharing ? 320 : 1050)"in application and
          "timeNow = record.frames.at(-1).t"in application and "options.smooth = true"in controls,
          "check current display policy")
    return guard(TAG,[HERE/k for k in ("FOLLOW_CLOCK.md","MOTION_SCORE.md","clock_follow.py",
                  "clock_follow.mjs","field_play.py","field_play.mjs","field_metrics.py","common.py")]+
                  list(p.WEB.glob("*.mjs")))


def waits(hz):
    require(hz in SPEEDS,"sample rate")
    limit=7+(5 if hz==5 else 3)-1
    return [0,4,8,limit,limit+2,16]


def signature(key,hz,half,code):
    return dict(code=code,input=file_hash(p.receipt(key,hz,half)),game=key,hz=hz,half=half)


def path(key,hz,half):
    return OUT/TAG/(p.name(key,hz,half)+".json")


def timeline(t,hz):
    slots=p.select(t,hz)
    latest=slots[np.searchsorted(slots,np.arange(len(t)),side="right")-1]
    take=np.arange(25,len(t)-16,dtype=np.int32)
    result={}
    for name,n in zip(MODES,waits(hz),strict=True):
        wall=take+n
        shifts=[]
        for phase in range(8):
            poll=wall-(wall-phase)%8
            until=latest[poll]
            used=np.minimum(take,until)
            require((used<=take).all() and (until<=poll).all() and (np.diff(used)>=0).all(),
                    "causal follow clock")
            shifts.append(int((used<take).sum()))
            if phase==0:
                shown=used
        gap=take-shown
        jumps=np.diff(shown)
        if name in ("bound","extra","long"):
            require(not any(shifts),"scheduled limit insufficient")
        require(shifts[0]==int((gap>0).sum()),"first phase")
        summary=dict(ticks=len(take),waitMS=n*40,short=shifts[0],ageMS=int((gap+n).sum()*40),
            maxMS=int((gap.max()+n)*40),unchanged=int((jumps==0).sum()),skip=int((jumps>1).sum()),
            intervals=len(jumps),worstJumpMS=int(jumps.max()*40),phases=shifts)
        result[name]=dict(summary=summary,target=take,wall=wall,actual=shown)
    return result


def compute(work,data,clock,hz,half,edge):
    # Keep the exact same record format and reading functions as in the 25 Hz evaluation.
    prefix=(HERE/"field_play.mjs").read_text().split("const probes=new Map()")[0]
    require("function advance(" in prefix and "openSync(destination" not in prefix,"common code")
    driver=work/"follow.mjs"
    driver.write_text(prefix+"\n"+(HERE/"clock_follow.mjs").read_text())
    frames=work/"pred"
    ticks=data["clock"]
    save(work/"meta.json",dict(fps=hz,half=half,slots=data["slots"],waits=waits(hz)))
    selected=p.select(ticks,hz)
    selected.tofile(work/"selected")
    ticks.tofile(work/"clock")
    np.round(data["reference"][selected].astype("<f8"),3).tofile(work/"input")
    proc=subprocess.run(["node",driver,p.WEB,work,frames],text=True,stdout=subprocess.PIPE,check=True)
    info=json.loads(proc.stdout)
    n=len(ticks)-41
    require(info==dict(targets=n,waits=waits(hz),checks=9),"runner receipts")
    shape=(n,len(MODES),len(data["slots"]),4)
    require(frames.stat().st_size==int(np.prod(shape))*4,"position bytes")
    used=np.fromfile(work/"used",dtype="<i4").reshape(n,len(MODES))
    values=np.memmap(frames,mode="r",dtype="<f4",shape=shape)
    for j,name in enumerate(MODES):
        within=clock[name]["actual"]
        require(np.array_equal(used[:,j],within),"playhead alignment")
        if j==0:
            require(np.array_equal(values[:,j],edge[within]),"poll and direct edge disagree")
    for lower in range(0,n,8192):
        z=values[lower:lower+8192]
        require(np.isfinite(z).all() and (z[:,:,:,2]>=0).all() and (z[:,:,:,2]<=1).all(),"display output")
    return info,values


def comparison(points,truth,direct,later,speed):
    q=points[...,:2].astype("f8")
    shown=points[...,2]>0
    target=truth[direct].astype("f8")
    wall=truth[later].astype("f8")
    y=metric.valid(target)
    live=metric.valid(wall)
    ok=shown&y
    current=shown&live
    shared=ok&current
    x=metric.length(q-target)
    d=metric.length(q-wall)
    stats=dict(shown=int(shown.sum()),eligible=int(y.sum()),observed=int(ok.sum()),sumError=float(x[ok].sum()),
         within25=int((ok&(x<=.25)).sum()),within100=int((ok&(x<=1.)).sum()),
         now=int(live.sum()),present=int(current.sum()),nowError=float(d[current].sum()),
         now25=int((current&(d<=.25)).sum()),now100=int((current&(d<=1.)).sum()),shared=int(shared.sum()),
         targetBoth=float(x[shared].sum()),wallBoth=float(d[shared].sum()))
    nearby=y[1:]&y[:-1]
    fast=np.zeros_like(y)
    fast[1:]=nearby&(metric.length(np.diff(target,axis=0))*25.>=speed)
    motion=metric.movement(target,dict(adjacent=np.r_[y[:1]&False,nearby],fast=fast),
                       dict(display=shown,positions=q))
    return dict(**stats,**motion)


def evaluate(data,hz,half,edge):
    clocks=timeline(data["clock"],hz)
    result={}
    with tempfile.TemporaryDirectory(dir=CACHE)as tmp:
        info,all_values=compute(Path(tmp),data,clocks,hz,half,edge)
        for j,name in enumerate(MODES):
            tick=clocks[name]
            estimates={}
            for k,col,speed in (("person",slice(1,None),4.),("ball",slice(0,1),12.)):
                estimates[k]=comparison(all_values[:,j,col],data["reference"][:,col],tick["target"],tick["wall"],speed)
            result[name]=dict(clock=tick["summary"],**estimates)
        del all_values
    return dict(half=half,hz=hz,checks=info["checks"],modes=result)


def validate(d):
    reference=None
    for (name,q),wait in zip(d["modes"].items(),waits(d["hz"]),strict=True):
        c=q["clock"]
        require(c["waitMS"]==40*wait and c["intervals"]+1==c["ticks"] and c["short"]==c["phases"][0]
          and c["ageMS"]>=c["waitMS"]*c["ticks"] and c["maxMS"]>=c["waitMS"],"clock metrics")
        if name in ("bound","extra","long"):
            require(c["short"]==c["skip"]==c["unchanged"]==max(c["phases"])==0 and c["maxMS"]==40*wait,
                    "incomplete scheduled display")
        current=[q[k]["eligible"]for k in metric.TARGETS]
        require(reference is None or current==reference,"targets")
        reference=current
        for k in metric.TARGETS:
            m=q[k]
            require(m["shared"]<=min(m["observed"],m["present"]) and
                    m["within25"]<=m["within100"]<=m["observed"]<=m["eligible"] and
                    m["now25"]<=m["now100"]<=m["present"]<=m["now"],"position counts")
            if not wait:
                require(m["sumError"]==m["nowError"]==m["targetBoth"]==m["wallBoth"] and
                    m["shared"]==m["present"]==m["observed"],"live and target at delay zero")
    return d


def read(key,hz,half,code):
    data=load(path(key,hz,half))
    require(data["identity"]==signature(key,hz,half,code),"follow version")
    return validate(data)


def run(games):
    rev=version()
    source=p.version()
    begin=time.monotonic()
    for key in games:
        require(key in p.keys(),"game key")
        sig=p.identity(key,source)
        for half in HALVES:
            data=p.records(key,half)
            for hz in SPEEDS:
                dest=path(key,hz,half)
                if not dest.exists():
                    stamp=signature(key,hz,half,rev)
                    _,x=p.read(key,hz,half,data,sig)
                    values=evaluate(data,hz,half,x[:,p.ARMS.index("edge")])
                    rec=dict(identity=stamp,key=key,**values)
                    validate(rec)
                    require(stamp==signature(key,hz,half,rev),"inputs changed")
                    save(dest,rec)
                saved=read(key,hz,half,rev)
                print(key,half,hz,saved["modes"]["latest"]["clock"]["ticks"],round(time.monotonic()-begin,2),flush=True)
        require(sig==p.identity(key,source) and rev==version() and source==p.version(),"program changed")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--key",action="append")
    opts=parser.parse_args()
    run(opts.key or p.keys())
