"""Replay selected, unlabelled counterattack clips using the local desk and event logger."""
from __future__ import annotations

import argparse
import json
import subprocess
import time

from common import HERE,OUT,CACHE,SOCCER,guard,file_hash,load,save
import ussf_quality as qa
from ussf_id import SETTINGS,sequence

TAG="ussf-replay"
DUMP=CACHE/TAG
BLOCK=40


def version():
    return guard(TAG,[HERE/p for p in ("USSF.md","USSF_DESK.md","ussf_id.py","ussf_table.py",
                "ussf_quality.py","ussf_desk.py","ussf_desk.mjs","playback.py","pass_motion.py",
                "pass_grid.py","matchers.py")]
                + [SOCCER/"tools/coordinate_match.py",*sorted((SOCCER/"src/football").glob("*.py")),
                   *sorted((SOCCER/"web").glob("*.mjs"))])


def canonical(group,arm):
    return DUMP/(group+"-"+arm+".json")


def trace(game):
    sides=[]
    for side in ("H","A"):
        flow=[r for r in game["events"] if r["side"]==side]
        teammates={p[0]for f in game["frames"]for p in f["p"]if p[1]==side}
        sides.append(dict(owner=[round(10*f["t"])for f in game["frames"]if f["owner"]in teammates],
                          passes=[round(e["known"]*1000)for e in flow if e["type"]=="pass"],
                          regain=[round(e["known"]*1000)for e in flow if e["type"]=="turnover"]))
    if sum(len(q["passes"])+len(q["regain"])for q in sides)!=len(game["events"]):
        raise ValueError("unknown side")
    return sides


def verify(row,arm):
    step=2 if arm=="first" else 1
    final=(row["steps"]-1)*step
    if final>=row["size"] or final<row["size"]-step or row["checks"]!=4:
        raise ValueError("bad sequence length")
    for group in row["sides"]:
        for q in group:
            for k in ("counter","direct"):
                seq=q[k]
                if len(seq)!=7 or len(q["regain"])!=len(set(q["regain"])):
                    raise ValueError("invalid events")
                if [s if s is not None else final+1 for s in seq]!=sorted(s if s is not None else final+1 for s in seq):
                    raise ValueError("nonmonotone activation")
                if any(not 0<=s<=final or s%step for s in seq if s is not None):
                    raise ValueError("invalid clock")
            if q["counter"][1] is not None and not q["regain"]:
                raise ValueError("unexplained regain")
            if q["direct"][0] is not None and not q["passes"]:
                raise ValueError("unexplained pass")
            if q["regain"] and max(q["regain"])>100*final or q["passes"] and max(q["passes"])>100*final:
                raise ValueError("future evidence")


def send(proc,x,team,arm):
    games,result=sequence(x,team,arm)
    proc.stdin.write((json.dumps(games,separators=(",",":"),allow_nan=False,ensure_ascii=False)+"\n").encode("utf-8"))
    proc.stdin.flush()
    response=proc.stdout.readline()
    if not response:
        raise ValueError("no tactical result")
    answer=json.loads(response)
    sides=[]
    for game,rows in zip(games,answer,strict=True):
        sides.append([dict(a,**p)for a,p in zip(trace(game),rows,strict=True)])
    result.update(checks=4,sides=sides)
    verify(result,arm)
    return result


def process():
    return subprocess.Popen(["node",str(HERE/"ussf_desk.mjs"),str(SOCCER/"web")],
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE)


def signature(group,arm,rev):
    path=qa.src.FOLDER/(group+"-play.npz")
    return dict(group=group,arm=arm,source=file_hash(path),engine=rev)


def complete(group,arm,rev):
    expected=signature(group,arm,rev)
    doc=load(canonical(group,arm))
    if doc["version"]!=expected:
        raise ValueError("different run")
    reported=load(OUT/qa.src.TAG/(group+".json"))
    if len(doc["results"])!=reported["segments"]or sum(row["size"] for row in doc["results"])!=reported["frames"]:
        raise ValueError("incomplete replay")
    for row in doc["results"]:
        verify(row,arm)
    return doc["results"]


def run(group,arm,rev,start):
    a,b,x,t=qa.play(group)
    sig=signature(group,arm,rev)
    folder=DUMP/group/arm
    collected=[]
    with process()as proc:
        for offset in range(0,len(a),BLOCK):
            file=folder/f"{offset:04d}.json"
            end=min(offset+BLOCK,len(a))
            if not file.is_file():
                batch=[send(proc,x[i:j],t[i:j],arm) for i,j in zip(a[offset:end],b[offset:end],strict=True)]
                save(file,dict(version=sig,offset=offset,rows=batch))
            doc=load(file)
            if doc["version"]!=sig or doc["offset"]!=offset or len(doc["rows"])!=end-offset:
                raise ValueError("incompatible replay block")
            collected.extend(doc["rows"])
            print(group,arm,end,len(a),round(time.monotonic()-start,2),flush=True)
        proc.stdin.close()
        if proc.stdout.read() or proc.wait(timeout=30)!=0:
            raise ValueError("extra results or failed replay")
    save(canonical(group,arm),dict(version=sig,results=collected))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--arm",choices=SETTINGS,action="append")
    parser.add_argument("--group",choices=qa.GROUPS,action="append")
    args=parser.parse_args()
    rev=version()
    start=time.monotonic()
    for mode in args.arm or SETTINGS:
        for subset in args.group or qa.GROUPS:
            if not canonical(subset,mode).is_file():
                run(subset,mode,rev,start)
            complete(subset,mode,rev)
    if rev!=version():
        raise ValueError("engine changed")

