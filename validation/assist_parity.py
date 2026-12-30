"""Cross-check binary replay with the existing JSON interface on continuous real passages."""
from __future__ import annotations

from collections import Counter
import math
import numpy as np

from common import HERE, OUT, guard, save
from nba import court_session, MARGIN, MAX_Z, REACH
import assist_play as replay
import assist_tracks as tracks
from assist_tracks import require

TAG="assist-parity"
CASES=("0021500001","0021500002","0021500003","0021500004")


def frame(tick,elapsed,scene):
    people=[]
    for side,tag,(x,y)in zip(tick["team"],tick["ids"],tick["player"],strict=True):
        if tag>0:
            people.append(dict(id=str(tag),side="A"if side==1 else"B",x=round(28*float(x)/94,5),
                               y=round(15*float(y)/50,5),q=1))
    ball=None
    contact=None
    if np.isfinite(tick["ball"]).all():
        x,y,z=map(float,tick["ball"])
        ball=dict(x=round(28*x/94,5),y=round(15*y/50,5),z=z,q=1,source="coordinates",
                  u=max(0,min(1,x/94)),v=max(0,min(1,y/50)),w=.24/28,h=.24/15)
        if 0<=z<=MAX_Z and len(people)>=2:
            d=sorted((math.hypot(p["x"]-ball["x"],p["y"]-ball["y"]),p["id"])for p in people)
            if d[0][0]<=REACH and d[1][0]-d[0][0]>=MARGIN:
                contact=dict(id=d[0][1],q=.90,evidence="reach")
    return dict(t=elapsed/1000,scene=int(scene),status="play",players=people,ball=ball,rims=[],contact=contact)


def compare(execute,name,d,hz,part):
    m,_=replay.matrix(d,hz)
    ids=replay.sample(d,hz)
    sign=m[:,2]
    seg=replay.scenes(d)
    # One half on either end of play, to include direction reversal and different lineups.
    which=(np.arange(min(len(ids),4200)) if part=="start" else
           np.arange(max(len(ids)-4200,0),len(ids)))
    which=which[sign[which]==sign[which[0]]]
    frames=[frame(d[ids[i]],int(d["stamp"][ids[i]]-d["stamp"][0]),int(seg[ids[i]]))for i in which]
    payload=dict(sport="basketball",config=dict(attack=int(sign[which[0]]),fps=hz),edits=[],frames=frames,name=name)
    reference=execute(payload)
    binary=replay.execute(m[which],"--prefix")
    reverse=replay.execute(m[which],"--flip")
    require(binary["counts"]==Counter(e["kind"]for e in reference["actions"]),"event kinds")
    require(len(frames)==len(binary["log"])==len(reference["control"]),"frame count")
    for f,(c,tag),owner in zip(frames,binary["log"],reference["control"],strict=True):
        require(c==(f["contact"]or{}).get("id") and tag==owner,"control parity")
    def comparable(entry):
        return [entry[k]for k in ("kind","scene","side","from","to","release","arrival","known")]
    wanted=[[r["kind"],r["scene"],1 if r["side"]=="A"else 2,int(r["id"]),int(r["to"]),
             round(r["t"]*1000),round(r["received"]*1000),round(r["known"]*1000)]
             for r in reference["actions"]if r["kind"]in ("pass","change","gap")]
    require(wanted==[comparable(e)for e in binary["rows"]]==[comparable(e)for e in reverse["rows"]],
            "transport or attack direction changed pass")
    for a,b in zip(binary["rows"],reverse["rows"],strict=True):
        for z in ("choice","early"):
            if a.get(z):
                require(a[z][1]==b[z][-1] and a[z][-1]==b[z][1],"reverse option rank")
    return dict(game=name,hz=hz,slice=part,frames=len(frames),counts=binary["counts"],
                controls=binary["controls"],events=len(wanted),contacts=binary["contacts"])


def run():
    code=guard(TAG,[HERE/f for f in ("nba.py","court_runner.mjs","assist_parity.py")])
    input_version=tracks.version()
    rows=[]
    with court_session() as call:
        for key in CASES:
            _,d=tracks.read(key,input_version)
            for hz in replay.RATES:
                for part in ("start","end"):
                    rows.append(compare(call,key,d,hz,part))
    doc=dict(code=code,input=input_version,replay=replay.version(),checks=rows)
    save(OUT/(TAG+".json"),doc)
    print(len(rows),{z:sum(q[z]for q in rows)for z in ("frames","controls","contacts","events")},flush=True)


if __name__=="__main__":
    run()

