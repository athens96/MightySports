"""Estimate a piecewise correspondence from non-pass anchors and the tracking feed."""
from __future__ import annotations

from collections import defaultdict,Counter
import math
import numpy as np

from common import HERE,OUT,file_hash,guard,load,save
from clasico_score import SB,SHARED,by_shirt,timestamp
from euro_replay import HOME,parse_half,roster


TAG="clasico-clock"
CUES=frozenset(("Pressure","Ball Recovery","Clearance","Block","Duel","Dribble","Foul Committed","Goal Keeper",
                "Foul Won","Dribbled Past","Shot","Dispossessed","Miscontrol","Interception","50/50"))
DELTAS=np.arange(-300,301,dtype=int)
MODES=("raw","previous","fixed","review")
STEP=15


def anchors(rows,mapping):
    result=[]
    for row in rows:
        label=row["type"]["name"]
        if label not in CUES or "player"not in row:
            continue
        _,uid=mapping[row["player"]["id"]]
        result.append((row["period"],timestamp(row),uid,label))
    return result


def score_grid(clean,cues):
    # Build a proximity curve per player. Missing players have no weight.
    length=len(clean)
    scores={uid:np.zeros(length,dtype=float) for _,uid,_ in cues}
    for tick,(known,_,ball)in enumerate(clean):
        if ball is None:
            continue
        for p in known:
            if p[0]in scores:
                scores[p[0]][tick]=math.exp(-((p[7]-ball[0])**2+(p[8]-ball[1])**2)/18)
    points=defaultdict(list)
    for t,uid,typ in cues:
        if typ not in CUES:
            raise ValueError("forbidden alignment cue")
        ticks=round(10*t)+DELTAS
        valid=(ticks>=0)&(ticks<length)
        row=np.zeros(len(ticks),float)
        row[valid]=scores[uid][ticks[valid]]
        points[int(t)].append(row)
    seconds=sorted(points)
    kernel=np.array([1.,2.,3.,2.,1.])/9
    values=[np.convolve(np.mean(points[s],axis=0),kernel,mode="same")for s in seconds]
    return np.array(seconds),np.array(values).reshape(-1,len(DELTAS))


def choose(grid):
    total=grid.sum(axis=0)
    if not total.any():
        return dict(tried=None,best=0.,second=0.,support=0,agreed=False)
    maximum=total.max()
    best=min(np.flatnonzero(total==maximum),key=lambda i:abs(DELTAS[i]))
    offset=int(DELTAS[best])
    second=total[np.abs(DELTAS-offset)>10].max()
    support=int((grid[:,best]>=.1).sum())
    ok=bool(support>=3 and maximum>=1.5 and maximum>=1.25*second)
    return dict(tried=offset/10,best=round(float(maximum),5),second=round(float(second),5),
                support=support,agreed=ok)


def windows(seconds,grid,duration,mode):
    if mode not in MODES:
        raise ValueError("unknown mode")
    applied=0.
    last=None
    for tick in range(0,math.ceil(duration),STEP):
        a,b={"previous":(tick-151,tick-31),"fixed":(0,math.inf),
             "review":(tick-120,tick+120),"raw":(0,0)}[mode]
        mask=(seconds>=a)&(seconds<b)
        estimate=choose(grid[mask])
        if estimate["agreed"]:
            applied=estimate["tried"]
            last=tick
        yield dict(t=tick,offset=applied,age=None if last is None else tick-last,
                   anchors=int(mask.sum()),**estimate)


def compare(key,code):
    ref=SHARED[key]
    folder=HOME/"matches"/key
    detail=load(folder/"match_data.json")
    actors=roster(key,detail)
    mapping,_=by_shirt(detail,key,load(SB/f"lineups/{ref}.json"))
    events=anchors(load(SB/f"events/{ref}.json"),mapping)
    source=load(folder/"structured_data.json")
    rows=[]
    for h in (1,2):
        half=[r for r in source if r["period"]==h]
        clean,_,_,_,stats=parse_half(half,h,detail,actors)
        cues=[(t,uid,typ)for period,t,uid,typ in events if period==h]
        seconds,grid=score_grid(clean,cues)
        plans={k:list(windows(seconds,grid,len(half)/10,k)) for k in MODES}
        rows.append(dict(half=h,frames=len(half),cues=dict(Counter(k for _,_,k in cues)),
                    times=len(seconds),plans=plans))
        del clean,half
    return dict(code=code,key=key,tracking=file_hash(folder/"structured_data.json"),
                events=file_hash(SB/f"events/{ref}.json"),halves=rows)


def main():
    code=guard(TAG,[HERE/name for name in ("clasico_clock.py","CLASICO_CLOCK.md","clasico_score.py",
               "euro_replay.py","cover_points.py","fixture_sources.py")])
    for key in SHARED:
        out=compare(key,code)
        save(OUT/TAG/(key+".json"),out)
        print(key,[r["times"]for r in out["halves"]],flush=True)


if __name__=="__main__":
    main()

