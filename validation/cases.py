"""Short tactical audit views from real tracking samples. No media or names."""
from __future__ import annotations

import math
import numpy as np

from common import CACHE, load
from defence import example_candidates
from feeds import BASE
from playback import versions
from reference import skill

# Paired decision changes, a control where coverage is complete, and two passes
# in a similar lane category with opposite outcomes. These are illustrations.
CASES=[
    ("1996435",2301,None),
    ("1927964",127,None),
    ("1996435",100,None),
    ("1996435",227.6,"8_77"),
    ("1996435",81.4,"8_25"),
    ("1874553",4453.9,"v215"),
    ("2006229",3147.4,"v102"),
    ("2011166",2502.0,"v76"),
]


def geometry(row,players,team,direct):
    x=[loc[1] for loc in row if loc[0]and players[loc[0]]["side"]==team and not players[loc[0]]["keeper"]
            and (loc[3] or not direct) and 0<=loc[1]<=105 and 0<=loc[2]<=68]
    return [len(x),min(x) if x else None,max(x) if x else None]


def observe(key,t,option):
    meta=load(BASE/(key+".json"))
    actors={i:{k:p[k]for k in ("side","number","keeper")}for i,p in enumerate(meta["players"],1)}
    if meta["pitch"]!=[105,68]or meta["rate"]!=10:
        raise ValueError(key)
    with np.load(BASE/(key+".npz"),allow_pickle=False)as z:
        ticks=z["t"]
        idx=int(np.searchsorted(ticks,t-1e-5))
        segment=slice(idx-30,idx+31)
        start=idx-30
        period=int(z["period"][idx])
        if not np.allclose(ticks[segment],t+np.arange(-30,31)/10,atol=1e-5,rtol=0) or np.any(z["period"][segment]!=period):
            raise ValueError("clip not contiguous")
        xyz=z["xy"][segment]
        vis=z["seen"][segment]
        rows=[[[i,round(float(x),3),round(float(y),3),int(d)]for i,((x,y),d)in enumerate(zip(frame,known,strict=True))
                if math.isfinite(x+y)]for frame,known in zip(xyz,vis,strict=True)]
    active={i for row in rows for i,*_ in row if i}
    result=dict(key=key,start=round(ticks[start].item(),1),focus=t,title=meta["title"],index=30,
                direction=meta["directions"][period-1],period=period,players={i:actors[i]for i in sorted(active)},
                frames=rows)
    points={v[0]:v for v in rows[30]}
    if option is None:
        source=load(CACHE/"plan-scored/10"/(key+".json"))["compact"]
        choice,=[v for v in source if v["t"]==t and v["scene"]==period]
        team=choice["side"]
        if not choice["same"] or not choice["fullSame"]:
            raise ValueError("need paired owners")
        plan=dict(team=team,owner=choice["owner"],detected=choice["status"],all=choice["full"],limit=30)
        for tag,flag in (("detected",True),("all",False)):
            n,lo,hi=geometry(rows[30],actors,team,flag)
            if n!=(choice["n"]if flag else 10) or (plan[tag]=="met")!=(hi-lo<=30):
                raise ValueError("plan geometry")
            if not flag and abs(hi-lo-choice["value"])>.011:
                raise ValueError("plan measurement")
            plan[tag+"Span"]=round(hi-lo,3)
        result.update(plan=plan)
    elif option.startswith("v"):
        choice, = [q for q in example_candidates(meta,versions()) if q["event"] == option and q["focus"] == t]
        if len(choice["actions"]) != 2 or not choice["actions"][0]["tag"]:
            raise ValueError("illustration requires a pair with a linked leader")
        for action in choice["actions"]:
            u, v = points[action["player"]], points[action["carrier"]]
            if (action["at"] != t or not u[3] or not v[3]
                or abs(math.dist(u[1:3], v[1:3]) - action["gap"]) > .005):
                raise ValueError("approach is not supported by the sample")
        start = choice["possession"]
        next_holds = sorted((q for q in skill(meta)["possession"]
               if q["scene"] == period and start < q["start"] <= start+5), key=lambda q:q["start"])
        new = next((q for q in next_holds if q["side"] == choice["side"]), None)
        if not new and max(q["end"] for q in next_holds) < start+5:
            raise ValueError("ambiguous follow-up")
        choice["next"] = None if not new else {"at": new["start"], "player": new["track"]}
        result.update(press=choice)
    else:
        source=load(CACHE/"decisions/skill-10-observed"/(key+".json"))
        q,=[v for v in source if v["id"]==option and v["stamp"]==t]
        if q["stamp"]>q["release"]+.00001 or q["scene"]!=period:
            raise ValueError("future information")
        a=q["actor"]
        def lane(r):
            b,state,distance,forward=r
            d=math.dist(points[a][1:3],points[b][1:3])
            if abs(d-distance)>.01 or not (points[a][3] and points[b][3]):
                raise ValueError("mismatched sample or imputed target")
            return dict(track=b,state=state,distance=round(distance,2),progress=round(forward,2))
        decision=dict(side=q["side"],carrier=a,target=lane(q["choice"]),other=lane(q["first"]),
                      rank=q["rank"],outcome=q["outcome"],release=q["release"])
        if q["target"]!=decision["target"]["track"] or q["rank"]==1:
            raise ValueError("intended vs alternative")
        result.update(lane=decision)
    return result


def cases():
    return [observe(*q)for q in CASES]


if __name__=="__main__":
    for c in cases():
        print(c["title"],c["focus"],c.get("lane")or c.get("press")or c["plan"])
