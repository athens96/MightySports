"""Compute the actual player cards on the original observation series."""
from __future__ import annotations

from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import HERE, SOCCER, CACHE, OUT, load, save, file_hash, guard
from feeds import games, BASE
import playback

TAG="player-half"
FIXTURES=tuple(k for k in games() if k.isdigit())
ARMS=((10,True),(10,False),(5,True),(5,False))
INDEX=OUT/TAG/"index.json"


def require(x,message):
    if not x:
        raise ValueError(message)


def version():
    return dict(code=guard(TAG,[HERE/n for n in ("player_half.py","player_half.mjs","PLAYER_INPUT.md",
                     "common.py","feeds.py","playback.py","desk.mjs")]),app=playback.versions())


def source(key,rate,visible,rev):
    log=playback.path(key,rate,visible)
    meta=BASE/(key+".json")
    return dict(key=key,rate=rate,visible=visible,rev=rev,meta=file_hash(meta),
                feed=file_hash(BASE/(key+".npz")),events=file_hash(log))


def path(key,rate,visible):
    return CACHE/TAG/playback.path(key,rate,visible).name


def check(it,meta):
    periods=it["periods"]
    require(len(periods)==2 and sum(p["ticks"] for p in periods)>0,"both halves")
    for h,q in enumerate(periods,1):
        tags={r["id"] for r in q["players"]}
        require(q["scene"]==h and len(tags)==len(q["players"]),"duplicated player")
        require(q["cuts"]>0 and q["start"]<q["end"],"period length")
        for r in q["players"]:
            v=r["windows"]
            require(0<r["id"]<=len(meta["players"])and meta["players"][r["id"]-1]["side"]==r["team"],"team")
            require(len(v)==q["cuts"] and sum(r["zones"])==r["visible"]==sum(t["visible"] for t in v)
                and r["points"]>=r["visible"]>=r["held"]>=r["marked"]
                and r["flank"]==r["zones"][0]+r["zones"][2] and r["passes"]>=r["short"],"appearance totals")


def deliver(m,hz,rows,events):
    payload=playback.record(m,hz,rows,events)
    with tempfile.TemporaryFile(dir=CACHE) as f:
        f.write(json.dumps(payload,separators=(",",":"),ensure_ascii=False,allow_nan=False).encode())
        f.seek(0)
        return json.loads(subprocess.check_output(["node",str(HERE/"player_half.mjs"),str(SOCCER/"web")],
                         stdin=f,timeout=250))


def prepare(key,hz,visible,rev):
    target=path(key,hz,visible)
    stamp=source(key,hz,visible,rev)
    meta=load(BASE/(key+".json"))
    if target.exists():
        data=load(target)
        require(data["source"]==stamp,"different inputs")
    else:
        doc=load(playback.path(key,hz,visible))
        require(doc["version"]==dict(impl=rev["app"],inputs=stamp["meta"],
                     runner=file_hash(HERE/"playback.py"),desk=file_hash(HERE/"desk.mjs")),"prediction version")
        require((doc["key"],doc["rate"],doc["visible"])==(key,hz,visible),"wrong match")
        halves=[]
        for h,frames in groupby(playback.observations(meta,hz,visible),lambda r:r["scene"]):
            halves.append(deliver(meta,hz,list(frames),[e for e in doc["events"] if e["scene"]==h]))
        require(sum(q["ticks"] for q in halves)==doc["counts"]["frames"],"missing frame")
        data=dict(source=stamp,periods=halves)
    check(data,meta)
    if not target.exists():
        save(target,data)
    return file_hash(target)


def read(rev,manifest,key,hz,visible):
    target=path(key,hz,visible)
    require(file_hash(target)==manifest[target.name],"player card file")
    doc=load(target)
    require(doc["source"]==source(key,hz,visible,rev),"origin")
    check(doc,load(BASE/(key+".json")))
    return doc["periods"]


if __name__=="__main__":
    started=time.monotonic()
    rev=version()
    hashes={}
    require(len(FIXTURES)==20,"season sample")
    for key in FIXTURES:
        for hz,visible in ARMS:
            digest=prepare(key,hz,visible,rev)
            hashes[path(key,hz,visible).name]=digest
            print(len(hashes),key,hz,visible,round(time.monotonic()-started,1),flush=True)
    save(INDEX,dict(source=rev,files=hashes))

