"""Validate on the fixed split before scoring any chosen tracker on the two test matches."""
from __future__ import annotations

import argparse
import time
import numpy as np

from common import HERE,OUT,SOCCER,STUDIO,guard,file_hash,load,save
import panorama_media as media
import panorama_run as app
import panorama_score as score
import wide_tiles as tiles
import wide_tracker as tracker

TAG="wide-score"
CHOICE="wide-selection"
ARMS=("app","whole","tiles","linked","live","review")
PAIRS=(("app","tiles"),("whole","tiles"),("tiles","linked"),("linked","live"),("linked","review"))


def revision():
    return guard(TAG,[HERE/f for f in ("PANORAMA_LAB.md","PANORAMA_TRACK.md","wide_score.py","wide_tracker.py",
             "wide_tiles.py","panorama_score.py","panorama_media.py","panorama_run.py","stability.py")]+
             [SOCCER/"src/football/tracks.py",STUDIO/"tools/court_audit.py"])


def raw(meta):
    frame_ids=tiles.clock(meta)
    times=[i/tiles.HZ for i,k in frame_ids]
    indices=[k for i,k in frame_ids]
    rows=tiles.read(meta,tiles.revision())
    return times,indices,rows


def truth_rows(meta,indices):
    return media.table(meta)[indices]


def augment(samples,truth,meta):
    w,h=meta["width"],meta["height"]
    pred=tp=0
    for frame,labels in zip(samples,truth,strict=True):
        players=frame["players"]
        extras=[r["extra"] for r in players]
        if not any(extras):
            continue
        rect=score.detections(frame,w,h)
        i,j=score.match(score.overlap(labels,rect),.5)
        pred+=sum(extras)
        tp+=sum(extras[x] for x in j)
    return dict(pred=pred,hit=tp)


def measure(meta,indices,rows,truth,expanded=False):
    doc,links=score.assess(rows,truth,meta)
    doc["windows"]=score.temporal(links,indices,tiles.HZ)
    doc["extra"]=augment(rows,truth,meta) if expanded else dict(pred=0,hit=0)
    return doc,links


def value(doc):
    w=doc["windows"]["1"]
    i=doc["identity"]
    return (2*i["tp"]/(i["pred"]+i["ref"]),w["continuous"]/w["eligible"])


def training_inputs(meta):
    allowed=media.SPLITS["validation"]
    docs={k:d for k,d in meta.items()if d["split"]=="validation"}
    if tuple(d["match"]for d in docs.values())!=allowed:
        raise ValueError("wrong tune split")
    return docs


def inputs(records,rev):
    return dict(engine=rev,raw={k:file_hash(tiles.path(k))for k in records},
                ground=file_hash(media.MOT/"annotations/boxes.parquet"))


def select(methods):
    # Python's max preserves the first item in a tie.
    stats={}
    for mode in tracker.OPTIONS:
        avg=np.mean([value(c[mode])for c in methods.values()],axis=0)
        stats[mode]=dict(id=float(avg[0]),continuous=float(avg[1]))
    picked=max(stats,key=lambda k:(stats[k]["id"],stats[k]["continuous"]))
    return dict(averages=stats,chosen=picked)


def tune():
    rev=revision()
    groups=training_inputs(media.media())
    scores={}
    for k,meta in groups.items():
        ticks,indices,rows=raw(meta)
        boxes=[x["tiles"]for x in rows]
        y=truth_rows(meta,indices)
        by={}
        for option in tracker.OPTIONS:
            ids=tracker.assign(boxes,ticks,option)
            samples=tracker.samples(meta,boxes,ids,ticks)
            doc,_=measure(meta,indices,samples,y)
            by[option]={p:doc[p]for p in ("identity","player","windows")}
            print(k,option,*value(doc),flush=True)
        if any(d["player"]!=by["current"]["player"]for d in by.values()):
            raise ValueError("positions changed")
        scores[k]=by
    if revision()!=rev:
        raise RuntimeError("analyzer changed")
    selected=select(scores)
    print("selection",selected["chosen"],flush=True)
    save(OUT/(CHOICE+".json"),dict(version=inputs(groups,rev),matches=scores,**selected))


def choice(meta,rev):
    d=load(OUT/(CHOICE+".json"))
    ok=training_inputs(meta)
    decision=select(d["matches"])
    if (d["version"]!=inputs(ok,rev) or set(d["matches"])!=set(ok)
            or d["chosen"]!=decision["chosen"] or d["averages"]!=decision["averages"]):
        raise ValueError("incorrect selection")
    return d


def base(meta):
    product=app.read("standard",meta,app.revision())
    stream=score.samples(product)
    subset=[stream[k] for k,_ in tiles.clock(meta)]
    if not all(abs(frame["t"]-k/tiles.HZ)<.000051 for frame,(k,_) in zip(subset,tiles.clock(meta),strict=True)):
        raise ValueError("input sample rate")
    return subset


def extras_equal(docs,k):
    n=docs[k]["extra"]["pred"]
    if docs[k]["player"]["pred"]!=docs["linked"]["player"]["pred"]+n or docs[k]["extra"]["hit"]>n:
        raise ValueError("extra accounting mismatch")


def trace_pair(a,b):
    x,y=a>=0,b>=0
    changed=dict(both=int((x&y).sum()),first=int((x&~y).sum()),second=int((y&~x).sum()),
                 neither=int((~x&~y).sum()))
    def ok(z):
        w=np.lib.stride_tricks.sliding_window_view(z,tiles.HZ+1,axis=0)
        return (w[:,:,0]>=0)&(w==w[:,:,:1]).all(axis=-1)
    l,r=ok(a),ok(b)
    return dict(screen=changed,second=dict(both=int((l&r).sum()),first=int((l&~r).sum()),second=int((r&~l).sum()),
                                           neither=int((~l&~r).sum())))


def compare(meta,model):
    times,indices,rows=raw(meta)
    positions=[x["tiles"]for x in rows]
    whole=[x["whole"]for x in rows]
    wh=(meta["width"],meta["height"])
    ids=tracker.assign(positions,times,model["chosen"])
    tests={"app":base(meta),
           "whole":tracker.samples(meta,whole,tracker.basic(whole,times),times),
           "tiles":tracker.samples(meta,positions,tracker.basic(positions,times),times),
           "linked":tracker.samples(meta,positions,ids,times),
           "live":tracker.samples(meta,positions,ids,times,tracker.live(positions,ids,times,wh)),
           "review":tracker.samples(meta,positions,ids,times,tracker.after(positions,ids,times,wh))}
    y=truth_rows(meta,indices)
    docs={}
    traces={}
    for key,sequence in tests.items():
        doc,found=measure(meta,indices,sequence,y,key in ("live","review"))
        docs[key]=doc
        traces[key]=found
    if docs["tiles"]["player"]!=docs["linked"]["player"]:
        raise ValueError("post-processor moved observations")
    for key in ("live","review"):
        extras_equal(docs,key)
    if meta["split"]=="validation":
        chosen=model["matches"][meta["seq"]][model["chosen"]]
        if any(docs["linked"][metric]!=val for metric,val in chosen.items()):
            raise ValueError("evaluation deviates from selected variant")
    paired={a+"-"+b:trace_pair(traces[a],traces[b]) for a,b in PAIRS}
    return dict(docs=docs,paired=paired)


def signature(meta,rev):
    return dict(meta=meta,engine=rev,plan=file_hash(OUT/(CHOICE+".json")),pipeline=file_hash(app.path("standard",meta["seq"])),
        positions=file_hash(tiles.path(meta["seq"])))


def path(key):
    return OUT/TAG/(key+".json")


def read(meta,rev):
    d=load(path(meta["seq"]))
    if d["version"]!=signature(meta,rev):
        raise ValueError("different run")
    return d


def study(chosen):
    rev=revision()
    meta=media.media()
    applied=choice(meta,rev)
    start=time.monotonic()
    for key,m in meta.items():
        if chosen and m["split"] not in chosen:
            continue
        if not path(key).exists():
            rec=compare(m,applied)
            save(path(key),dict(version=signature(m,rev),**rec))
        d=read(m,rev)
        print(m["split"],key,[(k,d["docs"][k]["player"]["tp"])for k in ARMS],round(time.monotonic()-start,2),flush=True)
    if rev!=revision():
        raise ValueError("different evaluation")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--tune",action="store_true")
    cli.add_argument("--split",action="append",choices=media.SPLITS)
    opts=cli.parse_args()
    if opts.tune:
        if opts.split:
            cli.error("tuning uses validation only")
        tune()
    else:
        study(opts.split)

