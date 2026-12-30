"""Join immutable playhead outputs to the 25 Hz reference streams. Never edit the recordings."""
from __future__ import annotations

import argparse
from collections import Counter
import math
import time
import numpy as np

from common import HERE, OUT, CACHE, save, load, file_hash, guard
from field_play import require, SPEEDS, HALVES
import field_play as app
import field_clock as change
import field_metrics as score
import field_hist as complete

TAG="field-exact"
AMOUNTS=("input","between","common")
SUBSETS=("between","common")
RADIUS=12


def version():
    return guard(TAG,[HERE/f for f in ("field_score.py","field_metrics.py","field_clock.py","field_hist.py","MOTION_TAIL.md",
       "field_play.py","field_play.mjs","MOTION_PLAYBACK.md","MOTION_SCORE.md","CLOCK_BOUNDARY.md","common.py")])


def path(k,hz,half):
    return OUT/TAG/(app.name(k,hz,half)+".json")


def archive(k,hz,half):
    return CACHE/TAG/(app.name(k,hz,half)+".npz")


def identity(k,hz,half,code):
    return dict(code=code,play=file_hash(app.receipt(k,hz,half)),clock=file_hash(change.receipt(k,hz,half)))


def specimen(x,t,metrics,mask,visible,series):
    # Select only from the supplied reference. Never rank by the error of a contestant.
    valid=(metrics["eligible"][:,0]&mask).copy()
    valid[:RADIUS]=False
    valid[-RADIUS:]=False
    if not valid.any():return None
    cos=metrics["cosine"][:,0]
    i=int(np.argmin(np.where(valid,cos,2.)))
    around=[]
    for j in range(i-RADIUS,i+RADIUS+1):
        errors=[]
        for name in score.ARMS:
            point=series[name][j,0]
            if not point[2] or not metrics["known"][j,0]:
                errors.append(None)
            else:
                errors.append([int(v)for v in np.rint((point[:2]-x[j,0])*1000)])
        around.append(dict(tick=j-i,observed=bool(visible[j]),inside=bool(metrics["known"][j,0]),errors=errors))
    return dict(index=i,second=round(float(t[i]-t[0]),4),stamp=round(float(t[i]),4),
        angle=round(math.degrees(math.acos(cos[i])),4),window=around)


def holder_key(kind,mask,arm):
    return kind+"-"+mask+"-"+arm


def estimate(series,t,truth,visible,common,a,b,miss):
    require(tuple(series)==score.ARMS and np.all(a<=b),"mode order")
    # Check the nominal time edge against a continuous, independent linear bridge.
    fixed,base,straight=series["fixed"],series["linear"],series["straight"]
    ok=score.valid(truth)
    change_mask=score.length(fixed[...,:2].astype("f8")-base[...,:2])>=.00001
    require(not change_mask[~miss].any(),"control mismatch outside boundary")
    same=score.length(fixed[...,:2].astype("f8")-straight[...,:2])<.00001
    require(np.array_equal(straight[...,2],fixed[...,2]),"player identities differ")
    delta=change_mask&ok&(fixed[...,2]>0)
    scores={}
    for name,ix in (("person",slice(1,None)),("ball",slice(0,1))):
        valid=delta[:,ix]
        left=score.length(fixed[:,ix,:2].astype("f8")-truth[:,ix])[valid]
        right=score.length(base[:,ix,:2].astype("f8")-truth[:,ix])[valid]
        n=len(left)
        near=int((left+.001<right).sum())
        far=int((right+.001<left).sum())
        scores[name]=dict(changed=int(change_mask[:,ix].sum()),still=int((~same[:,ix]&ok[:,ix]).sum()),
            n=n,sumLeft=float(left.sum()),sumRight=float(right.sum()),nearer=near,farther=far,equal=n-near-far)
    # Even on the right time grid, a visual cue can indicate a different person.
    actual=score.nearest(truth,ok)
    contacts={}
    for arm,candidate in series.items():
        near=score.nearest(candidate[...,:2].astype("f8"),candidate[...,2]>0)
        contacts[arm]={q:score.contacts(actual,near,mask)for q,mask in (
            ("input",visible),("between",~visible),("common",common))}
    return scores,contacts


def measure(raw,original,fixed,hz):
    t=raw["clock"]
    truth=raw["reference"].astype("<f8")
    grid,a,b,visible,common,miss=score.clock_info(t,hz)
    keep,compare=score.standard(np.round(truth,3),t,a,b)
    series=dict(hold=keep,straight=compare,**{w:original[:,i]for i,w in enumerate(app.ARMS)},fixed=fixed)
    for contender in ("linear","fixed","straight"):
        require(np.array_equal(keep[visible],series[contender][visible]),"untouched observed samples")
    ball=keep[visible,0]
    review=series["review"][visible,0]
    anchored=ball[:,2]>0
    require(np.array_equal(ball[anchored,:2],review[anchored,:2]) and
            np.all(review[anchored,2]>0),"measured ball anchors")
    grid.update(ballAnchors=int(anchored.sum()),noBall=int((~anchored).sum()),
                carriedBall=int(((~anchored)&(review[:,2]>0)).sum()))
    corrected,contacts=estimate(series,t,truth,visible,common,a,b,miss)
    hist={}
    placement={}
    activity={}
    paired={}
    example=None
    for kind,indices,speed in (("person",slice(1,None),4.),("ball",slice(0,1),12.)):
        x=truth[:,indices]
        m=score.references(x,speed)
        masks=score.selectors(m,visible,common)
        if kind=="ball":
            example=specimen(x,t,m,common,visible,series)
        positions={key:score.distances(x,m,points[:,indices])for key,points in series.items()}
        activity[kind]={}
        placement[kind]={scope:{} for scope in score.SCOPES}
        for arm,r in positions.items():
            activity[kind][arm]=score.movement(x,m,r)
            for choice,mask in masks.items():
                label=holder_key(kind,choice,arm)
                placement[kind][choice][arm],bins=score.placement(x,m,r,mask)
                hist[label]=complete.include(bins,r,mask)
        paired[kind]={}
        for tag in SUBSETS:
            paired[kind][tag]={l+"-"+r:score.compare(positions[l],positions[r],masks[tag])for l,r in score.PAIRS}
        del positions
    return dict(clock=grid,corrected=corrected,placement=placement,activity=activity,paired=paired,
                nearby=contacts,example=example),hist


def check(doc,bins):
    c=doc["clock"]
    require(c["input"]+c["between"]==c["frames"] and c["common"]<=c["between"],
           "scope partition")
    for k,item in doc["placement"].items():
        for label,s in item.items():
            observed=set()
            for name,counts in s.items():
                stats=complete.result(counts,bins[holder_key(k,label,name)])
                observed.add(stats["reference"])
                require(stats["at25"]<=stats["at50"]<=stats["at100"]<=stats["at200"]<=
                        stats["covered"]<=stats["reference"],"tolerance ladder")
            require(len(observed)==1,"common reference")
        for tag in SUBSETS:
            for name,q in doc["paired"][k][tag].items():
                a,b=name.split("-")
                score.comparison(q)
                require(q["n"]<=min(item[tag][a]["covered"],item[tag][b]["covered"]), "paired")
        if k=="ball":
            for tag in AMOUNTS:
                require(item[tag]["linear"]["reference"]<=c[tag],"one ball per tick")
    for name,x in doc["nearby"].items():
        for label,counts in x.items():
            score.agreement(counts)
            require(counts["n"]==c[label],"proximity clock")
    controls=doc["checks"]
    require(c["missed"]==controls["skipped"] and doc["corrected"]["person"]["changed"]==controls["players"]
        and doc["corrected"]["ball"]["changed"]==controls["ball"],"clock control counts")
    return doc


def read(k,hz,half,code):
    q=load(path(k,hz,half))
    a=archive(k,hz,half)
    require(q["metadata"]==identity(k,hz,half,code) and q["hash"]==file_hash(a),"evaluation signature")
    with np.load(a,allow_pickle=False)as z:
        hist={name:z[name]for name in z.files}
    return check(q["scores"],hist),hist


def analyse(key,hz,half,data,sig,adjusted,rev):
    result=path(key,hz,half)
    if not result.exists():
        mark=identity(key,hz,half,rev)
        recorded,outputs=app.read(key,hz,half,data,sig)
        corrected,target=change.read(key,hz,half,data,adjusted)
        q,bins=measure(data,outputs,target,hz)
        q.update(key=key,title=data["title"],hz=hz,half=half,checks=corrected["stats"],probes=recorded["probes"],
                 controls=corrected["controls"])
        check(q,bins)
        require(q["clock"]["input"]==recorded["observed"] and q["example"]is not None,"test conditions")
        out=archive(key,hz,half)
        out.parent.mkdir(parents=True,exist_ok=True)
        temp=out.with_suffix(".part.npz")
        np.savez_compressed(temp,**bins)
        require(mark==identity(key,hz,half,rev),"different recordings")
        temp.replace(out)
        save(result,dict(metadata=mark,hash=file_hash(out),scores=q))
    return read(key,hz,half,rev)[0]


def run(names,early):
    rev=version()
    src=app.version()
    comparison=change.version()
    start=time.monotonic()
    for key in names:
        require(key in app.keys(),"selection")
        sig=app.identity(key,src)
        for half in HALVES:
            if early and not all(change.receipt(key,hz,half).is_file() for hz in SPEEDS):
                continue
            data=app.records(key,half)
            records=[]
            for hz in SPEEDS:
                stats=analyse(key,hz,half,data,sig,comparison,rev)
                records.append(stats)
                print(key,half,hz,stats["clock"]["frames"],stats["example"]["index"],round(time.monotonic()-start,2),flush=True)
            first,next_one=records
            require(first["example"]["index"]==next_one["example"]["index"] and
                    first["clock"]["common"]==next_one["clock"]["common"]==next_one["clock"]["between"],
                    "same original media clocks")
            for kind in score.TARGETS:
                require(first["placement"][kind]["common"]["edge"]["reference"]==
                        next_one["placement"][kind]["common"]["edge"]["reference"],"different grid selection")
        require(src==app.version()and comparison==change.version()and rev==version(),"version change")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--early",action="store_true")
    cli.add_argument("--key",action="append")
    opts=cli.parse_args()
    run(opts.key or app.keys(),opts.early)

