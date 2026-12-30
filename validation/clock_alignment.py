"""Diagnose timebase error on IDSSE without any per-event alignment of the evaluation interval.

Use only the first five minutes of each half to estimate one clock shift. Neither detector
parameters nor extracted events are changed. The primary table always uses the original UTC.
"""
from __future__ import annotations
import statistics

from common import CACHE,OUT,load,save,summarize
from feeds import BASE,games,source
from matchers import pair,rate,describe

HORIZON=300.
BUFFER=3.
MIN_ANCHORS=8


def evaluate(pred,refs,start,scene):
    def part(rows,training):
        return [q for q in rows if q["scene"]==scene and
                (q["from"]<start+HORIZON-BUFFER if training else q["from"]>=start+HORIZON+BUFFER)]
    a,b=part(pred,True),part(refs,True)
    basis=pair(a,b,tol=3)
    offset=statistics.median([a[i]["from"]-b[j]["from"] for i,j in basis])if len(basis)>=MIN_ANCHORS else None
    p,r=part(pred,False),part(refs,False)
    adjusted=[{**e,"from":e["from"]+(offset or 0)}for e in r]
    # Same test records in both conditions, even when the adjusted stamp crosses a boundary.
    nearby=pair(p,r,tol=3)
    return dict(half=scene,anchors=len(basis),shift=None if offset is None else round(offset,5),
                raw=rate(p,r,pair(p,r)),calibrated=rate(p,r,pair(p,adjusted)),
                remaining=describe([p[i]["from"]-adjusted[j]["from"]for i,j in nearby]))


def run():
    aggregate=[]
    for key in games():
        if source(key)!="dfl":
            continue
        meta=load(BASE/(key+".json"))
        data=load(CACHE/"evidence"/"dfl-10-all"/(key+".json"))
        rows=[evaluate(data["predictions"],data["labels"],clock["utc"]-meta["clocks"][0]["utc"],clock["period"])
              for clock in meta["clocks"]]
        aggregate.extend(rows)
        save(OUT/"clock"/(key+".json"),dict(key=key,halves=rows))
        print(key,[(q["anchors"],q["shift"],q["raw"]["tp"],q["calibrated"]["tp"])for q in rows])
    print("held out",summarize([q["raw"]for q in aggregate]),summarize([q["calibrated"]for q in aggregate]))


if __name__=="__main__":
    run()

