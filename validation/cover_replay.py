"""Rebuild strictly observed histories behind the existing per-second compact calls."""
from __future__ import annotations

import time
from collections import Counter

import numpy as np

from common import HERE,SOCCER,OUT,CACHE,file_hash,guard,save,load
from feeds import BASE,games,source
from live_plan import TARGET,group
from playback import selected,versions
from cover_points import RATES,SIDES,on_field,pack


TAG="cover-replay"
FOLDER=CACHE/TAG


def keys():
    return [key for key in games() if source(key)=="skill"]


def inputs(key,rate):
    return TARGET/group(key,rate,True)/(key+".json")


def version(key,rate,code):
    return dict(code=code,decisions=file_hash(inputs(key,rate)),roster=file_hash(BASE/(key+".json")),
                coordinates=file_hash(BASE/(key+".npz")))


def capture(key,rate,identity,engine):
    feed=load(inputs(key,rate))
    marker=feed["version"]
    if not (feed["visible"] is True and feed["rate"]==rate and marker["impl"]==engine
            and marker["inputs"]==identity["roster"] and marker["xy"]==identity["coordinates"]
            and marker["runner"]==file_hash(HERE/"plan_check.mjs")
            and marker["adapter"]==file_hash(HERE/"desk_batch.py")
            and marker["playback"]==file_hash(HERE/"playback.py")):
        raise ValueError("stale board input")
    meta=load(BASE/(key+".json"))
    ids={s:[i for i,p in enumerate(meta["players"],1)if p["side"]==s and not p["keeper"]] for s in SIDES}
    times,period,points=selected(meta,rate,True)
    if len(times)!=feed["frames"]:
        raise ValueError("different selected frames")
    ticks=np.rint(times*10).astype(int)
    if not np.allclose(times*10,ticks,rtol=0,atol=1e-6):
        raise ValueError("clock is off the input decisecond grid")
    visible=[]
    future=[]
    for h in (1,2):
        count=0
        half={s:{} for s in SIDES}
        ball={}
        indices=np.flatnonzero(period==h)
        for i,q in zip(indices,np.round(points[indices].astype("f8"),3).tolist(),strict=True):
            tick=int(ticks[i])
            if tick in ball:
                raise ValueError("repeated tick")
            ball[tick]=q[0] if on_field(*q[0]) else None
            for s in SIDES:
                half[s][tick]={j:q[j]for j in ids[s]if on_field(*q[j])}
            count+=tick%10==0
        calls=[r for r in feed["decisions"]if r[0]==h]
        if len(calls)!=count:
            raise ValueError("different exposure")
        records,later=pack(half,ball,calls,rate)
        visible.extend(records)
        future.extend(later)
    return dict(game=key,hz=rate,clubs=sorted(meta["sides"]),title=meta["title"],seconds=len(feed["decisions"]),
                signature=identity,records=visible),future


def main():
    engine=versions()
    code=guard(TAG,[HERE/name for name in ("cover_points.py","cover_replay.py","COVER_CHECK.md",
                 "plan_check.mjs","desk_batch.py","live_plan.py","playback.py","feeds.py")])
    start=time.monotonic()
    for key in keys():
        for rate in RATES:
            identity=version(key,rate,code)
            path=FOLDER/str(rate)/(key+".json")
            after=FOLDER/(str(rate)+"-after")/(key+".json")
            manifest=OUT/TAG/str(rate)/(key+".json")
            if manifest.is_file():
                old=load(manifest)
                if old["signature"]!=identity or old["records"]!=file_hash(path) or old["later"]!=file_hash(after):
                    raise ValueError("changed cover data")
                continue
            d,later=capture(key,rate,identity,engine)
            save(path,d)
            save(after,later)
            calls=dict(Counter(row[3] for row in d["records"]))
            save(manifest,dict(signature=identity,records=file_hash(path),later=file_hash(after),calls=calls))
            print(key,rate,d["seconds"],calls,round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()

