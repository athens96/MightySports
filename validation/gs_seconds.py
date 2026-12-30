"""One-second review strips, continuous team evidence and displacement on the pitch."""
from __future__ import annotations
import argparse
from collections import Counter

import numpy as np

from common import OUT,HERE,guard,load,save,file_hash
import gs_source as src
import gs_match as match
import gs_score as score
import gs_run as app
import gs_reference as ref

TAG="gamestate-seconds"
SPANS=(1,2)
FIELDS=("samples","play","mapped","actors","linked","pitch","xy","within2","side2","both5Ref","both5",
        "ball","ballGiven","ballHit","withBallRef","withBall")


def revision():
    return guard(TAG,[HERE/k for k in ("GAMESTATE_STABILITY.md","gs_seconds.py","gs_score.py","gs_match.py",
         "GAMESTATE_SCORE.md","gs_source.py","gs_reference.py","gs_run.py")])


def sliding(steps,valid,tracks,errors,strict,side,ball,stamps):
    if len(stamps)<=steps or np.any((stamps[steps:]-stamps[:-steps])!=round(steps*25/(len(stamps)/30))):
        raise ValueError("wrong time basis")
    def all_over(a):
        return np.lib.stride_tricks.sliding_window_view(a,steps+1,axis=0).all(axis=-1)
    choices=all_over(valid)
    consistent=np.lib.stride_tricks.sliding_window_view(np.diff(tracks,axis=0)==0,steps,axis=0)
    same=all_over(tracks>=0)&consistent.all(axis=-1)
    supported=choices&same&all_over(strict)
    mapped=choices&same&all_over(np.isfinite(errors).all(axis=-1))
    delta=np.linalg.norm((errors[steps:]-errors[:-steps])[mapped],axis=-1)
    if not np.isfinite(delta).all() or (supported&~mapped).any():
        raise ValueError("wrong displacement population")
    def five(data):
        counts=np.column_stack([data[:,side==group].sum(axis=-1) for group in (0,1)])
        return (counts>=5).all(axis=-1)
    denominator=five(choices)
    good=five(supported)
    confirmed=all_over(ball)
    if (good&~denominator).any() or (confirmed[:,1]&~confirmed[:,0]).any():
        raise ValueError("ineligible team or ball")
    values=dict(frames=len(choices),players=int(choices.sum()),mapped=len(delta),motion1=int(np.count_nonzero(delta<=1)),
                stable=int(supported.sum()),fiveRef=int(denominator.sum()),five=int(good.sum()),
                ballRef=int(confirmed[:,0].sum()),ball=int(confirmed[:,1].sum()),
                jointRef=int((denominator&confirmed[:,0]).sum()),joint=int((good&confirmed[:,1]).sum()))
    return dict(counts=values,motion=np.round(delta,6).tolist())


def trace(film,c,hz):
    if len(film)!=hz*30:
        raise ValueError("expected a 30 second clip")
    lookup,_=match.directions(film)
    _,truth,preds=match.identity(film)
    shape=(len(film),len(truth))
    side=np.full(len(truth),-1,dtype=int)
    valid=np.zeros(shape,dtype=bool)
    strict=np.zeros(shape,dtype=bool)
    tracks=np.full(shape,-1,dtype=int)
    errors=np.full((*shape,2),np.nan)
    ball=np.zeros((len(film),2),dtype=bool)
    timebins=[score.blank()for _ in range(30)]
    errors2=[]
    hits={k:set()for k in score.PAIRED}
    for i,t in enumerate(film):
        second=i//hz
        if int(t.observed["t"])!=second:
            raise ValueError("different presentation second")
        score.increments(t,lookup,timebins[second],errors2,hits)
        b=match.ball(t)
        ball[i]=b["ball"],b["ballHit"]
        for a in t.athletes:
            ident=a["id"]
            j=truth[ident]
            part=match.SIDES.index(a["side"])
            if side[j] not in (-1,part):
                raise ValueError("changing team")
            side[j]=part
            if not match.eligible(t,a):
                continue
            valid[i,j]=True
            p=t.pairs.get(ident)
            if p is not None:
                tracks[i,j]=preds[t.track(p)]
                if len(p)==9:
                    errors[i,j]=np.array(p[7:])-a["point"]
                    strict[i,j]=p[1]==lookup[a["side"]] and match.metres(a,p)[0]<=2
    if not (int(valid.sum())==c["pitch"] and np.count_nonzero(tracks>=0)==c["found"] and
           int(strict.sum())==c["side2"] and int(np.isfinite(errors[:,:,0]).sum())==c["xy"]==len(errors2)
           and tuple(map(int,ball.sum(axis=0)))==(c["ball"],c["ballHit"])):
        raise ValueError("movement sample mismatch")
    if any(sum(b[k]for b in timebins)!=c[k]for k in score.blank()):
        raise ValueError("seconds disagree with totals")
    stamps=np.array([q.number for q in film])
    motion={str(span):sliding(span*hz,valid,tracks,errors,strict,side,ball,stamps) for span in SPANS}
    return dict(bins=[[b[k]for k in FIELDS]for b in timebins],motion=motion)


def path(key,mode):
    return OUT/TAG/mode/(key+".json")


def signature(key,split,mode,rev):
    return dict(key=key,mode=mode,split=split,rev=rev,overall=file_hash(score.path(key,mode)))


def read(key,split,mode,rev):
    doc=load(path(key,mode))
    if doc["version"]!=signature(key,split,mode,rev):
        raise ValueError("timeline differs from totals")
    return doc["results"]


def assess(mode,selected):
    ver=revision()
    rv,sv,mv=ref.version(),score.revision(),app.version()
    for split in selected or src.SPLITS:
        with src.open_split(split,verify=False) as (_,clips,_digest):
            for key in clips:
                summary=score.read(key,split,mode,sv)
                if not path(key,mode).exists():
                    game=ref.read(key,split,rv)
                    run=app.read(mode,key,split,mv)
                    x=trace(match.align(game,run),summary["counts"],app.MODES[mode])
                    save(path(key,mode),dict(version=signature(key,split,mode,ver),results=x))
                x=read(key,split,mode,ver)
                print(mode,split,key,x["motion"]["1"]["counts"]["stable"],flush=True)
    if ver!=revision():
        raise RuntimeError("implementation changed")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--mode",choices=app.MODES,action="append")
    parser.add_argument("--split",choices=src.SPLITS,action="append")
    opt=parser.parse_args()
    for mode in opt.mode or app.MODES:
        assess(mode,opt.split)

