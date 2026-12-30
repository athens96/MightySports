"""SportVU to the basketball history object. Labels are inaccessible to this predictor."""
from __future__ import annotations

import argparse
import collections
import contextlib
import json
import math
import statistics
import struct
import subprocess
from pathlib import Path

from common import CACHE,HERE,STUDIO,file_hash,guard,load,save
from nba_source import TARGET,MOD

OUTBOX=CACHE/"nba-timestamps"
REACH=1.15
MARGIN=.25
MAX_Z=8.


@contextlib.contextmanager
def court_session():
    with subprocess.Popen(["node",str(HERE/"court_runner.mjs")],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                          text=True,encoding="utf-8")as proc:
        def run(payload):
            proc.stdin.write(json.dumps(payload,separators=(",",":"),allow_nan=False)+"\n")
            proc.stdin.flush()
            line=proc.stdout.readline()
            if not line:
                raise RuntimeError("court runner ended")
            result=json.loads(line)
            if result["name"]!=payload["name"]:
                raise RuntimeError("runner response out of order")
            return result
        try:
            yield run
        finally:
            proc.stdin.close()
            if proc.wait(timeout=20):
                raise RuntimeError("court runner failed")


def annotation_tick(stamp):
    # The CSV timestamps are represented to single precision after removing leading digits.
    return int(struct.unpack("<f",struct.pack("<f",stamp))[0])


def prepare(q,hz=25):
    # Windows, roster, and attack direction are test context, never an event or a ball owner.
    # NBA raw coordinates are in feet, normalized to the app's 28 x 15 court.
    moments=[m for m in q["moments"]if q["a"]<=annotation_tick(m[1]%MOD)<=q["b"]]
    if not moments:
        return None
    counts=collections.Counter(t[0]for m in moments for t in m[5] if t[1] in q["offense"])
    if not counts:
        return None
    attack_team,num=counts.most_common(1)[0]
    if len(counts)>1:
        raise ValueError(("mixed attacking lineup",q["name"]))
    direction=statistics.median(t[2] for m in moments[:5]for t in m[5]if t[1]!=-1)
    sign=1 if direction>=47 else -1
    frames=[]
    seen=set()
    for period,ts,_,_,_,samples in moments:
        dt=ts%MOD-(moments[0][1]%MOD)
        slot=dt*hz//1000
        if hz<25 and slot in seen:
            continue
        seen.add(slot)
        players=[]
        ball=None
        for team,tag,x,y,z in samples:
            if not all(math.isfinite(a)for a in (x,y,z)) or not (-12<x<106 and -12<y<62):
                continue
            xy=dict(x=round(28*x/94,5),y=round(15*y/50,5),q=1)
            if team==-1 and tag==-1:
                ball=dict(xy,z=z,source="coordinates",u=max(0,min(1,x/94)),v=max(0,min(1,y/50)),w=.24/28,h=.24/15)
            elif team>0 and tag>0:
                players.append(dict(xy,id=str(tag),side="A" if team==attack_team else "B"))
        contact=None
        if ball and 0<=ball["z"]<=MAX_Z and len(players)>=2:
            d=sorted((math.hypot(ball["x"]-p["x"],ball["y"]-p["y"]),p["id"])for p in players)
            if d[0][0]<=REACH and d[1][0]-d[0][0]>=MARGIN:
                contact=dict(id=d[0][1],q=.90,evidence="reach")
        if len({p["id"]for p in players})!=len(players):
            raise ValueError("non-unique player")
        frames.append(dict(t=dt/1000,scene=period,status="play",players=players,ball=ball,rims=[],contact=contact))
    return dict(name=q["name"],origin=moments[0][1]%MOD,sport="basketball",config=dict(attack=sign,fps=hz),frames=frames,edits=[])


def run(items,hz):
    files=[*(STUDIO/"web").glob("court-*.mjs"),STUDIO/"web/court-geometry.json"]
    version=guard("nba",files)
    with court_session() as execute:
        for n,f in enumerate(items):
            digest=file_hash(f)
            dest=OUTBOX/str(hz)/f.name
            if dest.is_file():
                cached=load(dest)
                if (cached["digest"],cached["impl"],cached["adapter"])!=(digest,version,file_hash(Path(__file__))):
                    raise ValueError("incompatible prediction "+f.name)
                continue
            records=[]
            for q in load(f)["windows"]:
                payload=prepare(q,hz)
                if payload is None:
                    records.append(dict(name=q["name"],failed="no aligned tracking"))
                    continue
                result=execute(payload)
                rows=payload["frames"]
                original=[payload["origin"]+round(f["t"]*1000)for f in rows]
                ticks=[annotation_tick(s) for s in original]
                if len(set(ticks))!=len(ticks):
                    raise ValueError("ambiguous timestamp")
                result.update(stamps=ticks,offset=(payload["origin"]-q["a"])/1000,
                              rounded=sum(a!=b for a,b in zip(ticks,original,strict=True)),
                              maxRound=max(abs(a-b)for a,b in zip(ticks,original,strict=True)),
                              contacts=[(frame["contact"]or{}).get("id")for frame in rows],
                              complete=sum(len(x["players"])==10 and x["ball"]is not None for x in rows),
                              attack=payload["config"]["attack"],duplicates=q["duplicates"],conflicts=q["conflicts"])
                records.append(result)
            save(dest,dict(digest=digest,adapter=file_hash(Path(__file__)),impl=version,hz=hz,records=records))
            if n%40==0:
                print("through",n+1,f.stem,len(records),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("keys",nargs="*")
    args=p.parse_args()
    files=[TARGET/(key+".json") for key in args.keys]if args.keys else sorted(TARGET.glob("*.json"))
    for hz in (25,10):
        run(files,hz)

