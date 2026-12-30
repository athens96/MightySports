"""Paired interventions restricted to unmeasured reception distance and newly added long passes."""
from __future__ import annotations
from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import OUT,CACHE,HERE,SOCCER,guard,load,save,file_hash
from delivery_display import playback,board,span,variants,change,grid,require

TAG="receiver-evidence"
REPORT=OUT/TAG/"episodes.json"
COVERAGE=(0,1,9,11)
FLAGS=("original","experimental")


def version():
    return dict(curve=change.version(),baseline=file_hash(change.REPORT),code=guard(TAG,[HERE/f for f in
       ("DELIVERY_RECEIVER.md","delivery_receiver.py","delivery_receiver.mjs","delivery_curve.py",
        "delivery_inputs.py","common.py","camera_inventory.py")]+[SOCCER/"web/tactics.mjs"]))


def path(key,seen,method):
    return CACHE/TAG/(grid.tag(key,seen)+"-"+method+".json")


def signature(key,seen,method,v):
    return dict(data=file_hash(change.path(key,seen,method)),code=v,
       current=change.signature(key,seen,method,v["curve"]))


def evaluate(meta,frames,events,reference):
    responses=[]
    checks=0
    for scene,chunk in groupby(frames,lambda q:q["scene"]):
        actions=[e for e in events if e["scene"]==scene]
        record=playback.record(meta,10,list(chunk),actions)
        with tempfile.TemporaryFile(dir=CACHE)as stream:
            stream.write(json.dumps(record,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
            stream.seek(0)
            content=subprocess.check_output(["node",str(HERE/"delivery_receiver.mjs"),str(SOCCER/"web")],
                             stdin=stream,timeout=600)
            result=json.loads(content)
        require(result["checks"]==(len(result["results"])+24)//25 and result["names"]==reference["names"],
          "known menu and prefix tests")
        checks+=result["checks"]
        responses.extend(result["results"])
    require(checks==reference["checks"],"same sample count")
    probes=[]
    for old,latest in zip(reference["answers"],responses,strict=True):
        require(all(latest[k]==old[k]for k in ("id","seen","route")),"complete original response")
        require(all(len(latest[k])==len(COVERAGE)for k in FLAGS),"distance interventions")
        probes.append({k:v for k,v in latest.items()if k not in ("seen","route")})
    return dict(probes=probes,checks=checks)


def events_for(key,seen,method,v):
    prior=change.read(key,seen,method,v["curve"])
    if method=="native":events=load(playback.path(key,10,seen))["events"]
    else:events=variants.read(key,seen,method,v["curve"]["trace"]["engine"])[0]
    return change.alternate(events,prior["extra"],"cross"),prior["replay"]


def prepare(key,seen,v):
    if all(path(key,seen,k).exists()for k in span.MODES):return
    meta=load(board.BASE/(key+".json"))
    frames=list(playback.observations(meta,10,seen))
    for method in span.MODES:
        dest=path(key,seen,method)
        if dest.exists():continue
        stamp=signature(key,seen,method,v)
        events,earlier=events_for(key,seen,method,v)
        if method=="long":
            for f in frames:f["owner"]=playback.identified(f["p"],f["b"][4:]or None,grid.R5,.25)
        outcome=evaluate(meta,frames,events,earlier)
        require(stamp==signature(key,seen,method,v),"read-only study")
        save(dest,dict(stamp=stamp,result=outcome))


def read(key,seen,method,v):
    data=load(path(key,seen,method))
    require(data["stamp"]==signature(key,seen,method,v),"same interventions")
    return data["result"]


def main():
    started=time.monotonic()
    v=version()
    previous=load(change.REPORT)
    require(v["curve"]==previous["version"]and len(previous["data"])==92,"unchanged previous replay")
    checks={}
    for key in board.roster():
        for seen in variants.scopes(key):
            for m in span.MODES:
                p=change.path(key,seen,m)
                require(previous["data"][p.name]==file_hash(p),"complete source")
            prepare(key,seen,v)
            for m in span.MODES:
                dest=path(key,seen,m)
                read(key,seen,m,v)
                checks[dest.name]=file_hash(dest)
            print(key,seen,len(checks),round(time.monotonic()-started,2),flush=True)
    require(v==version()and len(checks)==92,"all 10 Hz games")
    save(REPORT,dict(version=v,checks=checks))


if __name__=="__main__":main()
