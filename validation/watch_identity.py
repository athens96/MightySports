"""Post-hoc check of Metrica event IDs vs tracking near the two pass endpoints.

Never modify the strict matches, commentary, labels, or source coordinates.
Spatial agreement refers to tracked locations at the reference timestamps.
It is not an independent recording of the players' identities.
"""
import argparse
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np

import endpoint_labels
import feeds
import matchers
import playback
from common import file_hash, load


def compare(labels, data, sides, predictions, replies):
    counts,issues=Counter(passes=len(labels),answers=len(replies)),[]
    xy=data["xy"]
    observations={}
    disputed=set()
    for event in labels:
        for field,time,point in (("track","from","a"),("other","t","b")):
            k=round(25*event[time])-1
            tag=event[field]
            if (not 0<=k<len(xy) or abs(data["t"][k]-event[time])>.00001 or
                    data["period"][k]!=event["scene"] or sides[tag]!=event["side"]):
                raise ValueError("wrong period, time, or kit")
            if event[point] is None:
                continue
            ref=event[point]
            dist=np.linalg.norm(xy[k]-ref,axis=1)
            observations[event["id"],field]=dist
            if not np.isfinite(dist[tag]):
                counts["absent"]+=1
                continue
            counts["seen"]+=1
            counts["within"]+=int(dist[tag]<=1.5)
            near=[i for i,team in enumerate(sides) if team==event["side"] and dist[i]<=1.5]
            if dist[tag]>5 and len(near)==1:
                disputed.add((event["id"],field))
                counts["conflicts"]+=1
                issues.append(dict(id=event["id"],t=event[time],scene=event["scene"],field=field,
                                   tagged=tag,nearest=near[0],distance=round(float(dist[tag]),2)))

    def spatial(a,b):
        dt=[abs(a[k]-b[k]) for k in ("from","t")]
        if max(dt)>.600001:
            return math.inf
        for field in ("track","other"):
            d=observations.get((b["id"],field))
            if d is None or sides[a[field]]!=a["side"] or not d[a[field]]<=1.5:
                return math.inf
        return sum(dt)

    exact=matchers.pair(predictions,labels,times=("from","t"))
    geo=matchers.grouped(predictions,labels,("scene","side"),spatial)
    linked={predictions[i]["id"] for i,_ in exact}
    counts["strict"]=len(replies & linked)
    for i,j in geo:
        p,q=predictions[i],labels[j]
        if p["id"] not in replies:
            continue
        counts["reply_spatial"]+=1
        counts["reply_both"]+=p["id"] in linked
        if p["id"] not in linked and any((q["id"],field) in disputed and p[field]!=q[field]
                                         for field in ("track","other")):
            counts["reply_conflict"]+=1
    return counts,issues


def report(root):
    games,total={},Counter()
    for key in ("M1","M2","M3"):
        data=load(root/f"{key}-10-all.json")
        meta=load(feeds.BASE/(key+".json"))
        frozen=playback.path(key,10,False)
        source=feeds.BASE/(key+".npz")
        if data["stamp"]["coordinates"]!=file_hash(source) or data["stamp"]["detections"]!=file_hash(frozen):
            raise ValueError("source changed")
        replies=[q["ref"][-1] for q in data["rows"] if q.get("reply")=="패스 후보"]
        preds=[p for p in load(frozen)["events"] if p["type"]=="pass"]
        if len(set(replies))!=len(replies) or not set(replies)<={p["id"] for p in preds}:
            raise ValueError("invalid reply")
        with np.load(source) as xy:
            values,issues=compare(endpoint_labels.fetch(meta)[0],xy,[None]+[p["side"] for p in meta["players"]],
                                  preds,set(replies))
        total.update(values)
        games[key]=dict(counts=values,conflicts=issues)
    return dict(counts=total,games=games)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("results",type=Path)
    parser.add_argument("output",type=Path)
    options=parser.parse_args()
    records=report(options.results)
    encoded=json.dumps(records,indent=2,allow_nan=False)
    with options.output.open("x") as dst:
        dst.write(encoded)
    print(records["counts"])
