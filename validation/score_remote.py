"""Separate the influence of ball and athlete errors on geometric match summaries."""
from __future__ import annotations
from collections import Counter
import argparse
import time

import numpy as np

from common import OUT,HERE,guard,load,save,rates,file_hash
from aerial_reference import matrices,TAG as TRUTH
from score_teams import field
from score_aerial import valid
from score_orb import TAG as PREVIOUS
import remote_compute as runner
import remote_path as tracker
import remote_read as source

TAG="remote-score-v2"
CAMS=source.ball.CAMERAS
METHODS=tracker.MODES
TARGETS=("box","point","zone","turn","near","pressure")
SITUATIONS=("players","ball","both","loose")
OUTSIDE=-1
LIMIT=2.
ADVANTAGE=.6
RIVAL=5.
REQUIRED=7
GAP=6
MIN_SHIFT=3.
COS=np.cos(np.radians(30))


def section(meta):
    group=source.src.group(meta)
    if group in ("val","test","tune"):
        return group
    if group or meta["split"]!="train":
        raise ValueError("wrong clip")
    if meta["camera"]=="top_view":
        return "hold"
    return {"20200220":"early","20220220":"late"}[meta["seq"].split("_")[1]]


def location_metrics(ground,estimate,hit,scope):
    marked=np.asarray(ground,bool)&scope
    shown=np.asarray(estimate,bool)&scope
    correct=hit&shown&marked
    marks=np.where(~scope,"-",np.where(correct,"T",np.where(marked,
                   np.where(shown,"F","M"),np.where(shown,"D","N"))))
    return coded("".join(marks.tolist()))


def coded(marks):
    count=Counter(marks)
    if not set(count)<=set("TFMDN-"):
        raise ValueError("invalid states")
    return dict(**rates(count["T"],count["T"]+count["F"]+count["D"],count["T"]+count["F"]+count["M"]),
                scope=len(marks)-count["-"],different=count["F"],extra=count["D"],data=marks)


def grid(p):
    # A point on the final boundary belongs to the last band.
    return np.minimum(np.floor(p/[35.,68./3]),2.)


def movement(gold,valid_ref,observed,okay):
    a=gold[GAP:]-gold[:-GAP]
    b=observed[GAP:]-observed[:-GAP]
    x=np.linalg.norm(a,axis=1)
    y=np.linalg.norm(b,axis=1)
    targets=(x>=MIN_SHIFT)&valid_ref[GAP:]&valid_ref[:-GAP]
    pair=(y>1e-6)&okay[GAP:]&okay[:-GAP]
    correct=(a*b).sum(1)>=x*y*COS
    return location_metrics(targets,pair,correct,targets)


def teams(frames):
    counts=np.zeros((len(frames),2),int)
    xy=np.full((len(frames),2,11,2),np.nan)
    for j,r in enumerate(frames):
        for _,team,x,y,_ in r["forecast"]:
            if team not in (0,1) or counts[j,team]>=11:
                raise ValueError("roster overflow")
            xy[j,team,counts[j,team]]=(x,y)
            counts[j,team]+=1
    if not np.array_equal(counts,np.isfinite(xy).all(axis=-1).sum(2)):
        raise ValueError("invalid people")
    return xy


def context(ball,active,players,need=REQUIRED):
    if players.shape!=(len(ball),2,11,2) or len(active)!=len(ball):
        raise ValueError("shape")
    seen=np.isfinite(players).all(axis=3)
    sufficient=(seen.sum(2)>=need).all(1)
    ds=np.linalg.norm(players-ball[:,None,None],axis=3)
    near=np.where(seen,ds,np.inf).min(2)
    choice=near.argmin(axis=1)
    best=near.min(1)
    other=near.max(1)
    works=active&sufficient&(best<=LIMIT)&(other>=best+ADVANTAGE)
    side=np.where(works,choice,OUTSIDE)
    pressure=np.where(works&(other<=RIVAL),choice,OUTSIDE)
    return dict(near=side,pressure=pressure,enough=sufficient)


def tactical(ref,guess,available):
    out={}
    for k in ("near","pressure"):
        a,b=ref[k],guess[k]
        out[k]=location_metrics(a!=OUTSIDE,b!=OUTSIDE,a==b,available)
    if out["pressure"]["tp"]>out["near"]["tp"]:
        raise ValueError("wrong team")
    out["covered"]=int(np.sum(guess["enough"]&available))
    return out


def score_method(cam,arm,rows,b,gt_ball,inside,ref_context,availability,gt_players,people):
    chosen=[r[arm] for r in rows]
    display=np.asarray([q["show"]for q in chosen])
    xy=np.asarray([q["xy"]for q in chosen])
    known=valid(b)
    hit=np.all((xy>=b[:,:2])&(xy<=b[:,:2]+b[:,2:]),axis=1)
    measured=location_metrics(known,display,hit,known)
    unknown=int(np.sum(display&~known))
    projected=tracker.mapper(cam)(xy)
    okay=display&tracker.eligible(projected)
    error=np.linalg.norm(projected-gt_ball,axis=1)
    same=np.all(grid(gt_ball)==grid(projected),axis=1)
    point=location_metrics(inside,okay,error<=LIMIT,inside)
    lane=location_metrics(inside,okay,same,inside)
    vec=movement(gt_ball,inside,projected,okay)
    nearby=context(projected,okay,people)
    estimates=dict(players=context(gt_ball,inside,people),
                   ball=context(projected,okay,gt_players),
                   both=nearby,loose=context(projected,okay,people,need=1))
    dual={k:tactical(ref_context,v,availability) for k,v in estimates.items()}
    forecast=[int(v["known"]-r["pts"])for r,v in zip(rows,chosen,strict=True)]
    errors=error[inside&okay]
    assert len(errors)==point["pred"] and point["pred"]==lane["pred"]
    return dict(box=measured,top=int(np.sum(known&hit)),outside=unknown,
                shown=int(display.sum()),point=point,zone=lane,turn=vec,sides=dual,
                residual=np.round(errors,5).tolist(),delays=forecast,
                auto=[[*np.round(v,2).tolist(),int(tag),int(close)]
                      if use else None for v,tag,close,use in zip(projected,nearby["near"],
                          nearby["pressure"],okay,strict=True)])


def score(meta,key,stamp):
    a=source.read(meta,stamp)
    rows=runner.read(meta,key)
    labels=load(OUT/TRUTH/(meta["seq"]+".json"))
    marks=np.array(labels["index"][:22])//11
    if not np.array_equal(marks,np.repeat([0,1],11)):
        raise ValueError("unusable team order")
    frames,ticks=matrices(meta)
    ids=[r["i"]for r in rows]
    camera=meta["camera"]
    if not (len(ids)==180 and np.array_equal([r["pts"]for r in rows],ticks[ids])and
            [(r["i"],r["pts"])for r in rows]==[(r["i"],r["pts"])for r in a]):
        raise ValueError("different clocks")
    refs=frames[ids]
    b=refs[:,-1]
    gt_ball=tracker.mapper(camera)(np.where(valid(b)[:,None],b[:,:2]+b[:,2:]/2,np.nan))
    inside=valid(b)&tracker.eligible(gt_ball)
    gt_players=field(camera)(refs[:,:22]).reshape(-1,2,11,2)
    available=np.isfinite(gt_players).all(axis=(1,2,3))&inside
    ref=context(gt_ball,inside,gt_players,need=11)
    predicted=teams(a)
    values={name:score_method(camera,name,rows,b,gt_ball,inside,ref,available,gt_players,predicted)
             for name in METHODS}
    for k,v in values.items():
        if v["sides"]["players"]!=values["peak"]["sides"]["players"]:
            raise ValueError("observed player comparison changed")
        assert v["top"]>=v["box"]["tp"] and v["shown"]==v["box"]["pred"]+v["outside"]
        if k!="review" and any(v["delays"]):
            raise ValueError("future frames in live result")
    split=section(meta)
    if split in ("tune","val","test"):
        prior=load(OUT/PREVIOUS/(meta["seq"]+".json"))["results"]
        peak=values["peak"]
        assert peak["top"]==prior["motion"]["tp"] and peak["outside"]==prior["motionT"]["outside"]
        assert peak["box"]["data"]==prior["motionT"]["code"].replace("N","-").replace("D","-")
    return dict(key=meta["seq"],camera=camera,part=split,count=len(rows),ref=int(valid(b).sum()),
                inside=int(inside.sum()),full=int(available.sum()),values=values)


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--part",nargs="+",choices=("existing","hold"),default=["existing","hold"])
    args=cli.parse_args()
    t=time.monotonic()
    guard(TAG,[HERE/k for k in ("score_remote.py","remote_compute.py","remote_read.py","remote_path.py",
                  "aerial_reference.py","score_teams.py","aerial_sensor.py","REMOTE_SCORE.md","REMOTE_PATH.md")])
    n=file_hash(runner.CHOICES)
    stamp=source.versions()
    settings=load(runner.CHOICES)
    assert (settings["inputs"],settings["stamp"])==(stamp,runner.revision())
    clips=[]
    if "existing"in args.part:
        clips.extend(source.src.source_list(["val","test","tune"]))
    if "hold"in args.part:
        clips.extend(source.sets()[0])
    for j,meta in enumerate(clips,1):
        q=score(meta,n,stamp)
        save(OUT/TAG/(q["key"]+".json"),q)
        print(j,q["part"],q["key"],q["full"],[r["box"]["tp"]for r in q["values"].values()],
              [r["sides"]["both"]["near"]["tp"]for r in q["values"].values()],round(time.monotonic()-t,1),flush=True)


if __name__=="__main__":
    main()

