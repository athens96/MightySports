"""Outside-league damage check. TACDEC model and two independently reviewed SportsMOT panels."""
from __future__ import annotations

from copy import deepcopy
import tarfile
import time

import cv2 as cv
import numpy as np

from common import HERE,OUT,SOCCER,file_hash,load,save,guard
from football.game import PlayLog
import mot
import score_broadcast as review
import score_controls as validation
import trial_score as trial
import trial_infer as follow
import tac_cues as images
import tac_fit as models
import tac_cue_score as scoring

TAG="filter-transfer"
PARTS=("val","train")
SIZES={"val":78,"train":82}
FIELDS=("labels","high","samples","play","allowed","allowedPlay","start","end","both","between","playBoth",
        "keptBoth","highBoth","original","linked","lost","gained","kept","highOriginal","highLinked","before","after")
STANDARD="standard"


def version():
    return guard(TAG,[HERE/f for f in ("tac_transfer.py","tac_cues.py","tac_fit.py","tac_cue_score.py",
                                       "TAC_TRANSFER.md","TAC_CUES.md","score_controls.py","trial_score.py",
                                       "score_broadcast.py","trial_source.py","trial_infer.py","mot.py",
                                       "trial_seal.json","review_seal.json")]+
                     [SOCCER/"src/football/game.py"])


def splits():
    names={"val":mot.members()["soccer"],"train":trial.names()}
    if set(q[:-5]for q in names["val"])&set(q[:-5]for q in names["train"]):
        raise ValueError("same original film")
    return names


def source(part):
    return mot.FILE if part=="val"else trial.FILE


def target(part,seq):
    return OUT/TAG/part/(seq+".json")


def raw_image(z,part,seq,i):
    bits=mot.data(z,f"{part}/{seq}/img1/{i:06d}.jpg",4*1024*1024)
    x=cv.imdecode(np.frombuffer(bits,dtype=np.uint8),cv.IMREAD_COLOR)
    if x is None or x.shape!=(720,1280,3):
        raise ValueError("unexpected photograph")
    return x


def signals(z,part,seq,n,trees):
    moments=[]
    before=None
    for i,_ in mot.samples(n,False):
        image=raw_image(z,part,seq,i)
        before,a,b=images.transform(image,before)
        moments.append(np.r_[a,b])
    x=np.stack(moments)
    if x.shape!=(len(moments),sum(images.COLUMNS.values())) or not np.isfinite(x).all():
        raise ValueError("unsupported dimensions")
    return {k:models.votes(trees[k],models.features(x,k))for k in models.METHODS}


def feed(z,part,seq,n,digest):
    if part=="val":
        frames,events=validation.cache(STANDARD,seq,n,digest,validation.revision(False))
        original=load(OUT/validation.TAG/STANDARD/(seq+".json"))
    else:
        records=follow.read(STANDARD,seq,n,follow.revision())
        frames,events=records["frames"],records["events"]
        original=load(trial.output(STANDARD,seq))["original"]
    for (i,q),(idx,t) in zip(frames,mot.samples(n,False),strict=True):
        if i!=idx or abs(q["t"]-t)>1e-7:
            raise ValueError("misaligned clock")
    check=log(frames,[True]*len(frames))
    if check!=events:
        raise ValueError("baseline event replay mismatch")
    return frames,events,original


def log(frames,allowed):
    game=PlayLog()
    for (_,f),open_now in zip(frames,allowed,strict=True):
        # Tracker output is frozen. A rejected frame clears ONLY event history.
        g=deepcopy(f)
        if not open_now and g["state"]=="play":
            g["state"]="repeat"
        game.step(g)
    return game.events


def nearest(times,i):
    if not len(times):
        raise ValueError("empty clock")
    return min(range(len(times)),key=lambda k:(abs(times[k]-i),k))


def endpoints(calls,active,spans):
    per=[]
    for a,b in spans:
        if not 0<=a<=b<len(calls):
            raise ValueError("invalid period")
        opened=bool(calls[a] and calls[b])
        live=bool(active[a] and active[b])
        per.append(dict(start=bool(calls[a]),end=bool(calls[b]),both=opened,
                        between=all(calls[a:b+1]),playBoth=live,keptBoth=opened and live))
    return per


def compare(frames,allowed,refs,obs,previous,spans):
    records=log(frames,allowed)
    active=[f["state"]=="play" for _,f in frames]
    marks=endpoints(allowed,active,spans)
    passes=review.project(records,obs)
    linked=set(review.treatments(passes,refs))
    initial={j for j,x in enumerate(previous["reviewed"])if x["match"]is not None}
    high={j for j,x in enumerate(refs)if x["quality"]=="H"}
    total=dict(labels=len(refs),high=len(high),samples=len(active),play=sum(active),allowed=int(np.sum(allowed)),
               allowedPlay=int(np.sum(allowed&np.asarray(active,bool))),
               **{k:sum(q[k]for q in marks)for k in ("start","end","both","between","playBoth","keptBoth")},
               highBoth=sum(marks[j]["both"]for j in high),original=len(initial),linked=len(linked),
               lost=len(initial-linked),gained=len(linked-initial),kept=len(initial&linked),
               highOriginal=len(high&initial),highLinked=len(high&linked),before=len(previous["inferred"]),after=len(passes))
    check(total)
    return total


def check(v):
    if set(v)!=set(FIELDS)or not all(type(x)is int and x>=0 for x in v.values()):
        raise ValueError("count type")
    if not (v["kept"]+v["lost"]==v["original"]<=min(v["labels"],v["before"]) and
            v["kept"]+v["gained"]==v["linked"]<=min(v["labels"],v["after"]) and
            v["highOriginal"]<=min(v["original"],v["high"])and v["highLinked"]<=min(v["linked"],v["high"])and
            v["highBoth"]<=min(v["both"],v["high"])<=v["labels"] and
            v["between"]<=v["both"]<=min(v["start"],v["end"])<=max(v["start"],v["end"])<=v["labels"] and
            v["keptBoth"]<=min(v["both"],v["playBoth"]) and
            v["allowedPlay"]<=min(v["play"],v["allowed"])<=max(v["play"],v["allowed"])<=v["samples"]):
        raise ValueError("inconsistent outputs")


def score(z,part,seq,n,digest,refs,signals,settings):
    frames,baseline,original=feed(z,part,seq,n,digest)
    gt=review.annotations(z if part=="val"else trial.Labels(z),seq,n)
    observed=[review.seen_at(i,f,gt[i]) for i,f in frames]
    rated=review.compare(baseline,refs,observed)
    if any(original[k]!=v for k,v in rated.items()):
        raise ValueError("different pass judgments")
    times=[i for i,_ in frames]
    spans=[(nearest(times,r["start"]),nearest(times,r["end"])) for r in refs]
    results={}
    for cut in scoring.THRESHOLDS:
        team=scoring.calls(signals,settings,cut)
        results[cut]={method:compare(frames,allow,refs,observed,rated,spans)
                     for method,allow in team.items()}
    return results


def run():
    cv.setNumThreads(1)
    sig=version()
    trees,settings=models.restore()
    fixed=file_hash(models.PLAN)
    t=time.monotonic()
    for part,clips in splits().items():
        meta,labels,_=(review if part=="val"else trial).verify()
        digest=meta["archiveSha256"]
        if digest!=file_hash(source(part))or len(clips)!=15 or sum(map(len,labels))!=SIZES[part]:
            raise ValueError("incompatible panel")
        with tarfile.open(source(part),"r:")as z:
            names=z.getnames()
            if len(names)!=len(set(names)):
                raise ValueError("duplicate paths")
            for i,seq in enumerate(clips):
                n=(mot if part=="val"else trial).length(z,seq)
                if meta["lengths"][seq]!=n:
                    raise ValueError("changed length")
                if target(part,seq).is_file():
                    read(part,seq,sig,fixed)
                    continue
                votes=signals(z,part,seq,n,trees)
                data=score(z,part,seq,n,digest,labels[i],votes,settings)
                save(target(part,seq),dict(part=part,key=seq,origin=seq[:-5],model=fixed,revision=sig,results=data))
                print(part,i+1,seq,len(labels[i]),round(time.monotonic()-t,1),flush=True)
    if sig!=version()or fixed!=file_hash(models.PLAN):
        raise ValueError("code or study changed")


def read(part,seq,sig,fixed):
    item=load(target(part,seq))
    if (item["part"],item["key"],item["origin"],item["model"],item["revision"])!=(part,seq,seq[:-5],fixed,sig):
        raise ValueError("stale results")
    base=None
    for cut in scoring.THRESHOLDS:
        for method in scoring.OUTCOMES:
            q=item["results"][cut][method]
            check(q)
            key=tuple(q[k]for k in ("labels","high","samples","play","playBoth","original","highOriginal","before"))
            if base is not None and key!=base:
                raise ValueError("moving baseline")
            base=key
    return item


def group(records):
    table={}
    for cut in scoring.THRESHOLDS:
        table[cut]={}
        for model in scoring.OUTCOMES:
            totals={k:sum(r["results"][cut][model][k]for r in records)for k in FIELDS}
            check(totals)
            table[cut][model]=totals
    return dict(clips=len(records),results=table)


def collect():
    fixed=file_hash(models.PLAN)
    revision=version()
    clips=[read(part,v,revision,fixed) for part,names in splits().items() for v in names]
    by={k:group([c for c in clips if c["part"]==k])for k in PARTS}
    for name,row in by.items():
        if row["results"]["preserve"]["combined3"]["labels"]!=SIZES[name]:
            raise ValueError("wrong sample count")
    origins=sorted({r["origin"]for r in clips})
    by["all"]=group(clips)
    result=[dict(origin=k,**group([r for r in clips if r["origin"]==k]))for k in origins]
    if sum(q["clips"]for q in result)!=30 or len(result)!=len(origins):
        raise ValueError("source coverage")
    return dict(groups=by,sources=result)


def rows():
    sig=version()
    fixed=file_hash(models.PLAN)
    for part,names in splits().items():
        for idx,seq in enumerate(names):
            d=read(part,seq,sig,fixed)
            for cut,trial in d["results"].items():
                for model,q in trial.items():
                    yield dict(panel=part,video=seq[:-5],clip=idx,key=seq,method=model,rule=cut,**q)


if __name__=="__main__":
    run()
    for part,q in collect()["groups"].items():
        print(part,q["results"]["preserve"]["combined3"],flush=True)
