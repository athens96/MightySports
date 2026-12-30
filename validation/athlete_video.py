"""Dense video measurements on the same paused cameras, with a paired 1 Hz assertion."""
from __future__ import annotations
import argparse
import time

import cv2 as cv
import numpy as np

from common import HERE,CACHE,load,save,guard
import aerial_frames as source
import aerial_peaks as features
import aerial_train as trained
import aerial_samples as samples
import camera_team as team

TAG="athlete-images"
HZ=6
N=source.SECONDS*HZ
SUBSETS=("learn","tune",*source.SPLITS)


def clock(meta):
    ticks,ids=source.indices(meta)
    selected=np.searchsorted(ticks*HZ,np.arange(N)*1_000_000,side="right")-1
    if not np.array_equal(selected[3::6],ids) or min(np.diff(selected))<=0 or selected[0]!=0:
        raise ValueError("bad PTS")
    return ticks,selected


def frames(meta):
    ticks,ids=clock(meta)
    path=source.run.filename(meta)
    cap=cv.VideoCapture(str(path),cv.CAP_FFMPEG,[cv.CAP_PROP_N_THREADS,2])
    if not cap.isOpened()or cap.get(cv.CAP_PROP_FRAME_COUNT)!=meta["n"]:
        raise ValueError("unexpected clip")
    i=-1
    before=None
    try:
        for index in ids:
            while i<index:
                if not cap.grab():
                    raise ValueError("truncated clip")
                i+=1
            ok,img=cap.retrieve()
            if not ok or img.shape!=(meta["height"],meta["width"],3):
                raise ValueError("broken frame")
            if abs(1000*cap.get(cv.CAP_PROP_POS_MSEC)-ticks[i])>2 or abs(cap.get(cv.CAP_PROP_POS_FRAMES)-i-1)>.001:
                raise ValueError("unexpected timestamp")
            yield i,int(ticks[i]),img if before is None else before,img
            before=img
    finally:
        cap.release()


def predict(meta,detector,decider,labels,cut):
    # Each batch is evaluated independently. It does not supply any other time's features to the forest.
    raw=detector.predict(labels,"motion",meta)
    group=decider.getVotes(labels["static"],0)
    assert list(group[0])==[0,1] and np.all(group[1:].sum(1)==trained.TREES)
    out=[]
    for i,us in labels["timestamps"]:
        loc=np.flatnonzero(labels["index"]==i)
        p=raw[loc]
        keep=cv.dnn.NMSBoxes(p[:,:4].tolist(),p[:,4].tolist(),0.,.35)
        ids=np.asarray(keep,int).reshape(-1)
        chosen=ids[p[ids,4]>=cut]
        out.append(dict(i=i,pts=us,boxes=p[chosen].tolist(),votes=group[loc[chosen]+1,0].tolist()))
    return out


def analyse(meta,bundle):
    classifier,models,info=bundle
    cut=info["models"]["motion"]["metrics"]["cutoff"]
    rows=[]
    pieces=[]
    ticks=[]
    for i,us,b,a in frames(meta):
        p,x,m=features.descriptors(meta["camera"],b,a)
        pieces.append((np.full(len(p),i,dtype=np.int32),p,x,m))
        ticks.append((i,us))
        if len(pieces)==30:
            values={k:np.concatenate(v) for k,v in zip(("index","boxes","static","motion"),zip(*pieces,strict=True),strict=True)}
            rows.extend(predict(meta,models["motion"],classifier,dict(**values,timestamps=ticks),cut))
            pieces.clear()
            ticks.clear()
    assert not pieces and len(rows)==N
    return rows


def check(meta,doc,rev):
    key=meta["seq"]
    if doc["key"]!=key or doc["digest"]!=meta["digest"] or doc["revision"]!=rev:
        raise ValueError("stale processing")
    ticks,ids=clock(meta)
    if not np.array_equal([r["i"]for r in doc["records"]],ids)or not np.array_equal(
        [r["pts"] for r in doc["records"]],ticks[ids]):
        raise ValueError("wrong samples")
    for r in doc["records"]:
        if not len(r["boxes"])==len(r["votes"]) or not all(0<=v<=64 for v in r["votes"]):
            raise ValueError("missing predictions")
    if source.group(meta)in source.SPLITS:
        pred=load(CACHE/trained.TAG/"predictions"/(key+".json"))
        votes=load(CACHE/team.TAG/"predictions"/(key+".json"))
        if pred["version"]!=rev["trained"]or votes["version"]!=rev["team"]:
            raise ValueError("different 1 Hz models")
        for q,p,v in zip(doc["records"][3::6],pred["frames"],votes["frames"],strict=True):
            if not (q["i"]==p["i"]==v["i"]and q["boxes"]==p["motion"]["people"]and q["votes"]==v["motion"]):
                raise ValueError("not identical to paired run")


def revision():
    extra=guard(TAG,[HERE/k for k in ("athlete_video.py","ATHLETE_VIDEO.md","aerial_frames.py","camera_team.py",
                       "aerial_train.py","aerial_samples.py","aerial_peaks.py","score_video.py")])
    return dict(local=extra,trained=trained.signature(),team=team.signature(),feature=samples.version())


def path(meta):
    return CACHE/TAG/(meta["seq"]+".json")


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",choices=SUBSETS,nargs="+",default=SUBSETS)
    args=cli.parse_args()
    cv.setNumThreads(1)
    rev=revision()
    nets={k:team.model(k,rev["feature"],rev["trained"],rev["team"])for k in trained.VIEWS}
    start=time.monotonic()
    rows=source.source_list(args.part)
    for j,q in enumerate(rows,1):
        key=q["seq"]
        if path(q).exists():
            check(q,load(path(q)),rev)
            continue
        info=dict(key=key,digest=q["digest"],revision=rev,records=analyse(q,nets[q["camera"]]))
        check(q,info,rev)
        save(path(q),info)
        print(j,len(rows),key,len(info["records"]),sum(len(r["boxes"])for r in info["records"]),
              round(time.monotonic()-start,2),flush=True)
    assert rev==revision()


if __name__=="__main__":
    main()

