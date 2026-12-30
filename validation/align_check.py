"""Causal shadow comparison of past-only coordinate re-expression.

No product changes or new predictions of player identity, pose, possession or
ball location. Reference annotations are loaded only after both event logs.
"""
from __future__ import annotations

import argparse
from collections import deque
from copy import deepcopy
import tarfile
from pathlib import Path

import numpy as np

from common import CACHE, HERE, OUT, SOCCER, file_hash, guard, load, save
from football.game import PlayLog
from football.pitch import project
from mot import FILE, members
import remap
import score_broadcast as review
import score_controls as controls

TAG="align-positions"
CELLS=remap.CELLS


def revision():
    return guard(TAG,[Path(__file__),HERE/"ALIGNMENT.md",HERE/"remap.py",*(SOCCER/"src/football").glob("*.py")])


def transform(log,matrix):
    """Copy and update only the geometric state that can affect later calls.

    Flight positions originally alias balls in the frame deque. Construct
    separate copies to avoid double-applying the update to one list.
    """
    def xy(point):
        if not point:
            return []
        p=project(matrix,point)[0]
        if not np.isfinite(p).all():
            raise ValueError("non-finite candidate")
        return p.tolist()
    def ball(value):
        return value[:4]+xy(value[4:6]) if len(value)>=6 else value[:]
    def athlete(row):
        return row[:7]+xy(row[7:9]) if len(row)>=9 else row[:]
    def frame(row):
        return dict(row,p=[athlete(p) for p in row["p"]],b=ball(row["b"]))
    def control(touch):
        if touch is None:
            return None
        return dict(touch,foot=xy(touch["foot"]),arrival=xy(touch["arrival"]))
    log.recent=deque((frame(f) for f in log.recent),maxlen=log.recent.maxlen)
    log.flight=deque(((t,ball(b)) for t,b in log.flight),maxlen=log.flight.maxlen)
    log.touch=control(log.touch)
    log.last=control(log.last)


def replay(frames,poses):
    original=PlayLog()
    unit=PlayLog()
    check=PlayLog()
    count=0
    previous=None
    for (i,f),m in zip(frames,poses,strict=True):
        if (i,f["t"],f["map"],f["scene"])!=(m["i"],m["t"],m["mapped"],m["scene"]):
            raise ValueError("unpaired camera clock")
        if (previous is not None and previous["scene"]==f["scene"] and
                previous["map"] and f["map"] and m["updated"] and m["moving"] is not None):
            transform(unit,np.eye(3))
            transform(check,np.array(m["matrix"])@np.linalg.inv(m["moving"]))
            count+=1
        for log in (original,unit,check):
            log.step(deepcopy(f))
        previous=f
    if unit.events!=original.events:
        raise ValueError("identity check changed the emissions")
    return dict(events=check.events,primary=original.events,count=count)


def predict(limit):
    stamp,ref=revision(),remap.revision()
    for cell in CELLS:
        for seq in members()["soccer"][:limit]:
            camera=load(CACHE/remap.TAG/cell/(seq+".json"))
            source=remap.base(cell,seq)
            if (camera["cell"],camera["seq"],camera["revision"],camera["input"])!=(cell,seq,ref,file_hash(source)):
                raise ValueError("incorrect camera record")
            doc=load(source)
            result=replay(doc["frames"],camera["cameras"])
            if result["primary"]!=camera["events"]:
                raise ValueError("baseline replay mismatch")
            save(CACHE/TAG/cell/(seq+".json"),dict(cell=cell,seq=seq,revision=stamp,**result))
        print("predicted",cell,limit,flush=True)



def comparison(seq,cell,base,shadow,refs,changes):
    def where(r):
        return {j for j,q in enumerate(r["reviewed"]) if q["match"] is not None}
    left,right=where(base),where(shadow)
    before=set((e["first"],e["last"],e["passer"],e["receiver"])for e in base["inferred"])
    after=set((e["first"],e["last"],e["passer"],e["receiver"])for e in shadow["inferred"])
    if len(before)!=len(base["inferred"]) or len(after)!=len(shadow["inferred"]):
        raise ValueError("duplicate call in comparison")
    def event(j,table):
        k=table["reviewed"][j]["match"]
        return table["inferred"][k] if k is not None else None
    rows=[]
    for j in sorted(left^right):
        r=refs[j]
        rows.append(dict(cell=cell,seq=seq,clip=r["clip"],start=r["start"],end=r["end"],grade=r["quality"],
                         passer=r["passer"],receiver=r["receiver"],gain=j in right,output=event(j,shadow if j in right else base)))
    def report(d):
        return dict(**{k:d["counts"][k] for k in ("linked","highHits","predicted","unlinked","tight","loose","physical")},
                    turnovers=d["types"].get("turnover",0),shots=d["types"].get("shot",0))
    return dict(seq=seq,cell=cell,applied=changes,labels=len(refs),shared=len(left&right),
                gain=len(right-left),loss=len(left-right),neither=len(refs)-len(left|right),
                original=report(base),alternative=report(shadow),differences=rows,
                added=len(after-before),removed=len(before-after))


def score(limit):
    seal,refs,_=review.verify()
    if file_hash(FILE)!=seal["archiveSha256"]:
        raise ValueError("source mismatch")
    stamp=revision()
    with tarfile.open(FILE,"r:") as z:
        for i,seq in enumerate(members()["soccer"][:limit]):
            gt=review.annotations(z,seq,seal["lengths"][seq])
            for cell in CELLS:
                src=load(remap.base(cell,seq))
                run=load(CACHE/TAG/cell/(seq+".json"))
                if (run["revision"],run["seq"],run["cell"])!=(stamp,seq,cell):
                    raise ValueError("inconsistent replay")
                obs=[review.seen_at(idx,f,gt[idx]) for idx,f in src["frames"]]
                baseline=review.compare(run["primary"],refs[i],obs)
                prior=load(OUT/controls.TAG/cell/(seq+".json"))
                if any(prior[k]!=v for k,v in baseline.items()):
                    raise ValueError("primary does not reproduce")
                alternative=review.compare(run["events"],refs[i],obs)
                q=comparison(seq,cell,baseline,alternative,refs[i],run["count"])
                save(OUT/TAG/cell/(seq+".json"),q)


def totals(group):
    fields=("applied","labels","shared","gain","loss","neither","added","removed")
    q={k:sum(d[k]for d in group) for k in fields}
    for arm in ("original","alternative"):
        q[arm]={k:sum(d[arm][k]for d in group) for k in group[0][arm]}
    a,b=q["original"],q["alternative"]
    if (q["labels"]!=sum(q[k] for k in ("shared","gain","loss","neither")) or
            a["linked"]!=q["shared"]+q["loss"] or b["linked"]!=q["shared"]+q["gain"] or
            a["predicted"]+q["added"]-q["removed"]!=b["predicted"]):
        raise ValueError("inconsistent comparison")
    q.update(up=sum(d["gain"]>d["loss"] for d in group), down=sum(d["gain"]<d["loss"] for d in group),clips=len(group))
    return q


def collect(limit=15):
    result={}
    keys=members()["soccer"]
    prompted={keys[i].rsplit("_c",1)[0] for i in (0,2)}
    for mode in CELLS:
        items=[load(OUT/TAG/mode/(k+".json")) for k in keys[:limit]]
        if any((k,d["cell"])!=(d["seq"],mode) for k,d in zip(keys,items)):
            raise ValueError("mixed experiment")
        other=[d for d in items if d["seq"].rsplit("_c",1)[0] not in prompted]
        sample=totals(items)
        result[mode]=dict(**sample,other=totals(other) if other else None,
                          changes=[r for d in items for r in d["differences"]])
    return result


def csv_rows():
    for cell in CELLS:
        for i,seq in enumerate(members()["soccer"]):
            q=load(OUT/TAG/cell/(seq+".json"))
            yield dict(clip=i,**{k:v for k,v in q.items()if k not in ("original","alternative","differences")},
                       **{key+"_"+k:v for key in ("original","alternative") for k,v in q[key].items()})


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int,choices=range(1,16),default=15)
    limit=cli.parse_args().limit
    predict(limit)
    score(limit)
    for mode,q in collect(limit).items():
        print(mode,q["gain"],q["loss"],q["original"],q["alternative"])

