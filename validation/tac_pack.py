"""Season and match aggregates only. TACDEC, Kassab et al., doi:10.1145/3625468.3652166."""
from __future__ import annotations

from collections import Counter, defaultdict
from functools import lru_cache

import numpy as np

from common import load,ratio
import tac_run as app
import tac_score as measure
import tac_source as source
import tac_pixels

TAG=measure.TAG
CLOCK=measure.CLOCKS[0]
SIZES={2021:(70,92),2022:(176,333)}
REPS=10_000
KEYS=("n","sections","active","half","play","playAny")
SAMPLE_KEYS=("n",*measure.FRAME_KEYS)


@lru_cache(maxsize=3)
def weights(games):
    if not games:
        raise ValueError("empty game list")
    # Use the same whole-game bootstrap draws for every condition.
    val=np.random.default_rng(984511+games).multinomial(games,[1/games]*games,size=REPS).astype(float)
    val.flags.writeable=False
    return val


def interval(tallies):
    """Sum within games before taking the ratio. Skip draws with no denominator."""
    matrix=np.asarray(tallies,float)
    if matrix.ndim!=2 or matrix.shape[1]!=2 or not np.all(np.isfinite(matrix)):
        raise ValueError("expected numerator and denominator by game")
    if np.any(np.abs(matrix[:,0])>matrix[:,1]):
        raise ValueError("difference out of range")
    count=int(np.sum(matrix[:,1]>0))
    mass=int(matrix[:,1].sum())
    total=int(matrix[:,0].sum())
    ci=None
    repetitions=0
    if count>=2:
        a,b=(weights(len(tallies))@matrix).T
        k=b>0
        repetitions=int(k.sum())
        if repetitions>=.95*REPS:
            ci=np.quantile(a[k]/b[k],[.025,.975]).round(7).tolist()
    return dict(total=total,base=mass,rate=ratio(total,mass),ci=ci,games=count,repetitions=repetitions)


def selections():
    for k in measure.KINDS:
        for part in measure.SPLITS:
            if k=="live" and part in ("prior","without"):
                continue
            yield k,part


def by_match(documents):
    groups=defaultdict(list)
    for doc in documents:
        groups[doc["game"]].append(doc)
    return [(g,groups[g])for g in sorted(groups)]


def grouped(items,kind,part="all"):
    return [q for q in items if measure.choose(q,kind,part)]


def verify(q,meta,reference,mode,sig):
    if (q["key"],q["year"],q["game"],q["media"],q["mode"],q["revision"])!=(
            meta["key"],meta["year"],meta["game"],meta["n"],mode,sig):
        raise ValueError("wrong season, run or input")
    samples=q["samples"]
    if samples["n"]!=app.tac_clock.observed(meta["n"],app.MODES[mode]):
        raise ValueError("wrong input length")
    if samples["n"]!=sum(samples[k] for k in app.STATES):
        raise ValueError("unknown state")
    ids=set(measure.indices(meta["n"],app.MODES[mode]))
    shared=set.intersection(*(set(measure.indices(meta["n"],hz))for hz in app.MODES.values()))
    for name in measure.CLOCKS:
        rows=q["clocks"][name]
        counts=Counter()
        for x,(idx,a,b,kind,partial,prior)in zip(rows,measure.labelled(reference,name),strict=True):
            used=shared if name=="shared"else ids
            n=sum(a<=i<=b for i in used)
            if (x["index"],x["kind"],x["partial"],x["prior"],x["n"])!=(idx,kind,partial,prior,n):
                raise ValueError("label mismatch")
            bins=Counter(x["states"])
            if sum(bins.values())!=n or set(bins)-set(measure.SHORT.values()):
                raise ValueError("state summary")
            if any(x[k]!=bins[s]for k,s in measure.SHORT.items()):
                raise ValueError("state count")
            if x["half"]!=(n>0 and x["play"]*2>=n):
                raise ValueError("threshold")
            for k in SAMPLE_KEYS:
                if x[k]<0:
                    raise ValueError("negative events")
                counts[k]+=x[k]
        if any(counts[k]>samples[k] for k in SAMPLE_KEYS):
            raise ValueError("duplicate observations")


def documents(year,mode):
    clips=[q for q in source.sources()if q["year"]==year]
    if (len({r["game"]for r in clips}),len(clips))!=SIZES[year]:
        raise ValueError("unexpected split")
    reference=source.labels()
    stamp=measure.revision()
    result=[]
    for r in clips:
        q=load(measure.dest(r,mode))
        verify(q,r,reference[r["key"]],mode,stamp)
        result.append(q)
    return result


def all_samples(docs):
    return {k:sum(d["samples"][k] for d in docs)for k in SAMPLE_KEYS}


def summary(docs):
    result=dict(samples=all_samples(docs),byKind={},clocks={},exposure={})
    by=by_match(docs)
    for kind in measure.KINDS:
        result["byKind"][kind]={}
        result["clocks"][kind]={}
    for clock in measure.CLOCKS:
        bundle=[q for d in docs for q in d["clocks"][clock]]
        for kind,subset in selections():
            if clock!=CLOCK and subset!="all":
                continue
            rows=grouped(bundle,kind,subset)
            score=measure.sum_rows(rows)
            if subset=="all":
                result["clocks"][kind][clock]={k:score[k]for k in KEYS}
            if clock==CLOCK:
                result["byKind"][kind][subset]=score
    for kind in measure.KINDS:
        tallies=[]
        for _,group in by:
            marked=grouped([q for d in group for q in d["clocks"][CLOCK]],kind)
            tallies.append((sum(q["play"]for q in marked),sum(q["n"]for q in marked)))
        rate=interval(tallies)
        r=result["byKind"][kind]
        if (rate["total"],rate["base"])!=(r["all"]["play"],r["all"]["n"]):
            raise ValueError("different uncertainty population")
        result["exposure"][kind]=rate
        for a,b in [("complete","partial")]+([("prior","without")]if kind=="replay"else []):
            if any(r[a][k]+r[b][k]!=r["all"][k]for k in r["all"]):
                raise ValueError("not a partition")
    known=[r["all"] for r in result["byKind"].values()]
    result["unlabelled"]={k:result["samples"][k]-sum(d[k]for d in known)for k in SAMPLE_KEYS}
    return result


def matched(study):
    left,right=(study[k] for k in app.MODES)
    for a,b in zip(left,right,strict=True):
        if (a["key"],a["year"],a["game"])!=(b["key"],b["year"],b["game"]):
            raise ValueError("different clips")
        rows=measure.paired({q["mode"]:q["clocks"]["shared"]for q in (a,b)})
        yield dict(game=a["game"],year=a["year"],rows=rows)


def paired_summary(study):
    result={}
    by=by_match(matched(study))
    for kind in measure.KINDS:
        groups=[grouped([r for x in docs for r in x["rows"]],kind) for g,docs in by]
        total=lambda k:sum(q[k] for group in groups for q in group)
        stats={k:total(k)for k in ("both","first","second","neither","n")}
        stats["delta"]=interval([(sum(r["second"]-r["first"]for r in rows),sum(r["n"]for r in rows))
                                 for rows in groups])
        if sum(stats[k]for k in ("both","first","second","neither"))!=stats["n"]:
            raise ValueError("invalid pairing")
        result[kind]=stats
    return result


def season(year,pixels,modes):
    study={k:documents(year,k)for k in modes}
    primary=study["standard"]
    first=pixels[str(year)]
    if sum(d["media"]for d in primary)!=first["frames"]:
        raise ValueError("timing check")
    combined={k:summary(v)for k,v in study.items()}
    compare=paired_summary(study)if "detail"in study else None
    for key,s in combined.items():
        if first["checked"+str(app.MODES[key])]!=s["samples"]["n"]:
            raise ValueError("different decoder")
        if compare:
            for kind in measure.KINDS:
                match=compare[kind]
                single="first"if key=="standard"else "second"
                shared=s["clocks"][kind]["shared"]
                if match["both"]+match[single]!=shared["play"]or match["n"]!=shared["n"]:
                    raise ValueError("shared population")
    return dict(games=SIZES[year][0],clips=len(primary),modes=combined,paired=compare)


def collect(modes=tuple(app.MODES)):
    pixels=tac_pixels.collect()
    years={str(year):season(year,pixels,modes)for year in measure.YEARS}
    for mode in modes:
        labels=[v["modes"][mode]["byKind"] for v in years.values()]
        if [sum(q[k]["all"]["sections"] for q in labels)for k in measure.KINDS]!=[363,473]:
            raise ValueError("unexpected label count")
    return dict(pixels=pixels,years=years,repetitions=REPS)


def match_rows(tac):
    for yr,values in tac["years"].items():
        for name in values["modes"]:
            docs=documents(int(yr),name)
            for g,group in by_match(docs):
                for kind in measure.KINDS:
                    head=dict(year=yr,game=g,clips=len(group),mode=name,scene=kind)
                    for clock in measure.CLOCKS:
                        selected=grouped([q for d in group for q in d["clocks"][clock]],kind)
                        yield dict(**head,clock=clock,**measure.sum_rows(selected))


def paired_rows(tac):
    for yr,values in tac["years"].items():
        if not values["paired"]:
            continue
        docs={m:documents(int(yr),m)for m in app.MODES}
        for g,group in by_match(matched(docs)):
            for kind in measure.KINDS:
                selected=grouped([q for d in group for q in d["rows"]],kind)
                yield dict(year=yr,game=g,clips=len(group),scene=kind,
                           **{k:sum(q[k]for q in selected)for k in ("both","first","second","neither","n")})


if __name__=="__main__":
    p=collect()
    for y,d in p["years"].items():
        for k,s in d["modes"].items():
            print(y,k,s["exposure"],s["unlabelled"]["n"],flush=True)
        print(y,d["paired"],flush=True)
