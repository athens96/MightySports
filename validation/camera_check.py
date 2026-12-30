"""Paired still-image camera scores and complete opportunity counts.

The primary denominator includes missing homographies. All image-space methods
see the same picture. WC and TS grid points never enter the learned selector.
"""
from __future__ import annotations

import argparse
from collections import Counter
import time

import cv2 as cv
import numpy as np

from common import CACHE,OUT,HERE,load,save,file_hash,guard
import field
import field_truth
import score_field as existing
import camera_inventory as source
from camera_inventory import require
import camera_apps as app
import camera_candidates as options
import camera_predict as images
import camera_truth as truth
import camera_risk as learned

TAG="mark-evaluation"
SPEC=(*source.GROUPS,"wc","ts")
METHODS=("app","points","joint","any","gate")
COLD={"test":"sn","wc":"wc","ts":"ts"}
SUMMARY=("mapped","measured","near","hit","large","far","concurrent","both","gain","lost","goodPhoto",
         "badPhoto","scored","linePhoto","lineHit","span10","hit10","span30","hit30")


def version():
    return guard(TAG,[HERE/n for n in ("CAMERA_FIT.md","camera_check.py","camera_risk.py","camera_truth.py",
                        "camera_inventory.py","camera_candidates.py","camera_apps.py","field.py","field_truth.py",
                        "score_field.py")])


def path(kind):
    require(kind in SPEC,"still-image study")
    return OUT/TAG/(kind+".json")


def base(kind):
    if kind in COLD:return CACHE/field.TAG/COLD[kind]
    return CACHE/app.TAG/kind


def signature(kind,device,code):
    baseline=base(kind)
    blocks=sorted(baseline.glob("*.json"))
    require(len(blocks)==len(images.pieces(kind)),"cold baseline coverage")
    return dict(version=code,input=learned.source(kind,device),chosen=file_hash(learned.TUNE),
                app=field.revision(),block={p.stem:file_hash(p)for p in blocks},kind=kind)


def read(kind,device,code):
    data=load(path(kind))
    expected=source.GROUPS[kind][0]if kind in source.GROUPS else field.COLD[kind]
    require(data["source"]==signature(kind,device,code)and data["n"]==len(data["rows"])==expected,
            "still image results")
    return data["rows"]


def baseline(kind):
    if kind in COLD:
        return existing.predictions(COLD[kind],field.revision(),app.read_archive())
    return app.read(kind,app.stamps(app.version()))


def models(record,pick,cut,standard,scaled):
    maps=dict(app=standard["matrix"])
    selected=learned.decision(record,pick,-200)
    accepted=learned.decision(record,pick,cut)
    for key,s in (("points",record["points"]),("joint",record["joint"]),("any",selected),("gate",accepted)):
        maps[key]=None if not s else np.asarray(s["matrix"])@(truth.SCALE if scaled else np.eye(3))
    return maps


def ranges(visible,points,estimate):
    ground=np.full((105,68,2),np.nan)
    ground.reshape(-1,2)[visible]=field_truth.warp(estimate,points)
    s={}
    for delta in (10,30):
        e1=ground[delta:]-ground[:-delta]
        e2=ground[:,delta:]-ground[:,:-delta]
        d=np.concatenate((np.linalg.norm(e1,axis=2).ravel(),np.linalg.norm(e2,axis=2).ravel()))
        error=np.abs(d[np.isfinite(d)]-delta)
        s["span"+str(delta)]=len(error)
        s["hit"+str(delta)]=int((error<=2).sum())
        s["med"+str(delta)]=existing.quantile(error)
    return s


def summary(h,px,reference,err,first,segments,mask):
    n=len(reference)
    require(len(px)==len(reference),"matching points")
    has=h is not None
    eligible=has and n>0
    med=float(np.median(err))if eligible else None
    line=existing.line_residual(h,segments)if has and segments else None
    accept=np.zeros(n,bool)if err is None else err<=2
    prior=np.zeros(n,bool)if first is None else first<=2
    uv=dict(mapped=int(has),measured=(n if has else 0),near=int((err<=1).sum())if eligible else 0,
            hit=int(accept.sum()),large=int((err>5).sum())if eligible else 0,
            far=int((err>10).sum())if eligible else 0,
            concurrent=n if eligible and first is not None else 0,both=int((accept&prior).sum()),
            gain=int((accept&~prior).sum()),lost=int((prior&~accept).sum()),
            goodPhoto=int(eligible and med<=2),badPhoto=int(eligible and med>5),scored=int(eligible),
            linePhoto=int(line is not None),lineHit=int(line is not None and line<=2),line=line,
            median=round(med,6)if eligible else None,span10=0,span30=0,hit10=0,hit30=0,med10=None,med30=None)
    if mask is not None and eligible:uv.update(ranges(mask,px,h))
    if mask is None:uv.update(errors=[]if not eligible else np.round(err,6).tolist())
    require(uv["hit"]<=uv["measured"]<=n and uv["hit"]==uv["both"]+uv["gain"]and
            uv["hit"]+uv["large"]<=uv["measured"],"absolute agreement")
    return uv


def evaluate(mats,px,reference,segments=None,mask=None):
    errors={k:truth.distance(h,px,reference)if h is not None else None for k,h in mats.items()}
    result={k:summary(h,px,reference,errors[k],errors["app"],segments,mask)for k,h in mats.items()}
    require(all(v["both"]+v["lost"]==result["app"]["hit"]for v in result.values()),"intersection arithmetic")
    return result


def identify(record,estimate,pick,outcome):
    any_fit=learned.decision(record,pick,-200)
    require(estimate["digest"]==record["jpeg"],"app and camera JPEG mismatch")
    return dict(file=record["name"],state=estimate["state"],people=estimate["players"],
                count=len(record["candidates"]),band=pick["band"]if pick else None,
                chosen=any_fit["method"]if any_fit else None,score=pick["relative"]if pick else None,
                result=outcome)


def study_sn(kind,device,forest,cut,prior):
    for _,batch,refs in truth.batches(kind,device):
        proposals=learned.select(batch,forest)
        for record,pick,ref in zip(batch,proposals,refs,strict=True):
            old=prior[record["name"]]
            pred=models(record,pick,cut,old,False)
            q=evaluate(pred,ref.pixels,ref.metres,ref.segments)
            origin={k:v for k,v in ref.info.items()if k in ("i","game","league","period","event","base","role")}
            yield dict(**identify(record,old,pick,q),**origin,lines=len(ref.segments),
                       ref=len(ref.metres),rejected=ref.rejected)


def study_wc(kind,device,forest,cut,prior):
    sig=images.signature(kind,device,images.version())
    source_code=options.version()
    labels=dict(field_truth.world_refs(kind))
    n=0
    for part in images.pieces(kind):
        batch=options.read(kind,part,source_code,sig)
        choices=learned.select(batch,forest)
        for record,pick in zip(batch,choices,strict=True):
            frame=record["name"]
            old=prior[frame]
            matrix=labels.pop(frame)
            mask,pixels=field_truth.visible_grid(matrix)
            pred=models(record,pick,cut,old,True)
            q=evaluate(pred,pixels[mask],field_truth.GRID[mask],mask=mask)
            yield dict(**identify(record,old,pick,q),i=n,game=old["sequence"],league=kind,period=None,
                       event=None,base=None,role="unknown",lines=0,ref=int(mask.sum()),rejected=0)
            n+=1
    require(not labels and n==field.COLD[kind],"complete WC gallery")


def run(kinds,device):
    cv.setNumThreads(1)
    code=version()
    forest=learned.reader(device)
    cut=learned.chosen(device)
    begin=time.monotonic()
    for kind in kinds:
        if path(kind).exists():
            rows=read(kind,device,code)
        else:
            stamps=signature(kind,device,code)
            prior=baseline(kind)
            fn=study_sn if kind in source.GROUPS else study_wc
            rows=list(fn(kind,device,forest,cut,prior))
            require(len(rows)==len(prior)==len(set(d["file"]for d in rows))and
                    [d["i"]for d in rows]==list(range(len(rows))),"still frame ordering")
            save(path(kind),dict(n=len(rows),source=stamps,rows=rows))
        print(kind,len(rows),sum(r["ref"]for r in rows),round(time.monotonic()-begin,2),flush=True)
        for method in METHODS:
            print(method,*[sum(v["result"][method][k]for v in rows)for k in ("mapped","measured","hit","large")],flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("kinds",nargs="+",choices=SPEC)
    cli.add_argument("--device",choices=("mps","cpu"),default="mps")
    args=cli.parse_args()
    run(args.kinds,args.device)

