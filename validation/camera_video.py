"""Camera-only replay on exactly matching SoccerNet-GSR inputs.

Hold screen boxes, pairs, time, track numbers and team colours fixed. The
existing browser-side ranking receives no reference point or player identity.
"""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import replace
import math
import time

import numpy as np

from common import HERE,SOCCER,OUT,CACHE,guard,load,save,file_hash
from camera_inventory import require
import camera_candidates as options
import camera_predict as image
import camera_risk as risk
from camera_truth import SCALE
from football.pitch import field_xy,project

import gs_run as app
import gs_source as src
import gs_reference as ref
import gs_match as match
import gs_score as score
import gs_seconds as seconds
import gs_board as board
import gs_board_score as geometry


TAG="mark-video"
ARMS=("app","any","gate","fallback")
MODES={"standard":("full","common"),"detail":("common",)}
NEVER=("samples","play","actors","estimates","linked","votes","team","pitch","found","keeper","keeperPred",
        "keeperRef","refCamera","ballHit","ballGiven","ball","multiBall","noBall","ident")
BASELINES={"within2":"pitch","side2":"pitch","both5":"both5Ref","withBall":"withBallRef"}
ANCHORS=("pitch","mapRef","paired","refInside","predInside","bothInside","ref2","seen2","one","other",
         "strict2","pairedRef2","linkedRef2","refFar","seenFar","bothGood","refMoved")
INDICES={m:dict(src.ticks(hz))for m,hz in app.MODES.items()}
COMMON=set(INDICES["standard"])&set(INDICES["detail"])
require(len(COMMON)==90 and sum(INDICES["standard"][k]==INDICES["detail"][k]for k in COMMON)==60,
        "shared frame indices")


def version():
    return guard(TAG,[HERE/k for k in ("CAMERA_FIT.md","CAMERA_PLAYERS.md","camera_video.py",
                         "camera_candidates.py","camera_risk.py","camera_truth.py","gs_match.py","gs_source.py",
                         "gs_score.py","gs_seconds.py","gs_board.py","gs_board.mjs","gs_board_score.py")]+
                         [SOCCER/"src/football/pitch.py"])


def path(mode,key):
    require(mode in MODES,"camera replay mode")
    return CACHE/TAG/mode/(key+".json")


def signature(mode,key,split,code,device):
    return dict(code=code,device=device,mode=mode,clip=key,split=split,model=file_hash(risk.TRAIN),
            selection=file_hash(risk.TUNE),options=file_hash(options.path("film-"+split,key)),
            image=file_hash(image.path("film-"+split,key)),data=file_hash(app.path(mode,key)),
            ref=file_hash(ref.path(key)),board=board.revision(),shapes=file_hash(board.path(mode,key,"labels")),
            standard=file_hash(app.path("standard",key)))


def data_mask(sample):
    return set(INDICES["standard"])if sample=="full"else COMMON


def matrix(item,pick,limit):
    chosen=risk.decision(item,pick,limit)
    if chosen is None:return None
    return np.asarray(chosen["matrix"],float)@SCALE


def calibrations(clip,split,standard,settings,limit):
    forest,device,sig,revision=settings
    kind="film-"+split
    packets=options.read(kind,clip,revision,sig)
    picked=risk.select(packets,forest)
    surfaces={}
    for row,k,(i,jpeg,px,_)in zip(packets,picked,standard["rows"],strict=True):
        require(row["name"]==i and row["jpeg"]==jpeg and row["input"]==px,"video pixels changed")
        surfaces[i]=dict(any=matrix(row,k,-200),gate=matrix(row,k,limit))
    require(set(surfaces)==set(INDICES["standard"]),"image count")
    return surfaces


def relocate(frame,h,arm):
    require(arm in ARMS,"unsupported comparison")
    if arm=="app"or frame["state"]!="play"or (h is None and arm=="fallback"):return frame
    players=[]
    for p in frame["p"]:
        foot=[(p[3]+p[5])/2,p[6]]
        players.append([*p[:7],*field_xy(h,foot)])
    b=frame["b"][:4]
    if b and b[3]!="air":b.extend(field_xy(h,b[:2]))
    return dict(frame,p=players,b=b,map=h is not None)


def adjust(frame,h,arm):
    moved=relocate(frame.observed,h,arm)
    if moved is frame.observed:return frame
    players={p[0]:p for p in moved["p"]}
    def player(p):
        new=players[p[0]]
        require(new[:7]==p[:7],"screen output changed")
        return new
    changed=replace(frame,observed=moved,candidates=[player(p)for p in frame.candidates],
                    pairs={k:player(v)for k,v in frame.pairs.items()},allowed=[(k,player(p))for k,p in frame.allowed])
    require(match.ball(changed)==match.ball(frame),"ball association changed")
    return changed


def truth_control(frame,h):
    # Never sent to the board. Keep this separate from the changed screen predictions.
    c=Counter({k:0 for k in ANCHORS})
    errors=[]
    for a in frame.athletes:
        if not match.eligible(frame,a):continue
        c["pitch"]+=1
        p=frame.pairs.get(a["id"])
        if p is not None:c["paired"]+=1
        if h is None or frame.observed["state"]!="play":continue
        c["mapRef"]+=1
        x,y,w,t=a["box"]
        xy=field_xy(h,[(x+.5*w)/match.SCALE,(y+t)/match.SCALE])
        true_err=math.dist(xy,a["point"])if xy else None
        if true_err is not None:
            c["refInside"]+=1
            c["ref2"]+=int(true_err<=2)
        if p is None:continue
        c["linkedRef2"]+=int(true_err is not None and true_err<=2)
        seen=match.metres(a,p)
        if seen is not None:
            c["predInside"]+=1
            c["strict2"]+=int(seen[0]<=2)
        if seen is None or true_err is None:continue
        c["bothInside"]+=1
        first=true_err<=2
        second=seen[0]<=2
        c["pairedRef2"]+=int(first)
        c["seen2"]+=int(second)
        c["one"]+=int(first and not second)
        c["other"]+=int(second and not first)
        c["bothGood"]+=int(first and second)
        c["refFar"]+=int(true_err>5)
        c["seenFar"]+=int(seen[0]>5)
        diff=math.dist(xy,p[7:])
        c["refMoved"]+=int(diff>2)
        errors.append((true_err,seen[0],diff))
    return c,errors


def boxes(film,surfaces,mapping,c):
    counts=Counter({k:0 for k in ANCHORS})
    errors=[]
    for frame in film:
        n,errs=truth_control(frame,surfaces[frame.number][mapping])
        counts.update(n)
        errors.extend(errs)
    require((counts["pitch"],counts["paired"],counts["predInside"],counts["strict2"])==
            (c["pitch"],c["found"],c["xy"],c["within2"]),"box control population")
    require(counts["one"]+counts["bothGood"]==counts["pairedRef2"]and
            counts["other"]+counts["bothGood"]==counts["seen2"]and
            counts["bothInside"]==len(errors),"control confusion")
    return dict(counts=counts,errors=np.round(np.array(errors,float),6).tolist())


def movements(key,film,lookup,hz,arm,predict):
    incoming=[board.condition(t,lookup,hz,"V")for t in film]
    raw=predict(key+"-"+arm,incoming)
    for item,t in zip(raw,film,strict=True):
        assignments={p[0]:actor for actor,p in t.pairs.items()}
        for side in item:
            side["truth"]=[assignments.get(player)for player in side["ids"]]
    return raw


def changes(c,observed,prior):
    out={}
    for k,limit in BASELINES.items():
        a,b=observed[k],prior[k]
        n=c[limit]
        require(len(a|b)<=n,"paired availability")
        out[k]=dict(ref=n,both=len(a&b),new=len(a-b),lost=len(b-a),neither=n-len(a|b))
    return out


def shape_outcome(labels,measured):
    recognized=set()
    exact=set()
    for i,(r,m)in enumerate(zip(labels,measured,strict=True)):
        for j,(a,b)in enumerate(zip(r,m,strict=True)):
            if "top"not in a or "top"not in b or a["top"][0]!=b["top"][0]:continue
            recognized.add((i,j))
            if set(a["ids"])==set(b["truth"])and len(a["ids"])==len(b["ids"]):
                exact.add((i,j))
    return {"best":recognized,"sameBest":exact}


def shape_changes(sets,first,denominator):
    stats={}
    for k,b in sets.items():
        a=first[k]
        require(len(a|b)<=denominator,"paired formation opportunities")
        stats[k]=dict(ref=denominator,both=len(a&b),new=len(b-a),lost=len(a-b),
                      neither=denominator-len(a|b))
    return stats


def compare(key,mode,run,game,surfaces,labels,predict):
    hz=app.MODES[mode]
    # As in the baseline, decide which anonymized team colour corresponds to
    # each side from all 30 seconds. Never use this mapping to select a camera.
    aligned=match.align(game,run)
    lookup,_=match.directions(aligned)
    masks={k:data_mask(k)for k in MODES[mode]}
    active=masks[next(iter(masks))]
    selected=[]
    for frame,row in zip(aligned,labels,strict=True):
        if frame.number in active:selected.append((frame,row))
    source=[d[0]for d in selected]
    require(len(source)==len(active)and all(t.number in surfaces for t in source),"common exposure")
    out={}
    initial={}
    for sample,mask in masks.items():
        chosen=[r for f,r in selected if f.number in mask]
        support=geometry.summarize(chosen)
        out[sample]=dict(labels=support,methods={},left=lookup["left"])
        initial[sample]=dict(people=None,ranks=None,labels=chosen)
    for arm in ARMS:
        if arm=="app":
            current=source
        else:
            code="gate"if arm=="fallback"else arm
            current=[adjust(frame,surfaces[frame.number][code],arm)for frame in source]
        movements_all=movements(key,current,lookup,hz,arm,predict)
        for sample,mask in masks.items():
            ids=[i for i,t in enumerate(current)if t.number in mask]
            active=[current[i] for i in ids]
            observed=[movements_all[i]for i in ids]
            require(len(active)==len(mask),"observation count")
            collected,stats=score.evaluate(active,lookup)
            base=initial[sample]
            ranks=shape_outcome(base["labels"],observed)
            measures=geometry.paired(base["labels"],observed)
            if arm=="app":
                base.update(people=stats,ranks=ranks,counts=collected["counts"])
            rc=collected["counts"]
            require(all(rc[k]==base["counts"][k]for k in NEVER),"fixed screen outputs")
            require(all(len(v)==measures["agreement"][k]for k,v in ranks.items()),"shape counts")
            denominator=out[sample]["labels"]["counts"]["ranked"]
            require(measures["agreement"]["both"]+measures["agreement"]["missing"]==denominator,
                    "rank opportunity")
            metrics=dict(**collected,board=measures,difference={
              **changes(rc,stats,base["people"]),**shape_changes(ranks,base["ranks"],denominator)})
            if sample=="full":
                metrics["trajectory"]=seconds.trace(active,rc,hz)
            if arm in ("any","gate"):
                metrics["diagnostic"]=boxes(active,surfaces,arm,rc)
            out[sample]["methods"][arm]=metrics
    return out


def verify(mode,doc,sig):
    require(doc["source"]==sig and tuple(doc["results"])==MODES[mode],"camera video evidence")
    for sample,results in doc["results"].items():
        require(tuple(results["methods"])==ARMS,"camera modes")
        expected=len(data_mask(sample))
        a=results["methods"]["app"]
        for arm,measure in results["methods"].items():
            c=measure["counts"]
            require(c["samples"]==expected and c["xy"]==len(measure["errors"]),"camera score populations")
            require(measure["board"]["counts"]["samples"]==expected*2,"two teams per snapshot")
            require(all(c[k]==a["counts"][k]for k in NEVER),"video detection invariant")
            for label,pair in measure["difference"].items():
                def count(payload):
                    if label in BASELINES:return payload["counts"][label]
                    return payload["board"]["agreement"][label]
                require(pair["ref"]==sum(pair[k]for k in ("both","new","lost","neither")) and
                        pair["new"]-pair["lost"]==count(measure)-count(a),"camera pair membership")
            require(("trajectory"in measure)==(sample=="full")and
                    ("diagnostic"in measure)==(arm in ("any","gate")),"trace scope")
        trial=results["methods"]["gate"]["counts"]
        for name in ("any","fallback"):
            alt=results["methods"][name]["counts"]
            require(all(alt[k]>=trial[k] for k in ("mapped","xy","within2","side2","both5","withBall")),
                    "subset estimates removed")
    return doc["results"]


def read(key,split,mode,device,code):
    return verify(mode,load(path(mode,key)),signature(mode,key,split,code,device))


def run(modes,splits,device):
    started=time.monotonic()
    code=version()
    config=risk.chosen(device)
    forest=risk.reader(device)
    rv=ref.version()
    av=app.version()
    bv=board.revision()
    imv=image.version()
    ov=options.version()
    with board.engine()as predict:
        for part in splits:
            kind="film-"+part
            specs=(forest,device,image.signature(kind,device,imv),ov)
            for n,key in enumerate(image.pieces(kind),1):
                staged={}
                for mode in modes:
                    target=path(mode,key)
                    if target.exists():
                        read(key,part,mode,device,code)
                        continue
                    sig=signature(mode,key,part,code,device)
                    if not staged:
                        standard=app.read("standard",key,part,av)
                        staged=dict(original=standard,game=ref.read(key,part,rv),
                                    proposals=calibrations(key,part,standard,specs,config))
                    playback=staged["original"]if mode=="standard"else app.read(mode,key,part,av)
                    if mode=="detail":
                        require(match.same_inputs(playback,staged["original"])==COMMON,"common image sequences")
                    labels=board.read(mode,key,part,"labels",bv)["R"]
                    metrics=compare(key,mode,playback,staged["game"],staged["proposals"],labels,predict)
                    payload=dict(source=sig,results=metrics)
                    verify(mode,payload,sig)
                    save(target,payload)
                    if n<=2 or n%10==0:
                        print(part,key,mode,n,round(time.monotonic()-started,2),flush=True)
    print("done",modes,splits,flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--device",choices=("cpu","mps"),default="mps")
    cli.add_argument("--mode",choices=MODES,action="append")
    cli.add_argument("--split",choices=src.SPLITS,action="append")
    args=cli.parse_args()
    run(args.mode or list(MODES),args.split or list(src.SPLITS),args.device)

