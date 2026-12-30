"""Use marks only at evaluation. Keep raw rankings and abstentions separate."""
from __future__ import annotations
from collections import Counter
from itertools import groupby

import numpy as np

from common import HERE,OUT,load,save,rates,guard
import aerial_run as run
import aerial_frames as source
import aerial_reference as truth
import score_aerial as primary
import score_video as base
import orb_train as training
from orb_samples import chunks
from score_aerial import valid

TAG="orb-score-v2"
ARMS=("app",*training.MODES,*(a+"T"for a in training.MODES))
SPLITS=("tune","val","test")


def baseline(row):
    raw=load(run.output(row))
    run.verify(raw,row,run.revision())
    records,idx=base.prepare(raw,run.filename(row))
    standard={}
    for i,r in zip(idx,records,strict=True):
        b=r["ball"]
        point=np.array([b["u"]*row["width"],b["v"]*row["height"]]) if b else None
        standard[i]=point
    return standard


def event(ref,point):
    call=point is not None
    if not valid(ref):
        return "D" if call else "N", None
    if not call:
        return "M",None
    hit=bool(training.inside(np.asarray([point],float),ref)[0])
    d=float(np.linalg.norm(point-ref[:2]-ref[2:]/2))
    return ("T" if hit else "F"), d


def summary(moments,arm):
    code="".join(m[arm]["code"] for m in moments)
    c=Counter(code)
    if not set(c)<=set("TFMND"):
        raise ValueError(code)
    hits=c["T"]
    calls=hits+c["F"]
    n=calls+c["M"]
    near=sum(m[arm]["distance"] is not None and m[arm]["distance"]<=12 for m in moments)
    valid_runs=[len(list(v))for flag,v in groupby(ch in "TFM"for ch in code)if flag]
    matched_runs=[len(list(v)) for code_,v in groupby(code)if code_=="T"]
    def windows(runs,d):
        return sum(max(0,k-d+1) for k in runs)
    series={str(d):[windows(matched_runs,d),windows(valid_runs,d)]for d in (2,6,18)}
    return dict(**rates(hits,calls,n),near=near,n=len(moments),unknown=c["D"]+c["N"],outside=c["D"],
                longest=max(matched_runs,default=0),windows=series,code=code)


def frame(x,counts,slot,arm,cut,ref):
    method=training.MODES[arm]
    order=training.ranks(x,counts,slot,arm)
    top=int(order[0])
    points=x["xy"][slot]
    score=int(counts[method][slot][top])
    eligible=points[x["solo"][slot]] if arm=="solo" else points
    if valid(ref):
        success=training.inside(eligible,ref)
        highest=bool(success[order[:5]].any())
        included=bool(success.any())
    else:
        highest,included=None,None
    state,dist=event(ref,points[top])
    after=event(ref,points[top]if score>=cut else None)
    assert state!="T" or highest
    assert not highest or included
    return dict(code=state,distance=dist,votes=score,best5=highest,covered=included,
                count=len(eligible)),dict(code=after[0],distance=after[1])


def score(row,info):
    d,v=training.read(row,info["features"])
    boxes,pts=truth.matrices(row)
    original=baseline(row)
    if not (np.array_equal(list(original),d["pts"][:,0])and np.array_equal(d["pts"][:,1],pts[d["pts"][:,0]])):
        raise ValueError("source frame IDs changed")
    moments=[]
    for i,t,sl in chunks(d):
        ref=boxes[i,-1]
        state,error=event(ref,original[i])
        m=dict(i=i,pts=t,app=dict(code=state,distance=error))
        for a in training.MODES:
            cut=info["selection"][a]["minimum"]
            m[a],m[a+"T"]=frame(d,v,sl,a,cut,ref)
        assert m["more"]["covered"]==m["motion"]["covered"]
        moments.append(m)
    result={arm:summary(moments,arm) for arm in ARMS}
    for a in training.MODES:
        q=result[a]
        q.update(best5=sum(m[a]["best5"] is True for m in moments),
                 covered=sum(m[a]["covered"] is True for m in moments),
                 candidates=sum(m[a]["count"] for m in moments))
        if not q["tp"]<=q["best5"]<=q["covered"]<=q["ref"]:
            raise ValueError("miscount")
    assert len({q["ref"] for q in result.values()})==1
    saved=load(OUT/primary.TAG/(row["seq"]+".json"))
    output=result["app"]
    if output["code"]!=saved["profile"]["ball"].replace("H","T") or output["near"]!=saved["within12"]["tp"]:
        raise ValueError("baseline differs")
    assert all(output[k]==a for k,a in saved["ball"].items())
    return dict(key=row["seq"],camera=row["camera"],part=source.group(row),
                moments=moments,results=result,
                selected={k:r["minimum"]for k,r in info["selection"].items()})


def main():
    guard(TAG,[HERE/f for f in ("score_orb.py","orb_samples.py","orb_train.py","orb_features.py",
                        "score_aerial.py","aerial_reference.py","score_video.py","aerial_run.py","ORB.md")])
    for camera in training.CAMERAS:
        _,info=training.restore(camera)
        verify={a:[] for a in training.MODES}
        for r in training.rows(camera,SPLITS):
            doc=score(r,info)
            if doc["part"]=="tune":
                for a in training.MODES:
                    verify[a].append(doc["results"][a+"T"])
            res=doc["results"]
            print(doc["part"],doc["key"],res["app"]["ref"],[res[k]["tp"] for k in ARMS],flush=True)
            save(OUT/TAG/(r["seq"]+".json"),doc)
        for a,records in verify.items():
            assert all(sum(q[k]for q in records)==info["selection"][a][k] for k in ("tp","pred","ref"))


if __name__=="__main__":
    main()

