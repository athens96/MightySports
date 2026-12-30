"""Produce fresh, camera-matched ball and athlete candidates with no annotations in caller."""
from __future__ import annotations
import argparse
import time
import cv2 as cv
import numpy as np

from common import HERE,CACHE,load,save,guard,file_hash
import aerial_frames as src
import athlete_video as player
import athlete_track as track
import orb_samples as obs
import orb_train as ball

TAG="remote-input"
MODES=("motion",)


def sets():
    more=[r for r in src.run.sources() if src.group(r) is None]
    first=[sorted((q for q in src.source_list() if q["camera"]==c),key=lambda r:r["seq"])[0]
              for c in ball.CAMERAS]
    if len(more)!=70 or any(q["split"]!="train"for q in more):
        raise ValueError("unexpected confirmation split")
    for m in more:
        a,b=map(int,m["seq"].split("_")[-2:])
        limit=1260 if m["camera"]==ball.CAMERAS[0]else 1380
        if not(270<=a<b<=limit and b-a==30):
            raise ValueError("time range")
    return more,first


def revision():
    return guard(TAG,[HERE/f for f in ("remote_read.py","REMOTE_PATH.md","orb_samples.py","orb_train.py",
                       "orb_features.py","athlete_track.py","athlete_video.py","aerial_frames.py",
                       "aerial_peaks.py","camera_team.py","aerial_train.py","aerial_sensor.py")])


def versions():
    return dict(local=revision(),player=player.revision(),track=track.revision(),features=obs.revision(),
                ball=ball.revision(),ids={m:file_hash(ball.info_file(m))for m in ball.CAMERAS})


def path(m):
    return CACHE/TAG/(m["seq"]+".json")


def models(cam,v):
    sig=v["player"]
    people=player.team.model(cam,sig["feature"],sig["trained"],sig["team"])
    forest,info=ball.restore(cam)
    if info["features"]!=v["features"] or info["revision"]!=v["ball"]:
        raise ValueError("incompatible versions")
    return people,{k:forest[k] for k in MODES}


def choose(d,votes):
    for i,t,s in obs.chunks(d):
        ids=ball.ranks(d,votes,s,"motion")
        xy=d["xy"][s][ids]
        v=votes["motion"][s][ids]
        if len(ids)!=ball.KEEP:
            raise ValueError("fewer candidates than expected")
        yield dict(i=i,pts=t,xy=xy.tolist(),strength=v.tolist())


def read_images(m,bundle,v):
    networks,ensemble=bundle
    a=obs.analyse(m,v["features"])
    obs.check(a,m,v["features"])
    scores=ball.predict(a,ensemble)
    candidates=list(choose(a,scores))
    measurements=player.analyse(m,networks)
    info=dict(key=m["seq"],digest=m["digest"],revision=v["player"],records=measurements)
    player.check(m,info,v["player"])
    linked=list(track.series(m,measurements))
    motion=dict(input=v["player"],key=m["seq"],revision=v["track"],records=linked)
    track.check(motion,info,v["track"])
    if src.group(m) in src.SPLITS:
        d,all_votes=ball.read(m,v["features"])
        if not (np.array_equal(a["pts"],d["pts"]) and np.array_equal(a["xy"],d["xy"])
                and np.array_equal(all_votes["motion"],scores["motion"])):
            raise ValueError("not the same camera results")
        if info!=load(player.path(m)) or motion!=load(track.path(m)):
            raise ValueError("independent player run differs")
    return join(m,candidates,linked,v)


def join(m,moments,people,v):
    out=[]
    for a,b in zip(moments,people,strict=True):
        if (a["i"],a["pts"])!=(b["i"],b["pts"]):
            raise ValueError("mismatched camera time")
        out.append(dict(**a,forecast=b["forecast"],stable=b["stable"]))
    return dict(version=v,key=m["seq"],digest=m["digest"],records=out)


def load_old(m,v):
    d,counts=ball.read(m,v["features"])
    candidates=list(choose(d,counts))
    athletes=load(player.path(m))
    player.check(m,athletes,v["player"])
    links=load(track.path(m))
    track.check(links,athletes,v["track"])
    return join(m,candidates,links["records"],v)


def check(doc,row,v):
    if doc["key"]!=row["seq"] or doc["digest"]!=row["digest"] or doc["version"]!=v:
        raise ValueError("incorrect input")
    records=doc["records"]
    t,idx=player.clock(row)
    if [(q["i"],q["pts"])for q in records]!=list(zip(idx,t[idx],strict=True)):
        raise ValueError("invalid time grid")
    for q in records:
        if not (len(q["strength"])==len(q["xy"])==ball.KEEP and
                q["strength"]==sorted(q["strength"],reverse=True) and
                0<=q["strength"][-1]<=q["strength"][0]<=ball.N):
            raise ValueError("invalid ranking")
        if q["stable"]!=[p for p in q["forecast"]if p[4]==0]:
            raise ValueError("altered roles")


def read(m,v):
    d=load(path(m))
    check(d,m,v)
    return d["records"]


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--part",nargs="+",choices=["existing","hold"],default=["existing","hold"])
    args=p.parse_args()
    t=time.monotonic()
    cv.setNumThreads(1)
    v=versions()
    more,first=sets()
    nets={c:models(c,v) for c in ball.CAMERAS}
    if "existing"in args.part:
        for m in src.source_list(["tune","val","test"]):
            d=load_old(m,v)
            check(d,m,v)
            save(path(m),d)
        print("reused",44,round(time.monotonic()-t,1),flush=True)
    if "hold"in args.part:
        for j,m in enumerate(first+more,1):
            if m in first:
                d=read_images(m,nets[m["camera"]],v)
                if d!=load_old(m,v):
                    raise ValueError("differs from first evaluation")
            elif path(m).exists():
                read(m,v)
                continue
            else:
                d=read_images(m,nets[m["camera"]],v)
                check(d,m,v)
                save(path(m),d)
            print(j,len(first+more),m["seq"],len(d["records"]),round(time.monotonic()-t,1),flush=True)
    assert versions()==v


if __name__=="__main__":
    main()

