"""Diagnostic comparisons only. Do not change, train or write to the installed engine.

2x2 cross-over of the existing contact radii at 5/10 Hz; regroup every native app
5 Hz event with the real board. The counterfactual arm does not count as app output.
"""
from __future__ import annotations

import argparse
import collections
from itertools import groupby
import time
from common import CACHE,OUT,load,save
from feeds import BASE,games,source
from playback import (CoordinateLog,contact_radius,identified,observations,path,record,tactics,versions)
from reference import read
from score_coordinates import score,variant

TAG="sensitivity"


def replay(meta,hz,vis,revision):
    native=load(path(meta["key"],hz,vis))
    if native["version"]["impl"]!=revision:
        raise ValueError("version mismatch")
    other=15-hz
    radius=contact_radius(other)
    normal,change=CoordinateLog(hz),CoordinateLog(hz)
    change.radius=radius
    ledger=collections.defaultdict(list)
    controlled=0
    for scene,group in groupby(observations(meta,hz,vis),lambda row:row["scene"]):
        rows=[]
        for sample in group:
            normal.step(sample)
            if hz==5:
                rows.append(sample)
            ball=sample["b"][4:]or None
            owner=identified(sample["p"],ball,radius,.25)
            controlled+=owner is not None
            change.step(dict(sample,owner=owner))
        if hz==5:
            events=[e for e in native["events"]if e["scene"]==scene]
            for k,v in tactics(record(meta,hz,rows,events)).items():
                ledger[k].extend(v)
            rows.clear()
    if native["events"]!=[dict(e,id=f"v{i}")for i,e in enumerate(normal.events)]:
        raise ValueError("native replay did not reproduce all events")
    if hz==5:
        native["board"]=dict(ledger)
    alt=dict(native,board={},events=[dict(e,id=f"v{i}")for i,e in enumerate(change.events)],
             counts=dict(native["counts"],owner=controlled))
    return native,alt


def main(items):
    revision=versions()
    for key in items:
        start=time.monotonic()
        meta=load(BASE/(key+".json"))
        for vis in ([True,False]if source(key)=="skill"else [False]):
            for hz in (5,10):
                group=variant(meta,hz,vis)
                target=OUT/TAG/group/(key+".json")
                if target.exists():
                    continue
                normal,alt=replay(meta,hz,vis,revision)
                raw=read(meta)
                app,_=score(meta,normal,raw)
                diag,_=score(meta,alt,raw)
                first=load(OUT/"passes"/group/(key+".json"))
                assert first["primary"]==app["primary"]
                if hz==5:
                    save(CACHE/"board5"/group/(key+".json"),normal["board"])
                    save(OUT/"board5"/group/(key+".json"),app)
                result=dict(key=key,hz=hz,visible=vis,native=dict(radius=contact_radius(hz),
                     owner=normal["counts"]["owner"],**app["primary"]),
                     diagnostic=dict(radius=contact_radius(15-hz),owner=alt["counts"]["owner"],**diag["primary"]))
                save(target,result)
                print(group,key,app["primary"]["tp"],diag["primary"]["tp"],round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("keys",nargs="*")
    args=p.parse_args()
    main(args.keys or games())

