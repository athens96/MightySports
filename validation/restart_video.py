"""Check the time-only experiment on real selected film and run the original online wall logic."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import contextmanager
import json
from math import dist
import subprocess
import time
import numpy as np

from common import CACHE,OUT,HERE,SOCCER,guard,file_hash,load,save
from camera_inventory import require
import camera_video as lenses
from camera_video import match,app,ref,src,risk,image,options
import gs_shots
import restart_live as live

TAG="restart-application"
ANNOTATED={"Corner":"corner","Direct free-kick":"restart","Penalty":"penalty","Kick-off":"start"}
CONTROL="Clearance"
MODES={"standard":("app","fallback"),"detail":("app",)}
GATES=("unbroken","scene")
WINDOWS=(500,2000,5000)


def version():
    return guard(TAG,[HERE/n for n in ("RESTART_VIDEO.md","restart_video.py","restart_video.mjs","restart_live.py",
            "gs_shots.py","gs_reference.py","gs_run.py","gs_match.py","gs_source.py","camera_video.py",
            "camera_risk.py","camera_candidates.py","common.py")]+list((SOCCER/"web").glob("*.mjs")))


def file(mode):return OUT/TAG/(mode+".json")


def signature(mode,key,part):
    values=dict(game=file_hash(ref.path(key)),predictions=file_hash(app.path(mode,key)),part=part)
    if "fallback"in MODES[mode]:
        kind="film-"+part
        values.update(candidates=file_hash(options.path(kind,key)),image=file_hash(image.path(kind,key)),
                      model=file_hash(risk.TRAIN),settings=file_hash(risk.TUNE))
    return values


def header(mode):
    return dict(code=version(),mode=mode,read=app.version(),compare=ref.version(),opt=options.version(),
               camera=lenses.version(),photo=image.version(),live=live.version(),label=gs_shots.revision())


def nearest(frame):
    if not valid(frame):return None
    choices=sorted((dist(p[-2:],frame["b"][-2:]),p[0])for p in frame["p"]if len(p)==9 and p[2]!="ref")
    if choices and choices[0][0]<=3.5 and (len(choices)==1 or choices[1][0]-choices[0][0]>=.25):
        return choices[0][1]
    return None


def valid(f):
    return bool(f["state"]=="play"and f["map"]and len(f["b"])==6 and f["b"][3]!="air")


@contextmanager
def engine():
    with subprocess.Popen(["node",HERE/"restart_video.mjs",SOCCER/"web"],text=True,encoding="utf8",
                       stdin=subprocess.PIPE,stdout=subprocess.PIPE)as job:
        def get(key,fps,frames):
            rows=[[f,nearest(f)]for f in frames]
            query=dict(key=key,fps=fps,rows=rows)
            job.stdin.write(json.dumps(query,separators=(",",":"),allow_nan=False)+"\n")
            job.stdin.flush()
            v=json.loads(job.stdout.readline())
            require(key==v["key"]and len(v["answers"])==len(frames),"all wall observations")
            for f,pair in zip(frames,v["answers"],strict=True):
                require(len(pair)==2,"wall alternatives")
                valid_ids={p[0]for p in f["p"]if len(p)==9 and p[2]=="player"}
                for members in pair:
                    require(not members or len(set(members))==len(members)>=3 and set(members)<=valid_ids,"tracked wall")
            return v["answers"]
        try:yield get
        finally:
            job.stdin.close()
            if job.wait(timeout=60):raise RuntimeError("wall process")


def scan(frames,stamps,hz):
    points=np.asarray([f["b"][4:]if valid(f)else [np.nan,np.nan] for f in frames],dtype=float)
    mm=[tuple(round(float(v)*1000)for v in point)if ok else None
        for point,ok in zip(points,np.isfinite(points).all(axis=1),strict=True)]
    out=[]
    for n,point in enumerate(mm):
        if n<hz or point is None:continue
        gap=not any(t is not None for t in mm[n-hz:n])
        same=n>hz and mm[n-1]is not None and all(t==mm[n-1]for t in mm[n-hz-1:n])
        if not (gap or (same and sum((x-y)**2 for x,y in zip(point,mm[n-1],strict=True))>=10000)):continue
        past=frames[n-hz-int(not gap):n+1]
        stable=all(q["state"]=="play"and q["scene"]==frames[n]["scene"]for q in past)
        out.append((n,live.location([x/1000 for x in point]),gap,stable))
    if hz==10:
        alt=live.detect(stamps,points[:,None,:],hz)
        require([(s.tick,s.kind,s.absent)for s in alt]==[r[:3]for r in out],"same continuous position rule")
    return out


def forecast(key,run,mode,proposals,predict):
    hz=app.MODES[mode]
    stamps=np.array([j*40 for j,*_ in run["rows"]],dtype="i8")
    observed=[r[-1]for r in run["rows"]]
    outcomes={}
    for model in MODES[mode]:
        frames=observed if model=="app"else [
             lenses.relocate(f,proposals[index]["gate"],"fallback")for index,_,_,f in run["rows"]]
        walls=predict(key,hz,frames)
        flags=scan(frames,stamps,hz)
        j=len(frames)//2
        require(scan(frames[:j],stamps[:j],hz)==[q for q in flags if q[0]<j],"no future clocks")
        outcomes[model]=dict(frames=frames,walls=walls,flags=flags)
    return stamps,outcomes


def evaluate(stamps,output,film,anchor):
    centre=round(1000*anchor["anchor"])
    kind=ANNOTATED.get(anchor["action"])
    require(kind is None or anchor["shown"],"restart label visible")
    target="clear"if anchor["action"]==CONTROL else kind or "else"
    truth=[bool(match.ball(f)["ballHit"])for f in film]
    require(len(truth)==len(stamps)and all(f.number*40==t for f,t in zip(film,stamps,strict=True)),"same images")
    scores=[]
    for arm,p in output.items():
        walls=p["walls"]
        frames=p["frames"]
        for gate in GATES:
            signals=[(j,rule,gap)for j,rule,gap,steady in p["flags"]if steady or gate=="unbroken"]
            for window in WINDOWS:
                close=[(j,rule,gap)for j,rule,gap in signals if abs(stamps[j]-centre)<=window]
                inside=[i for i,x in enumerate(stamps)if abs(x-centre)<=window]
                before=[i for i in inside if stamps[i]<=centre]
                stats=Counter()
                for suffix,z in (("",0),("Near",1)):
                    stats["wall"+suffix]=int(any(walls[i][z]for i in inside))
                    stats["prior"+suffix]=int(any(walls[i][z]for i in before))
                    stats["anywhere"+suffix]=sum(bool(v[z])for v in walls)
                scores.append(dict(arm=arm,gate=gate,window=window,n=1,label=target,
                    sham=int(abs(centre-6500)<=window),examined=len(stamps),clock=len(inside),
                    hasScreen=sum(bool(frames[i]["b"])for i in inside),ground=sum(valid(frames[i])for i in inside),
                    ball=sum(truth[i]for i in inside),groundHit=sum(truth[i]and valid(frames[i])for i in inside),
                    signals=len(signals),returned=sum(int(gap)for _,_,gap in signals),
                    near=len(close),time=int(bool(close)),kind=int(any(k==kind for _,k,_ in close)),
                    hit=int(any(truth[i]for i,_,_ in close)),joint=int(any(truth[i]and k==kind for i,k,_ in close)),
                    **stats))
    return scores



def read(mode):
    report=load(file(mode))
    require(report["signature"]==header(mode) and len(report["clips"])==164,"broadcast timing run")
    counts=Counter()
    for key,v in report["clips"].items():
        require(v["input"]==signature(mode,key,v["part"])and
                len(v["rows"])==len(MODES[mode])*len(WINDOWS)*len(GATES),"all broadcast arms")
        counts[v["rows"][0]["label"]]+=1
        for q in v["rows"]:
            require(q["joint"]<=min(q["hit"],q["kind"])<=max(q["hit"],q["kind"])<=q["time"]<=q["n"]and
                q["prior"]<=q["wall"]<=q["anywhere"] and q["priorNear"]<=q["wallNear"]<=q["anywhereNear"]and
                q["groundHit"]<=q["ground"]<=q["hasScreen"]<=q["clock"]<=q["examined"],"window count bounds")
    require(counts=={"start":15,"corner":17,"restart":16,"penalty":1,"clear":18,"else":97},"broadcast population")
    return report["clips"]


def run(mode):
    if file(mode).exists():
        read(mode)
        return
    stamp=header(mode)
    shots=gs_shots.data(mode,stamp["label"])
    values={}
    started=time.monotonic()
    calibration="fallback"in MODES[mode]
    if calibration:
        device=load(risk.TUNE)["source"]["signature"]["device"]
        require(device in ("cpu","mps"),"same fitted device")
        cutoff=risk.chosen(device)
        forest=risk.reader(device)
    with engine()as predict:
        for part in src.SPLITS:
            group="film-"+part
            if calibration:cfg=forest,device,image.signature(group,device,stamp["photo"]),stamp["opt"]
            for key in image.pieces(group):
                sig=signature(mode,key,part)
                raw=app.read(mode,key,part,stamp["read"])
                surfaces=lenses.calibrations(key,part,raw,cfg,cutoff)if calibration else None
                stamps,output=forecast(key,raw,mode,surfaces,predict)
                game=ref.read(key,part,stamp["compare"])
                anchor=gs_shots.label(game)
                require(all(shots[key][k]==v for k,v in anchor.items()),"unchanged anchor")
                scores=evaluate(stamps,output,match.align(game,raw),anchor)
                values[key]=dict(input=sig,part=part,game=anchor["game"],rows=scores)
                if len(values)%20==0:print(mode,len(values),round(time.monotonic()-started,1),flush=True)
    require(stamp==header(mode),"same programs at completion")
    save(file(mode),dict(signature=stamp,clips=values))
    read(mode)
    print("done",mode,len(values),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",choices=MODES,action="append")
    for k in cli.parse_args().mode or MODES:run(k)

