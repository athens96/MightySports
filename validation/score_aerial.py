"""Score original aerial images. Do not infer events from the separate sensor stream."""
from __future__ import annotations
import json
import numpy as np
from common import OUT,STUDIO,HERE,guard,load,save,rates
import aerial_run as run
import aerial_reference as ref
import score_video as primary
import stability
from matchers import assign

TAG="aerial-score"


def valid(b):
    return (np.isfinite(b).all(axis=-1)&(b[...,:2]>=0).all(axis=-1)&(b[...,2:]>0).all(axis=-1))


def above_distance(samples,targets,w,h):
    """Additional one-to-one center-distance criterion, in source pixels."""
    correspondence=0
    within12=0
    for f,boxes in zip(samples,targets,strict=True):
        ball=boxes[-1]
        if f["ball"] and valid(ball):
            b=f["ball"]
            u=(b["u"]*w,b["v"]*h)
            within12+=int(np.linalg.norm(u-(ball[:2]+ball[2:]/2))<=12.)
        if not f["players"]:
            continue
        chosen=boxes[:-1][valid(boxes[:-1])]
        points=np.asarray([[p["u"]*w,(p["v"]-p["h"]/2)*h] for p in f["players"]])
        delta=points[:,None]-(chosen[:,:2]+chosen[:,2:]/2)
        radius=np.linalg.norm(chosen[:,2:],axis=1)/2
        dist=np.linalg.norm(delta,axis=-1)
        correspondence+=len(assign(np.where(dist<=radius,dist,np.inf)))
    return correspondence,within12


def score(row,rev):
    raw=load(run.output(row))
    run.verify(raw,row,rev)
    seq=row["seq"]
    a=load(OUT/ref.TAG/(seq+".json"))
    assert row["digest"]==a["digest"]
    labels,ticks=ref.matrices(a)
    samples,idx=primary.prepare(raw,run.filename(row))
    assert all(ticks[i]<=round(s["t"]*6)*1_000_000/6+1e-6 for i,s in zip(idx,samples,strict=True))
    result=primary.score(raw,labels,prepared=(samples,idx))
    if row["split"]=="test":
        prev=load(OUT/run.PREVIOUS/(seq+".json"))
        old={k:v for k,v in prev.items()if k!="mirror"}
        canonical=json.loads(json.dumps(result,allow_nan=False))
        if canonical!=old:
            raise ValueError(("test fixture differs",seq,[k for k in old if old[k]!=canonical[k]]))
    w,h=row["width"],row["height"]
    windows=stability.evaluate(samples,idx,labels,w,h,6,row["fps"],result)
    player_center,ball_center=above_distance(samples,labels[idx],w,h)
    b,p=result["ball"],result["player"]
    assert int(valid(labels[idx,:22]).sum())==p["ref"] and int(valid(labels[idx,-1]).sum())==b["ref"]
    output=raw["result"]
    stream=output["frames"]
    effective=dict(play=sum(f["state"]=="play"for f in stream),
                   mapped=sum(bool(f["map"])for f in stream),
                   withAny=sum(bool(s["players"])for s in samples),
                   owner=sum(f["owner"] is not None for f in stream),
                   anyBall=sum(bool(f["b"])for f in stream),
                   actions=len(output["events"]))
    assert (effective["play"],effective["mapped"],effective["anyBall"])==tuple(output["summary"][k]for k in ("play","map","ball"))
    assert len(result["tests"])==len(stream)
    return dict(key=seq,camera=row["camera"],split=row["split"],start=int(seq.split("_")[-2]),
                frames=a["n"],tail=a["held"],samples=len(stream),**effective,
                player=p,center=rates(player_center,p["pred"],p["ref"]),identity=result["id"],
                ball=b,within12=rates(ball_center,b["pred"],b["ref"]),unmarked=result["unlabelled"],
                delivered=dict(ids=result["identity"]["ids"],changes=result["identity"]["changes"],
                               known=result["team"]["correct"],unknown=result["team"]["unknown"]),
                status=result["status"],windows=windows,
                profile=dict(tallies=[min(99,len(f["players"]))for f in samples],
                             status="".join({"play":"P","off":"O","close":"C"}.get(f["status"],"R")for f in samples),
                             ball="".join("H"if f["hit"]else"F"if f["call"]and f["known"]else
                                          "D"if f["call"]else"M"if f["known"]else"N"for f in result["tests"])))


def run_all():
    guard(TAG,[HERE/name for name in ("score_aerial.py","score_video.py","SOCCERTRACK.md","stability.py",
                                      "aerial_reference.py","aerial_run.py","matchers.py")]+[STUDIO/"tools/court_audit.py"])
    rev=run.revision()
    for row in run.sources():
        doc=score(row,rev)
        save(OUT/TAG/(row["seq"]+".json"),doc)
        print(row["seq"],doc["play"],doc["mapped"],doc["ball"]["tp"],doc["player"]["tp"],doc["center"]["tp"],flush=True)


if __name__=="__main__":
    run_all()

