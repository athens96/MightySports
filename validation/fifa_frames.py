"""Reapply the current tactical board without access to either tournament's official targets."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from collections import Counter
import json
import math
import statistics
import subprocess
import time

from common import HERE,CACHE,OUT,SOCCER,guard,load,save,file_hash
from fifa_extract import require
from fifa_reference import fixtures,sb_path,EDITIONS
import snapshots

TAG="fifa-frames"
WEB=SOCCER/"web"


def version():
    return guard(TAG,[HERE/n for n in ("FIFA_STUDY.md","fifa_frames.py","fifa_scene.mjs",
                                       "snapshots.py","snapshot.mjs","fifa_reference.py")]+list(WEB.glob("*.mjs")))


def path(key):
    return CACHE/TAG/(key+".json")


def signature(key, code):
    return dict(impl=code, game=key, events=file_hash(sb_path(key,"events")),
                frames=file_hash(sb_path(key,"three-sixty")), prior=file_hash(OUT/snapshots.TAG/(key+".json")))


@contextmanager
def engine():
    with subprocess.Popen(["node",str(HERE/"fifa_scene.mjs"),str(WEB)], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE,text=True,encoding="utf-8")as process:
        def run(key,frames):
            request=dict(key=key,frames=frames)
            process.stdin.write(json.dumps(request,separators=(",",":"),allow_nan=False)+"\n")
            process.stdin.flush()
            line=process.stdout.readline()
            require(line, "no reply from board")
            answer=json.loads(line)
            require(answer["key"]==key and len(answer["rows"])==len(frames), "board reply")
            return answer["rows"]
        try:
            yield run
        finally:
            process.stdin.close()
            require(process.wait(timeout=30)==0, "board process")


def valid(p):
    return 0<=p[7]<=105 and 0<=p[8]<=68


def span(values):
    return max(values)-min(values) if len(values)>=2 else None


def confirm(frame, result):
    attacker=frame["p"][frame["owner"]-1]
    owner=valid(attacker)and math.dist(attacker[7:],frame["b"][4:])<=3.3
    require((result is not None)==owner, "pass owner mismatch")
    if not result:
        return
    for side, tag in (("A","defend"),("H","attack")):
        players = [p for p in frame["p"]if p[1]==side and valid(p)]
        visible=[v for v in players if v[2]!="keeper"]
        shape=result[tag]
        require(shape["players"]==[p[0]for p in visible],"players on pitch")
        x=[p[7] if side=="H" else 105-p[7] for p in visible]
        y=[p[8]for p in visible]
        own=attacker[7] if side=="H"else 105-attacker[7]
        require(shape["width"]==span(y)and shape["length"]==span([p[7]for p in visible])
                and shape["height"]==min(x,default=None)
                and shape["center"]==(statistics.median(x)if x else None)
                and shape["behind"]==sum(v<=own for v in x), "team geometry")
        if side=="A":
            gaps=[math.dist(attacker[7:],q[7:])for q in players]
            nearest=min(gaps,default=None)
            close=sum(g<=6 for g in gaps)
            require((nearest is None and result["nearest"]is None or
                     nearest is not None and abs(nearest-result["nearest"])<1e-7)and
                     close==result["close"],"nearest defenders")
            if len(x)>=3 or close>=2:
                require(result["press"]==("met"if close>=2 and nearest<=3 else "adjust"),"press threshold")
            if len(x)>=5:
                require(result["compact"]==("met"if span(x)<=30 else "adjust"),"compact threshold")


def apply(key, events, views, runner):
    all_frames={}
    def one(batch, frames):
        require(batch==key, "game id")
        output=runner(key,frames)
        for f,q in zip(frames,output,strict=True):
            confirm(f,q)
            if q is not None:
                require(f["scene"]not in all_frames, "repeated event")
                all_frames[f["scene"]]=q
        return output
    trial=snapshots.evaluate(key,events,views,one)
    rows=trial["rows"]
    prior=load(OUT/snapshots.TAG/(key+".json"))
    require(prior["summary"]==trial["summary"] and len(all_frames)==len(rows),"reproduced sample")
    for name, pop in (("all",rows),("regular",[r for r in rows if r["regular"]]),
                      ("completeCircle",[r for r in rows if r["inside"]])):
        require(prior[name]==snapshots.reduction(pop),("mismatched pressure and support",name))
    return dict(sample=trial["summary"], frames=[[k,all_frames[k]]for k in sorted(all_frames)])


def verify(data,sig):
    require(data["signature"]==sig, "board and inputs")
    idx=[i for i,item in data["frames"]]
    require(idx==sorted(set(idx))and len(idx)==data["sample"]["assessed"],"pass list")
    return data


def read(key,code):
    return verify(load(path(key)),signature(key,code))


def run(years):
    code=version()
    t=time.monotonic()
    with engine()as worker:
        for year in years:
            count=Counter()
            for j,game in enumerate(sorted(fixtures(year).values(),key=lambda q:q["id"]),1):
                key=game["id"]
                dest=path(key)
                sig=signature(key,code)
                if not dest.exists():
                    record=apply(key,load(sb_path(key,"events")),load(sb_path(key,"three-sixty")),worker)
                    save(dest,verify(dict(signature=sig,**record),sig))
                count.update(verify(load(dest),sig)["sample"])
                if j%16==0:print(year,j,count["assessed"],round(time.monotonic()-t,2),flush=True)
            print(year,dict(count),flush=True)
    require(version()==code,"software changed")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--year",action="append",type=int,choices=EDITIONS)
    run(cli.parse_args().year or EDITIONS)

