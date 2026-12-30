"""Index all SkillCorner ACB tracking frames, including untracked and stopped time.

The tracking cache contains no dynamic events. A separate file contains the one
direction bit per game needed by the court configuration (verified per quarter).
"""
from __future__ import annotations
import argparse
from array import array
from collections import Counter
import gzip
import json
import math
from pathlib import Path
import numpy as np

from common import RAW,CACHE,OUT,HERE,load,save,guard,file_hash

ACB=RAW/"acb/data"
TRACK=CACHE/"acb-tracks"
FT=.3048
HZ=25
Q=OUT/"acb-quality"
DIRECTIONS=CACHE/"acb-sides"


def fixtures():
    records=load(ACB/"matches.json")
    assert len(records)==len({g["id"]for g in records})==10
    return {g['id']:g for g in records}


def source(k,part):
    return ACB/f"matches/{k}/{k}_{part}"


def events(k):
    return load(source(k,'dynamic_events.json'))


def derive_attacks(g,e):
    home=g["home_team"]["id"]
    away=g["away_team"]["id"]
    signs={}
    for p in e["possessions"]:
        assert {p["offTeamId"],p["defTeamId"]}=={home,away}
        period=p["period"]
        sign=-1 if (p["offTeamId"]==home)==p["leftHoop"] else 1
        assert signs.setdefault(period,sign)==sign
    assert set(signs)in ({1,2,3,4},{1,2,3,4,5})
    assert all(signs[t]==(signs[1]if t<=2 else -signs[1])for t in signs)
    return signs


def tracking(path):
    # Player slots for each team are in source order. ID 0 marks an empty slot.
    players=array("d")
    balls=array("d")
    timing=array("d")
    totals=Counter()
    with gzip.open(path,"rb") as stream:
        for line in stream:
            t=json.loads(line)
            i=t['frameIdx']
            assert t['wallClock']==40*i, (i,t['wallClock'])
            timing.extend((i,t['period'],t['gameClock'],t['gameClockStopped']))
            totals["frames"]+=1
            if not t["gameClockStopped"]:
                totals["running"]+=1
            ids=set()
            for roster in (t["homePlayers"],t["awayPlayers"]):
                assert len(roster)<=5,(i,len(roster))
                for p in roster:
                    j=p["playerId"]
                    assert j>0 and j not in ids,(i,j)
                    ids.add(j)
                    x,y,z=p["xyz"]
                    assert p["isDetected"]in (0,1)
                    players.extend((j,x,y,p["isDetected"]))
                players.extend([0.]*4*(5-len(roster)))
            if t["ball"]:
                b=t["ball"]
                assert b["isDetected"]in (0,1)
                balls.extend((*b["xyz"],b["isDetected"],b["predError"]))
                totals["balls"]+=1
                totals["detectedBall"]+=int(b["isDetected"])
                if b["xyz"][2]<0:
                    totals["below"]+=1
            else:
                balls.extend((0,0,0,-1,0))
    t=np.frombuffer(timing,np.float64).reshape(-1,4)
    p=np.frombuffer(players,np.float64).reshape(-1,10,4)
    b=np.frombuffer(balls,np.float64).reshape(-1,5)
    assert t.shape[0]==p.shape[0]==b.shape[0]==totals["frames"]
    assert np.all(np.isfinite(t)) and np.all(np.isfinite(p)) and np.all(np.isfinite(b))
    assert np.all(np.diff(t[:,0])>0) and t[0,0]>=0 and np.all(np.diff(t[:,1])>=0)
    totals["absent"]=int(t[-1,0]+1-len(t))
    totals["absentInPeriod"]=int(((np.diff(t[:,0])-1)*(np.diff(t[:,1])==0)).sum())
    filled=(p[:,:,0]>0).sum(axis=1)
    assert np.all((filled==0)|(filled==10)), Counter(filled)
    assert np.all((filled>0)==(b[:,3]>=0))
    totals["tracked"]=int((filled>0).sum())
    totals["runningTracked"]=int(((filled>0)&(t[:,3]==0)).sum())
    totals["players"]=int(filled.sum())
    totals["detectedPlayers"]=int(p[:,:,3].sum())
    # Positions outside the touchline are legitimate on inbound plays.
    return t,p,b,dict(totals)


def endpoints(index,g,e,signs):
    # Validate the transformation separately from all outcome comparisons.
    time,players,balls,totals=index
    checks=Counter()
    errors=[]
    def at(row,key,point,who):
        frame=row[key]
        i=int(time[:,0].searchsorted(frame))
        if i>=len(time) or time[i,0]!=frame:
            checks["missingFrame"]+=1
            return
        assert row['period'] in signs
        if time[i,1]!=row["period"]:
            checks["periodConflict"]+=1
        k=np.flatnonzero(players[i,:,0]==who)
        if len(k)!=1:
            checks["missing"]+=1
            return
        home=row["offTeamId"]==g["home_team"]["id"]
        if (k[0]<5)!=home:
            checks["wrongTeam"]+=1
        scale=-signs[row["period"]] * (1 if home else -1)
        a,b=players[i,k[0],1:3]
        errors.append(math.hypot(scale*a-point[0],scale*b-point[1])*FT)
        checks["located"]+=1
    for r in e["passes"]:
        if r.get("passerLoc")and r.get("passerId"):
            at(r,"startFrame",r["passerLoc"],r["passerId"])
        if r.get("receiverLoc")and r.get("receiverId")and r.get("endFrame")is not None:
            # Both positions are recorded at release, not on receipt.
            at(r,"startFrame",r["receiverLoc"],r["receiverId"])
    checks["passCm"]=sum(x<=.01 for x in errors)
    checks["passLocated"]=len(errors)
    for r in e["picks"]:
        if r.get("location") and r.get("screenerId"):
            at(r,"frame",r["location"],r["screenerId"])
    checks["sameCm"]=sum(x<=.01 for x in errors)
    checks["medianM"]=float(np.median(errors))
    checks["p95M"]=float(np.quantile(errors,.95))
    return dict(checks)


def reconcile(g,e):
    score=Counter()
    for r in e["shots"]:
        if r["outcome"]:
            score[r["offTeamId"]]+=3 if r["three"]else 2
    for r in e["free_throws"]:
        if r['outcome']:
            score[r["offTeamId"]]+=1
    return {s:dict(listed=g[s+"_score"],computed=score[g[s+"_team"]["id"]])for s in ("home","away")}


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int)
    args=cli.parse_args()
    TRACK.mkdir(parents=True,exist_ok=True)
    version=guard("acb-source",[Path(__file__)])
    for k,g in list(fixtures().items())[:args.limit]:
        item=TRACK/f"{k}.npz"
        meta=Q/f"{k}.json"
        raw=source(k,"tracking_data.jsonl.gz")
        sig=[file_hash(p)for p in (raw,source(k,"dynamic_events.json"),ACB/"matches.json")]
        if item.exists()and meta.exists():
            m=load(meta)
            assert sig==m["input"]and version==m["version"]and file_hash(item)==m["digest"]
            assert load(DIRECTIONS/f"{k}.json")==m["orient"]
            continue
        e=events(k)
        signs=derive_attacks(g,e)
        print("index",k,flush=True)
        t,p,b,s=tracking(raw)
        assert set(t[:,1])==set(signs)
        align=endpoints((t,p,b,s),g,e,signs)
        dest=item.with_suffix(".tmp.npz")
        np.savez(dest,t=t,p=p,b=b)
        dest.replace(item)
        save(DIRECTIONS/f"{k}.json",signs)
        save(meta,dict(game=k,input=sig,version=version,digest=file_hash(item),orient=signs,counts=s,
                       positions=align,score=reconcile(g,e),tables={key:len(v)for key,v in e.items()}))
        print("indexed",k,s,align,flush=True)
        del t,p,b


if __name__=="__main__":
    main()
