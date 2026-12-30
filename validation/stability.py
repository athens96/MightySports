"""Temporal reliability on labeled athlete tracks, including missing detections.

For each source track visible at each sampled instant across a time horizon, report
whether both endpoints were localized, the endpoint ID was unchanged, and ALL
sampled detections retained a single ID. Never infer object presence across gaps.
"""
from __future__ import annotations

import argparse
import collections
import math
import tarfile

import numpy as np
from scipy.optimize import linear_sum_assignment

from common import CACHE,OUT,RAW,load,ratio,save
from tools.court_audit import _valid,_overlap,load_labels
from score_video import prepare
from score_mot import observations,ground_truth
from mot import FILE


def linked(sample,ref,w,h,indices):
    # Each player box is matched only once. The product reports bottom centres.
    valid=[(idx,box) for idx,box in enumerate(ref[:-1])if _valid(box)]
    targets=sample["players"]
    row=np.full(len(ref)-1,-2,dtype=np.int64)
    for idx,_ in valid:
        row[idx]=-1
    if not valid or not targets:
        return row
    boxes=[((p["u"]-p["w"]/2)*w,(p["v"]-p["h"])*h,p["w"]*w,p["h"]*h)for p in targets]
    matrix=_overlap([q[1]for q in valid],boxes)
    keep=matrix>=.5
    i,j=linear_sum_assignment(len(ref)*keep+matrix,maximize=True)
    distinct=set()
    for a,b in zip(i,j,strict=True):
        if not keep[a,b]:
            continue
        code=(int(sample["scene"]),str(targets[b]["id"]))
        if code in distinct:
            raise ValueError("repeated athlete ID")
        distinct.add(code)
        row[valid[a][0]]=indices.setdefault(code,len(indices))
    return row


def windows(records,steps,stride=1):
    # Matrix values are -2 for an absent reference, -1 for a missed detection.
    # Ignore windows with any absent reference. Keep misses in the denominator.
    if len(records)<=steps:
        return dict(eligible=0,first=0,both=0,same=0,allHit=0,continuous=0,recovered=0,
                    switched=0,dropped=0,halfHit=0)
    table=np.lib.stride_tricks.sliding_window_view(records,steps+1,axis=0)
    table=table[(table!=-2).all(axis=-1)]
    first=table[:,0]>=0
    last=table[:,-1]>=0
    both=first&last
    same=both&(table[:,0]==table[:,-1])
    allhit=(table>=0).all(axis=-1)
    continuous=same&(table==table[:,:1]).all(axis=-1)
    if steps%stride:
        raise ValueError("need exact subgrid")
    # Keep the full reference visibility requirement. Compare the same count of
    # predicted samples across sports by testing at every nominal half second.
    half_hit=same&(table[:,::stride]==table[:,:1]).all(axis=-1)
    return dict(eligible=len(table),first=int(first.sum()),both=int(both.sum()),
                same=int(same.sum()),allHit=int(allhit.sum()),continuous=int(continuous.sum()),
                recovered=int((same&~continuous).sum()),switched=int((both&~same).sum()),
                dropped=int((first&~last).sum()),halfHit=int(half_hit.sum()))


def evaluate(samples,indices,truth,width,height,rate,source,expected):
    if len(indices)!=len(samples)or len(samples)!=expected["samples"] or len(indices)!=len(set(indices)):
        raise ValueError("ambiguous frame index")
    slots={}
    linked_rows=np.array([linked(s,truth[i],width,height,slots)for s,i in zip(samples,indices,strict=True)])
    nref=int(np.count_nonzero(linked_rows!=-2))
    hit=int(np.count_nonzero(linked_rows>=0))
    if (nref,hit)!=(expected["player"]["ref"],expected["player"]["tp"]):
        raise ValueError("temporal and spatial scorers disagree")
    output={}
    indices=np.array(indices)
    for seconds in (.5,1,2,5):
        step=int(seconds*rate)
        spans=(indices[step:]-indices[:-step])/source
        error=max(abs(spans-seconds),default=0)
        if error>1.01/source+.0005:
            raise ValueError(("window length",seconds,error,source,rate))
        output[str(seconds)]={**windows(linked_rows,step,rate//2),"maxDelta":round(float(error),5)}
    return output


def for_teamtrack(tag,item):
    record=load(CACHE/tag/(item["key"]+".json"))
    samples,idx=prepare(record)
    gt=load_labels(RAW/"teamcsv"/(item["key"]+".csv"))
    return evaluate(samples,idx,gt,item["width"],item["height"],10 if item["sport"]=="basketball"else 6,item["fps"],item)


def for_mot(tag,item,archive):
    doc=load(CACHE/tag/(item["key"]+".json"))
    gt,*_=ground_truth(archive,doc["seq"],doc["n"])
    court=doc["sport"]=="basketball"
    samples=[observations(f,court)for _,f in doc["frames"]]
    idx=[i for i,_ in doc["frames"]]
    return evaluate(samples,idx,gt,1280,720,10 if court else 6,25,item)


def run(archive,tag):
    base=OUT/tag
    if not base.is_dir():
        return
    for path in sorted(base.glob("*.json")):
        data=load(path)
        name=OUT/"stability"/tag/path.name
        if tag.startswith("sportsmot"):
            stats=for_mot(tag,data,archive)
        else:
            stats=for_teamtrack(tag,data)
        save(name,dict(key=data["key"],tag=tag,view=data.get("view"),windows=stats))
        print(tag,data["key"],stats["1"]["continuous"],stats["1"]["eligible"],flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("tags",nargs="*")
    opts=cli.parse_args()
    tags=opts.tags or [p.name for p in sorted(OUT.iterdir()) if p.is_dir()and p.name.startswith(("video-test-","sportsmot-val-"))]
    with tarfile.open(FILE,"r:")as archive:
        for tag in tags:
            run(archive,tag)
