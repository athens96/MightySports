"""Produce immutable pass and tactical decisions before looking at the event references."""
from __future__ import annotations

import argparse
import collections
import json
import math
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np
from common import CACHE,HERE,SOCCER,file_hash,guard,load,save
from feeds import BASE,games,source
from coordinate_match import identified
from football.possession import CoordinateLog,contact_radius

TAG="coordinate"
PRED=CACHE/TAG


def selected(meta,rate,visible):
    key=meta["key"]
    with np.load(BASE/(key+".npz"),allow_pickle=False) as doc:
        t=doc["t"]
        if rate not in (5,10,25) or rate>meta["rate"]:
            raise ValueError("sampling")
        buckets=np.floor(t*rate+1e-6)
        choose=np.r_[True,np.diff(buckets)>0]
        if np.any(np.diff(buckets)<0):
            raise ValueError("time order")
        xy=doc["xy"][choose]
        if visible:
            xy[~doc["seen"][choose]]=np.nan
        return t[choose],doc["period"][choose],xy


def observations(meta,rate,visible):
    ticks,per,xy=selected(meta,rate,visible)
    entities=[None]+[(i,p["side"],"keeper"if p["keeper"] else "player") for i,p in enumerate(meta["players"],1)]
    radius=contact_radius(rate)
    all_xy=np.round(xy.astype("f8"),3)
    for t,half,frame in zip(ticks.tolist(),per.tolist(),all_xy,strict=True):
        pairs=frame.tolist()
        people=[]
        for i in range(1,len(pairs)):
            x,y=pairs[i]
            if not math.isfinite(x):
                continue
            sx,sy=round(x*10),round(y*10)
            people.append([*entities[i],sx-4,sy-13,sx+4,sy,x,y])
        ball=pairs[0] if math.isfinite(pairs[0][0]) else None
        yield dict(t=t,period="전반" if half==1 else "후반",scene=half,state="play",map=True,calibrated=True,p=people,
                   owner=identified(people,ball,radius,margin=0.25),
                   b=[round(ball[0]*10,1),round(ball[1]*10,1),1,"coordinates",*ball]if ball else [])


def path(key,rate,visible):
    return PRED/(f"{key}-{rate}-"+("observed" if visible else "all")+".json")


def record(meta,rate,rows,events):
    start=rows[0]["t"]
    stop=rows[-1]["t"]+1/rate
    scene=rows[0]["scene"]
    return dict(version=1,fps=rate,homeDirection=meta["directions"][scene-1],
                settings=dict(start=start,end=stop,home="홈",away="원정",skip=[],mode="detail",ocr=False,shirts=False,pose="off"),
                info=dict(sampleWidth=1050,sampleHeight=680,duration=stop,name=meta["title"]),
                projection={"method":"coordinates"},frames=rows,events=events,colors=["#15705f","#ba4b24"])


def tactics(data):
    with tempfile.TemporaryFile(dir=CACHE) as stream:
        stream.write(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
        stream.seek(0)
        result=subprocess.check_output(["node",str(HERE/"desk.mjs"),str(SOCCER/"web")],stdin=stream,timeout=240)
    return json.loads(result)


def replay(meta,rate,visible,board):
    import itertools
    log=CoordinateLog(rate)
    events=[]
    count=collections.Counter()
    rows=collections.defaultdict(list)
    for period,batch in itertools.groupby(observations(meta,rate,visible),lambda f:f["scene"]):
        local=[]
        for frame in batch:
            log.step(frame)
            count["frames"]+=1
            count["ball"]+=int(bool(frame["b"]))
            count["owner"]+=int(frame["owner"] is not None)
            count["players"]+=len(frame["p"])
            if board:
                local.append(frame)
        new=[dict(e,id=f"v{i}") for i,e in enumerate(log.events[len(events):],len(events))]
        events.extend(new)
        if board:
            payload=record(meta,rate,local,new)
            for name,items in tactics(payload).items():
                rows[name].extend(items)
            del payload
            local.clear()
    for e in events:
        if not e["from"]<e["t"]<e["known"]:
            raise ValueError("noncausal event")
    return dict(key=meta["key"],rate=rate,visible=visible,counts=dict(count),events=events,board=dict(rows))


def versions():
    files=[SOCCER/"tools/coordinate_match.py",*(SOCCER/"src/football").glob("*.py"),*(SOCCER/"web").glob("*.mjs")]
    return guard(TAG,files)


def predict(key,rate,visible,signature):
    began=time.monotonic()
    out=path(key,rate,visible)
    meta=load(BASE/(key+".json"))
    version=dict(impl=signature,inputs=file_hash(BASE/(key+".json")),runner=file_hash(Path(__file__)),desk=file_hash(HERE/"desk.mjs"))
    if out.exists():
        if load(out)["version"]!=version:
            raise ValueError(str(out)+" incompatible source")
        return
    data=replay(meta,rate,visible,board=rate==10)
    data["version"]=version
    save(out,data)
    types=collections.Counter(q["type"]for q in data["events"])
    print("inference",key,rate,"observed"if visible else "all",dict(types),
          {k:len(v) for k,v in data["board"].items()},round(time.monotonic()-began,1),flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("keys",nargs="*")
    ap.add_argument("--rates",nargs="+",type=int,default=[10])
    args=ap.parse_args()
    revision=versions()
    for rate in args.rates:
        for key in args.keys or games():
            if key not in games():
                raise ValueError(key)
            if source(key)=="skill" and rate>10:
                continue
            for visible in ([True,False] if source(key)=="skill" else [False]):
                predict(key,rate,visible,revision)

