"""Within-clip comparisons across production video sample caps on the sealed tennis set."""
from __future__ import annotations
import numpy as np

from common import CACHE,HERE,OUT,RAW,STUDIO,load,save,guard,ratio,rates,summarize
import rally_rates as runs
import score_rally as check
import rally

TAG="rally-rates-v2"
CAPS=runs.CAPS
DEFAULT=15


def swing_flags(x,y):
    """Clip-level joint counts. Same annotated swing can match at most one call per condition."""
    assert [(q["frame"],q["side"]) for q in x]==[(q["frame"],q["side"]) for q in y]
    a={q["frame"]for q in x if q["linked"]}
    b={q["frame"]for q in y if q["linked"]}
    return dict(n=len(x),both=len(a&b),first=len(a-b),second=len(b-a),neither=len(x)-len(a|b))


def ball(row):
    return dict(**rates(row["hits"],row["detected"],row["visible"]),
                covered=row["covered"],hidden=row["hidden"],hiddenCalls=row["hiddenCalls"])


def ball_group(rows):
    return dict(**summarize(rows),**{k:sum(r[k]for r in rows)for k in ("covered","hidden","hiddenCalls")})


def judge(data,refs,fps,truth,common_ids):
    doc=dict(data,task=dict(first=0,target=None))
    result=check.check_one(doc,refs,fps)
    feeds=dict(sport="tennis",fps=fps,frames=doc["frames"])
    each=check.ball_score(feeds,truth)
    all_caps={k:v for k,v in truth.items()if k in common_ids}
    common=check.ball_score(feeds,all_caps)
    assert common["covered"]==len(all_caps)
    rows=result["rows"]
    ends=sum(a["linked"]and b["linked"]for a,b in zip(rows,rows[1:]))
    joined=sum(x["adjacent"]for x in result["exchanges"])
    assert ends>=joined
    return dict(**result,provider=each,present=ball(common),endpoints=ends)


def actions_view(z):
    return sorted([r["call"]for r in z["rows"]if r["call"]]+z["unmatched"],
                  key=lambda q:(q["t"],q["side"]))


def comparable(record):
    """Project only call fields common to first replay and the input cap study."""
    def project(call):
        if call is None:
            return None
        if set(call) not in ({"t","known","kind","side"},{"t","known","kind","side","id","scene"}):
            raise ValueError("changed call schema")
        return {k:call[k] for k in ("t","known","kind","side")}
    return dict(rows=[dict(r,call=project(r["call"])) for r in record["rows"]],
                unmatched=[project(c) for c in record["unmatched"]],
                **{k:record[k] for k in ("exchanges","totals","provider")})


def run_clip(i,q,revision,caps=CAPS):
    fps=q["fps"]
    refs=[dict(t=x["frame"]/fps,**x)for x in q["touches"]]
    truth=check.labels(RAW/"rack"/f"{i:04}.csv")
    raw={h:load(runs.dest(i,h))for h in caps}
    indices={h:runs.validate(raw[h],q,h,revision)for h in caps}
    ids=set.intersection(*(set(t)for t in indices.values()))
    prior=load(OUT/rally.TAG/(str(i)+".json"))
    assert prior["review"]==rally.SEAL and prior["impl"]==revision["application"] and prior["frames"]==q["n"]
    original=prior["groups"]["native_full"]
    original=comparable(original)
    base=raw[DEFAULT]
    groups={}
    for h in caps:
        d=raw[h]
        z=judge(d,refs,fps,truth,ids)
        assert z["provider"]["covered"]==len(set(indices[h])&truth.keys())
        if indices[h]==indices[DEFAULT]:
            assert d["frames"]==base["frames"] and d["actions"]==base["actions"] and d["exchange"]==base["exchange"]
        if 60 in caps and indices[h]==indices[60]:
            full=raw[60]
            assert d["frames"]==full["frames"] and d["actions"]==full["actions"] and d["exchange"]==full["exchange"]
        times=np.diff([f["t"]for f in d["frames"]])
        reduced=comparable(z)
        groups[str(h)]=dict(**z,gapMax=float(times.max()),gapMin=float(times.min()),
                            allFrames=len(indices[h])==q["n"],sameDefault=indices[h]==indices[DEFAULT],
                            samePriorActions=actions_view(reduced)==actions_view(original),
                            samePriorProvider=z["provider"]==original["provider"],
                            samePrior=(reduced==original),
                            prior=swing_flags(original["rows"],z["rows"]))
    for group in groups.values():
        group["paired"]=swing_flags(groups[str(DEFAULT)]["rows"],group["rows"])
    return dict(clip=i,fps=fps,n=q["n"],common=len(ids),marks=len(truth),groups=groups)


def boot(pairs):
    """Two-sided percentile interval. Re-use the same draw for every cap comparison."""
    a=np.array([[p["n"],p["second"]-p["first"]]for p in pairs],dtype=int)
    assert (a[:,0]>0).all()
    sample=np.random.default_rng(290425).integers(len(a),size=(10000,len(a)))
    totals=a[sample].sum(1)
    x,y=np.quantile(totals[:,1]/totals[:,0],[.025,.975])
    return dict(**{k:sum(x[k]for x in pairs) for k in ('n','first','second','both','neither')},delta=ratio(int(a[:,1].sum()),int(a[:,0].sum())),
                lower=round(float(x),7),upper=round(float(y),7),
                better=int((a[:,1]>0).sum()),worse=int((a[:,1]<0).sum()))


def metrics(clips,k):
    # Use the exact same rubric as in the resolution study, without its resampled clips.
    raw=[c["groups"][k]for c in clips]
    p=check.reduce_condition("cap_full",[dict(groups=dict(cap_full=q))for q in raw])
    return dict(**p,score=rates(p["linked"],p["frames"]["calls"],p["ref"]),
                endpoints=sum(c["endpoints"]for c in raw),
                common=ball_group([r["present"]for r in raw]),
                paired=boot([r["paired"]for r in raw]),prior=boot([r["prior"]for r in raw]),
                **{j:sum(q[j]for q in raw)for j in ("sameDefault","allFrames","samePrior","samePriorActions","samePriorProvider")})


def compact(c):
    return dict(clip=c["clip"],n=c["n"],fps=c["fps"],common=c["common"],
                rates={h:dict(frames=r["totals"]["frames"],calls=r["totals"]["calls"],
                              joined=sum(e["adjacent"]for e in r["exchanges"]),
                              linked=sum(e["linked"]for e in r["rows"]),
                              outcomes="".join("T" if e["linked"] else "S" if e["around"] else
                                               "C" if e["contact"] else "B" if e["ball"] else
                                               "P" if e["player"] else "M" if e["play"] else "X" for e in r["rows"]))
                       for h,r in c["groups"].items()})


def collect():
    clips=[load(p)for p in sorted((OUT/TAG).glob("*.json"),key=lambda p:int(p.stem))]
    assert len(clips)==15 and set(c["clip"]for c in clips)==set(rally.manifest())
    items={str(h):metrics(clips,str(h))for h in CAPS}
    base=items[str(DEFAULT)]
    assert all(item["ref"]==107 and item["exchange"]["ref"]==92 and
               item["common"]["ref"]==base["common"]["ref"] and
               item["common"]["covered"]==base["common"]["covered"] for item in items.values())
    return dict(items=items,clips=[compact(q)for q in clips],
                samples=sum(q["n"]for q in clips),common=sum(q["common"]for q in clips),
                marks=sum(q["marks"]for q in clips))


def clip_rows():
    for path in sorted((OUT/TAG).glob("*.json"),key=lambda p:int(p.stem)):
        q=load(path)
        for k,r in q["groups"].items():
            m=metrics([q],k)
            yield dict(clip=q["clip"],cap=int(k),source_fps=q["fps"],source_frames=q["n"],frames=m["frames"]["frames"],
                       min_gap_s=r["gapMin"],max_gap_s=r["gapMax"],common_frames=q["common"],all_annotations=q["marks"],
                       **{j:r[j]for j in ("allFrames","sameDefault","samePrior","samePriorActions","samePriorProvider")},
                       **m["score"],**{j:m[j]for j in (*check.STAGES,"timed","strict","endpoints")},
                       **{f"exchange_{j}":v for j,v in m["exchange"].items()},
                       **{f"vs_default_{j}":v for j,v in r["paired"].items()},
                       **{f"common_{j}":v for j,v in m["common"].items()},
                       **{f"ball_{j}":v for j,v in m["provider"].items()})


def swing_rows():
    for path in sorted((OUT/TAG).glob("*.json"),key=lambda p:int(p.stem)):
        q=load(path)
        for k,r in q["groups"].items():
            for n,e in enumerate(r["rows"],1):
                c=e["call"]or {}
                yield dict(clip=q["clip"],cap=int(k),stroke=n,**{j:v for j,v in e.items()if j!="call"},
                           **{f"prediction_{j}":c.get(j)for j in ("t","known","side","kind","id")})


def run():
    guard(TAG,[HERE/"score_rally_rates.py",HERE/"score_rally.py",HERE/"rally_rates.py",HERE/"RALLY_RATES.md",
               HERE/"matchers.py",STUDIO/"tools/racket_audit.py"])
    sig=runs.signature()
    for i,q in rally.manifest().items():
        save(OUT/TAG/(str(i)+".json"),run_clip(i,q,sig))
    results=collect()
    for k,q in results["items"].items():
        print(k,q["score"],q["paired"],q["common"],q["samePrior"],flush=True)


if __name__=="__main__":
    run()

