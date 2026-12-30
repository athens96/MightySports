"""Freeze selections on the middle three calibration files, then rank all later candidates."""
from __future__ import annotations
import argparse
import time

import numpy as np
from common import HERE,CACHE,load,save,file_hash,guard,rates
import remote_path as path
import remote_read as images
import aerial_reference as truth
import score_orb as scorer

TAG="remote-path"
CHOICES=CACHE/TAG/"cutoffs.json"


def revision():
    return guard(TAG,[HERE/f for f in ("remote_compute.py","remote_path.py","remote_read.py","REMOTE_PATH.md",
        "REMOTE_SCORE.md","score_orb.py","orb_train.py","orb_features.py","aerial_sensor.py","aerial_reference.py")])


def choose(scores,hits,arm):
    cuts=np.arange(65) if arm=="peak"else np.arange(-32,107)/10.
    selected=np.asarray(scores)[None]>=cuts[:,None]
    success=(selected & np.asarray(hits,bool)[None]).sum(axis=1)
    calls=selected.sum(axis=1)
    refs=len(hits)
    f=2*success/(calls+refs)
    i=np.flatnonzero(f==f.max())[-1]
    return dict(minimum=float(cuts[i]),**rates(int(success[i]),int(calls[i]),refs))


def check_prefix(camera,raw,results):
    for count in (1,3,12,77,173):
        truncated=path.analyse(camera,raw[:count])
        for j,p in enumerate(truncated):
            for k in path.MODES:
                if k!="review"or j+path.DELAY<count:
                    if p[k]!=results[j][k]:
                        raise ValueError("unexpected future dependence")


def training(camera,stamp):
    series={k:[]for k in path.MODES}
    matched={k:[]for k in path.MODES}
    files=images.ball.rows(camera,["tune"])
    assert len(files)==3 and all(images.src.group(q)=="tune"for q in files)
    for item in files:
        b,t=truth.matrices(item)
        rows=images.read(item,stamp)
        out=path.analyse(camera,rows)
        check_prefix(camera,rows,out)
        for r in out:
            i=r["i"]
            ref=b[i,-1]
            if not scorer.valid(ref):
                continue
            assert int(t[i])==r["pts"]
            for k in path.MODES:
                series[k].append(r[k]["score"])
                matched[k].append(scorer.event(ref,np.array(r[k]["xy"]))[0]=="T")
    settings={k:choose(series[k],matched[k],k)for k in path.MODES}
    expected=load(images.ball.info_file(camera))["selection"]["motion"]
    if settings["peak"]!=expected:
        raise ValueError("changed reference for threshold")
    return dict(clips=[m["seq"]for m in files],settings=settings)


def dest(m):
    return CACHE/TAG/"output"/(m["seq"]+".json")


def classify(camera,raw,setting):
    results=path.analyse(camera,raw)
    for j,r in enumerate(results):
        for k in path.MODES:
            item=r[k]
            show=item["score"]>=setting[k]["minimum"]
            item["show"]=bool(show)
            if k!="review"and item["known"]!=r["pts"]:
                raise ValueError("online output lag")
            if item["known"]!=raw[min(j+(path.DELAY if k=="review"else 0),len(raw)-1)]["pts"]:
                raise ValueError("unexpected delay")
    return results


def read(m,signature):
    doc=load(dest(m))
    if (doc["key"],doc["source"],doc["signature"])!=(m["seq"],file_hash(images.path(m)),signature):
        raise ValueError("stale results")
    return doc["rows"]


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--part",nargs="+",choices=("select","existing","hold"),default=["select","existing","hold"])
    args=parser.parse_args()
    t=time.monotonic()
    sig=revision()
    inputs=images.versions()
    if "select"in args.part:
        selection={camera:training(camera,inputs)for camera in images.ball.CAMERAS}
        info=dict(choices=selection,inputs=inputs,stamp=sig)
        if CHOICES.exists()and load(CHOICES)!=info:
            raise ValueError("chosen settings differ")
        save(CHOICES,info)
        print("selected",[(cam,[v["minimum"]for v in q["settings"].values()]) for cam,q in selection.items()],flush=True)
    info=load(CHOICES)
    if (info["inputs"],info["stamp"])!=(inputs,sig):
        raise ValueError("method changed")
    key=file_hash(CHOICES)
    clips=[]
    if "existing"in args.part:
        clips.extend(images.src.source_list(["val","test","tune"]))
    if "hold"in args.part:
        clips.extend(images.sets()[0])
    for j,m in enumerate(clips,1):
        camera=m["camera"]
        raw=images.read(m,inputs)
        results=classify(camera,raw,info["choices"][camera]["settings"])
        save(dest(m),dict(key=m["seq"],source=file_hash(images.path(m)),signature=key,rows=results))
        if not j%10 or j==len(clips):
            print(j,len(clips),m["seq"],round(time.monotonic()-t,1),flush=True)
    assert sig==revision()and inputs==images.versions()


if __name__=="__main__":
    main()

