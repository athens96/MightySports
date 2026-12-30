"""Research-only, single-instant context comparison on StatsBomb 360.

Use the supplied actor, team and event location. Never synthesize movement or
infer identities. No pressure field, target, outcome or future location reaches
the desk. A 360 file is not an end-to-end tracking benchmark.
"""
from __future__ import annotations
import argparse
import collections
import contextlib
import json
import math
import subprocess
from pathlib import Path

import cv2 as cv
import numpy as np

from common import CACHE,HERE,OUT,RAW,SOCCER,file_hash,guard,load,save

BASE=RAW/"stats360/data"
TAG="snapshots"


def inventory():
    listed=load(OUT/"stats360-inputs.json")
    selected={Path(k).stem for k in listed if "/three-sixty/"in k}
    if len(selected)!=426 or selected!={Path(k).stem for k in listed if "/events/"in k}:
        raise ValueError("incomplete 360 pair inventory")
    fixtures={}
    for f in sorted((BASE/"matches").glob("*/*.json")):
        for item in load(f):
            key=str(item["match_id"])
            if key not in selected:
                continue
            if key in fixtures:
                raise ValueError("duplicate match")
            comp=item["competition"]["competition_name"]
            season=item["season"]["season_name"]
            fixtures[key]=f"{comp} {season}"
    if set(fixtures)!=selected:
        raise ValueError("competition metadata")
    return dict(sorted(fixtures.items()))


@contextlib.contextmanager
def engine():
    with subprocess.Popen(["node",str(HERE/"snapshot.mjs"),str(SOCCER/"web")],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                          text=True,encoding="utf8")as child:
        def compute(key,frames):
            child.stdin.write(json.dumps(dict(key=key,frames=frames),allow_nan=False,separators=(",",":"))+"\n")
            child.stdin.flush()
            answer=json.loads(child.stdout.readline())
            if answer["key"]!=key or len(answer["results"])!=len(frames):
                raise ValueError("runner shape")
            return answer["results"]
        try:
            yield compute
        finally:
            child.stdin.close()
            if child.wait(timeout=30):
                raise RuntimeError("runner")


def norm(xy):
    x,y=xy[:2]
    if not math.isfinite(x+y):
        raise ValueError(xy)
    return x*105/120,y*68/80


def freeze(event,shot):
    actors=[i for i,p in enumerate(shot["freeze_frame"],1) if p["actor"]]
    if len(actors)!=1:
        return None,"missingActor" if not actors else "multiple"
    carrier=actors[0]
    people=[]
    for i,p in enumerate(shot["freeze_frame"],1):
        x,y=norm(p["location"])
        team="H"if p["teammate"]else "A"
        if i==carrier and team!="H":
            return None,"otherTeam"
        # No player box dimensions are imputed. Only the pitch coordinates
        # and the instantaneous roles are used by these two spatial checks.
        people.append([i,team,"keeper"if p["keeper"]else"player",None,None,None,None,x,y])
    a,b=norm(event["location"])
    h,m,s=event["timestamp"].split(":")
    t=int(h)*3600+int(m)*60+float(s)
    frame=dict(t=t,scene=event["index"],state="play",period=str(event["period"]),map=True,calibrated=True,
               owner=carrier,p=people,b=[None,None,1,"coordinates",a,b])
    return frame,None


def circle(shot,point):
    # Fully inside the camera polygon AND pitch. Near a touchline this is
    # intentionally conservative; no claim about unobserved players.
    x,y=point
    poly=np.asarray(shot["visible_area"],dtype="f4").reshape(-1,2)
    if not np.isfinite(poly).all()or len(poly)<3:
        return False
    poly*=np.asarray([105/120,68/80],dtype="f4")
    return min(x,105-x,y,68-y)>=6 and cv.pointPolygonTest(poly,(x,y),True)>=6


def evaluate(key,events,shots,compute):
    by_id={q["event_uuid"]:q for q in shots}
    if len(shots)!=len(by_id) or len(events)!=len({e["id"]for e in events}):
        raise ValueError((key,"duplicate IDs"))
    summary=collections.Counter(events=len(events),snapshotEvents=len(shots))
    examples=[]
    for e in events:
        if e["type"]["name"]!="Pass" or e["period"]>4:
            continue
        summary["passes"]+=1
        if "type" in e["pass"]:
            summary["otherTypes"]+=1
            continue
        summary["plain"]+=1
        shot=by_id.get(e["id"])
        if shot is None:
            summary["missingFrame"]+=1
            continue
        frame,issue=freeze(e,shot)
        if issue:
            summary[issue]+=1
            continue
        examples.append((frame,e,shot))
    judged=compute(key,[f for f,_,_ in examples])
    rows=[]
    for (frame,e,shot),readout in zip(examples,judged,strict=True):
        if not readout:
            summary["noOwner"]+=1
            continue
        summary["assessed"]+=1
        origin=frame["p"][frame["owner"]-1][-2:]
        pressure=e.get("under_pressure",False)
        outcome=e["pass"].get("outcome",{}).get("name")
        if pressure not in (True,False)or outcome not in (None,"Unknown","Injury Clearance","Out","Incomplete","Pass Offside"):
            raise ValueError((key,outcome,pressure))
        success=None if outcome in ("Unknown","Injury Clearance")else outcome is None
        regular=e["play_pattern"]["name"]=="Regular Play"
        rows.append(dict(**readout,inside=circle(shot,origin),pressure=pressure,success=success,regular=regular))
    return dict(summary=summary,rows=rows)


def reduction(rows):
    counts=collections.Counter(n=len(rows))
    for r in rows:
        labeled=r["pressure"]
        counts["pressure"]+=int(labeled)
        if r["press"]in ("met","adjust"):
            counts["able"]+=1
            counts["checkedPress"]+=int(labeled)
            for name,active in (("joint",r["press"]=="met"),("near",r["nearest"]is not None and r["nearest"]<=3)):
                if active:
                    counts[name]+=1
                    counts[name+"Under"]+=int(labeled)
        for k in ("press","support"):
            if r[k]in ("met","adjust") and r["success"]is not None:
                state=k+("-met"if r[k]=="met"else"-adjust")
                counts[state]+=1
                counts[state+"-complete"]+=int(r["success"])
                counts[state+"-pressure"]+=int(labeled)
    return dict(counts)


def run(partial):
    revision=guard(TAG,[Path(__file__),HERE/"snapshot.mjs",*(SOCCER/"web").glob("*.mjs")])
    with engine()as compute:
        for i,(key,group)in enumerate(inventory().items(),1):
            a=BASE/"events"/(key+".json")
            b=BASE/"three-sixty"/(key+".json")
            if partial and (not a.exists()or not b.exists()):
                continue
            dest=OUT/TAG/(key+".json")
            if dest.is_file():
                known=load(dest)
                if known["revision"]!=revision:
                    raise ValueError("changed snapshot code")
                continue
            result=evaluate(key,load(a),load(b),compute)
            rows=result["rows"]
            save(dest,dict(revision=revision,group=group,summary=result["summary"],
                    all=reduction(rows),regular=reduction([r for r in rows if r["regular"]]),
                    completeCircle=reduction([r for r in rows if r["inside"]])))
            if i%10==0 or i<3 or i==426:
                print(i,group,len(rows),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--partial",action="store_true")
    run(cli.parse_args().partial)

