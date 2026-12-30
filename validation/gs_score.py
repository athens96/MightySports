"""Account separately for pixels, team separation, player tracks and pitch locations."""
from __future__ import annotations

import argparse
from collections import Counter
import time

import numpy as np

from common import HERE, OUT, STUDIO, file_hash, guard, load, save
import gs_match as match
import gs_reference as ref
import gs_run as product
import gs_source as src
from stability import windows

TAG = "gamestate-score"
SPAN = (.5,1,2,5)
COUNT_KEYS = ("samples","play","mapped","refCamera","actors","estimates","linked","votes","team","keeperRef",
              "keeperPred","keeper","pitch","found","xy","within1","within2","within5","side2",
              "ball","ballGiven","ballHit","ball5","noBall","multiBall","noBallGiven","multiGiven",
              "direct","directHit","aux","auxHit")
FORM = ("any5","any8","both5","withBall")
PAIRED = ("linked","within2","side2","ballHit",*FORM)


def revision():
    return guard(TAG,[HERE/p for p in ("gs_score.py","gs_match.py","gs_source.py","GAMESTATE.md","GAMESTATE_SCORE.md",
           "gs_reference.py","gs_run.py","stability.py")]+[STUDIO/"tools/court_audit.py"])


def path(key,mode):
    return OUT/TAG/mode/(key+".json")


def signature(key,split,mode,rev):
    modes=product.MODES if mode=="paired" else [mode]
    return dict(clip=key,split=split,mode=mode,engine=rev,reference=file_hash(ref.path(key)),
                video={m:file_hash(product.path(m,key)) for m in modes})


def blank():
    return Counter({k:0 for k in (*COUNT_KEYS,*FORM,*(f"{t}Ref" for t in FORM))})


def increments(t,lookup,metrics,errors,observed):
    ball=match.ball(t)
    metrics.update(ball)
    metrics.update(samples=1,play=int(t.observed["state"]=="play"),mapped=int(t.observed["map"]),
                   refCamera=int(t.label["camera"]),actors=len(t.athletes),estimates=len(t.candidates),
                   linked=len(t.pairs),keeperPred=sum(p[2]=="keeper"for p in t.candidates))
    possible=Counter()
    ready=Counter()
    if ball["ballHit"]:
        observed["ballHit"].add(t.number)
    for a in t.athletes:
        uid=a["id"]
        pred=t.pairs.get(uid)
        keep=a["role"]=="goalkeeper"
        metrics["keeperRef"]+=keep
        side=a["side"]
        agree=pred is not None and pred[1]==lookup[side]
        if pred is not None:
            metrics["keeper"]+=keep and pred[2]=="keeper"
            metrics["votes"]+=pred[1] in ("H","A")
            metrics["team"]+=agree
            observed["linked"].add((t.number,uid))
        if not match.eligible(t,a):
            continue
        metrics["pitch"]+=1
        possible[side]+=1
        if pred is None:
            continue
        metrics["found"]+=1
        error=match.metres(a,pred)
        if error is None:
            continue
        metrics["xy"]+=1
        errors.append(error)
        for limit in (1,2,5):
            metrics[f"within{limit}"]+=error[0]<=limit
        if error[0]<=2:
            observed["within2"].add((t.number,uid))
            if agree:
                observed["side2"].add((t.number,uid))
                metrics["side2"]+=1
                ready[side]+=1

    for counts,b,suffix in ((possible,ball["ball"],"Ref"),(ready,ball["ballHit"],"")):
        a,c=sorted(counts[s] for s in match.SIDES)
        for key,yes in zip(FORM,(c>=5,c>=8,a>=5,a>=5 and b==1),strict=True):
            if yes:
                metrics[key+suffix]+=1
                if not suffix:
                    observed[key].add(t.number)


def check(c):
    def ordered(*keys):
        values=[c[k] for k in keys]
        if sorted(values)!=values or values[0]<0:
            raise ValueError(("order mismatch",keys,values))
    ordered("ident","linked","actors")
    ordered("team","votes","linked","estimates")
    ordered("side2","within2","within5","xy","found","pitch","actors")
    ordered("within1","within2","found","linked")
    ordered("keeper","keeperRef","actors")
    ordered("keeper","keeperPred","estimates")
    ordered("auxHit","aux","ballGiven")
    ordered("directHit","direct","ballGiven")
    ordered("mapped","play","samples")
    ordered("ballHit","ball5","ballGiven","ball","samples")
    ordered("noBallGiven","noBall","samples")
    ordered("multiGiven","multiBall","samples")
    for key in FORM:
        ordered(key,key+"Ref","refCamera","samples")
    for suffix in ("","Ref"):
        ordered(*[k+suffix for k in ("withBall","both5","any5")])
        ordered("any8"+suffix,"any5"+suffix)
    if (c["ball"]+c["noBall"]+c["multiBall"]!=c["samples"] or c["ballGiven"]!=c["direct"]+c["aux"]
            or c["ballHit"]!=c["directHit"]+c["auxHit"]):
        raise ValueError("ball populations disagree")


def time_windows(film,truth,ids,hz):
    track=np.full((len(film),len(truth)),-2,dtype=np.int32)
    for i,t in enumerate(film):
        for a in t.athletes:
            target=a["id"]
            track[i,truth[target]]=ids[t.track(t.pairs[target])] if target in t.pairs else -1
    if np.count_nonzero(track>=0)!=sum(len(t.pairs)for t in film):
        raise ValueError("tracks disagree with spatial counts")
    return {str(sec):windows(track,int(sec*hz),hz//2) for sec in SPAN}


def evaluate(film,lookup,hz=None):
    metrics=blank()
    errors=[]
    observed={k:set() for k in PAIRED}
    for t in film:
        increments(t,lookup,metrics,errors,observed)
    totals,truth,ids=match.identity(film)
    metrics.update(totals)
    check(metrics)
    if (len(errors)!=metrics["xy"] or any(len(observed[k])!=metrics[k]for k in PAIRED)):
        raise ValueError("trace does not reconcile")
    result=dict(counts=dict(metrics),errors=np.round(np.asarray(errors,float),7).tolist())
    if hz is not None:
        result["windows"]=time_windows(film,truth,ids,hz)
    return result,observed


def one(game,run,hz):
    film=match.align(game,run)
    lookup,votes=match.directions(film)
    result,_=evaluate(film,lookup,hz)
    if max(votes)!=result["counts"]["team"] or sum(votes)!=result["counts"]["votes"]:
        raise ValueError("mismatched orientation")
    stats=Counter(t.observed["state"]for t in film)
    candidates=Counter(q["type"]for q in run["events"])
    return dict(result,left=lookup["left"],agreement=votes,state=dict(stats),events=dict(candidates))


def both(game,runs):
    first,second=product.MODES
    common=match.same_inputs(runs[first],runs[second])
    stats={}
    traces={}
    for mode in product.MODES:
        film=match.align(game,runs[mode])
        lookup,_=match.directions(film)
        chosen=[t for t in film if t.number in common]
        stats[mode],traces[mode]=evaluate(chosen,lookup)
        stats[mode]["left"]=lookup["left"]
    refkeys={"linked":"actors","within2":"pitch","side2":"pitch","ballHit":"ball",
             **{k:k+"Ref" for k in FORM}}
    table={}
    for k,refkey in refkeys.items():
        a,b=traces[first][k],traces[second][k]
        n=stats[first]["counts"][refkey]
        if n!=stats[second]["counts"][refkey] or len(a|b)>n:
            raise ValueError("different common populations")
        table[k]=dict(both=len(a&b),first=len(a-b),second=len(b-a),neither=n-len(a|b))
    return dict(n=len(common),summary=stats,pairs=table)


def process(key,split,mode,sig):
    game=ref.read(key,split,ref.version())
    runs={m:product.read(m,key,split,product.version()) for m in sig["video"]}
    if mode=="paired":
        result=both(game,runs)
    else:
        result=one(game,runs[mode],product.MODES[mode])
    return dict(version=sig,results=result)


def read(key,split,mode,rev):
    entry=load(path(key,mode))
    if entry["version"]!=signature(key,split,mode,rev):
        raise ValueError("signed GSR input mismatch")
    return entry["results"]


def main():
    modes=(*product.MODES,"paired")
    parser=argparse.ArgumentParser()
    parser.add_argument("--split",action="append",choices=src.SPLITS)
    parser.add_argument("--mode",action="append",choices=modes)
    parser.add_argument("--clips",nargs="+")
    opt=parser.parse_args()
    rev=revision()
    chosen=set()
    start=time.monotonic()
    for split in opt.split or src.SPLITS:
        with src.open_split(split,verify=False) as (_,names,_digest):
            for key in names:
                if opt.clips and key not in opt.clips:
                    continue
                chosen.add(key)
                for mode in opt.mode or modes:
                    f=path(key,mode)
                    if not f.exists():
                        sig=signature(key,split,mode,rev)
                        output=process(key,split,mode,sig)
                        save(f,output)
                    score=read(key,split,mode,rev)
                    print(split,key,mode,score["n"] if mode=="paired" else score["counts"]["linked"],
                          round(time.monotonic()-start,1),flush=True)
    if opt.clips and set(opt.clips)!=chosen:
        raise ValueError("unknown clip")
    if revision()!=rev:
        raise RuntimeError("scorer changed")


if __name__=="__main__":
    main()

