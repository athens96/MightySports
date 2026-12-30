"""Compare basketball predictions with the PLOS ONE sequence supplement.
Pass times here describe a change of handler during a labelled pass interval.
They are not official release and receipt timestamps.
"""
from __future__ import annotations
import argparse
import collections
import csv
import io
import itertools
import math
from zipfile import ZipFile

from common import OUT,load,save,ratio,rates,summarize
from nba import OUTBOX
from nba_source import RAW,LABELS,windows
from matchers import grouped,pair,rate


def categories():
    out={}
    for source,tag in [("cutFeed","cut"),("spotFeed","spot")]:
        with (RAW/(source+".txt")).open(newline="",encoding="utf-8-sig")as f:
            for q in csv.DictReader(f):
                name=q["sequences"].removesuffix(".csv")
                if name in out:
                    raise ValueError("duplicate study partition")
                out[name]={"selection":tag,"qualitative":q["selected"]=="True"}
    assert len(out)==462
    return out


def number(s):
    if not s:
        return None
    x=float(s)
    if not x.is_integer():
        raise ValueError("integer annotation expected")
    return int(x)


def labels(z,w):
    with z.open(w["name"]+".csv")as stream:
        it=csv.reader(io.TextIOWrapper(stream,encoding="utf-8-sig",newline=""))
        header=next(it)
        people=[number(p)for p in header[1:6]]
        rows=[]
        for q in it:
            stamp=number(q[0])
            if stamp is None or not w["a"]<=stamp<=w["b"] or (rows and stamp<=rows[-1]["stamp"]):
                raise ValueError("study clock order")
            rows.append(dict(stamp=stamp,kind=q[-2],tag=number(q[-1]),acts=q[1:6]))
    if rows[0]["stamp"]!=w["a"] or rows[-1]["stamp"]!=w["b"] or people!=w["offense"]:
        raise ValueError("study timestamp or lineup mismatch")
    transfers=[]
    previous=None
    for r in rows:
        if r["tag"]not in people:
            continue
        if previous and previous["tag"]!=r["tag"] and r["stamp"]-previous["stamp"]<=500:
            if "PASS"in previous["kind"] or "PASS"in r["kind"]:
                transfers.append(dict(track=str(previous["tag"]),other=str(r["tag"]),
                                      t=((r["stamp"]+previous["stamp"])/2-w["a"])/1000))
        previous=r
    drives=[]
    for i,tag in enumerate(people):
        for label,seq in itertools.groupby(rows,key=lambda q:q["acts"][i]=="DRIVE"):
            if not label:
                continue
            points=list(seq)
            drives.append(dict(track=str(tag),start=(points[0]["stamp"]-w["a"])/1000,
                               end=(points[-1]["stamp"]-w["a"])/1000))
    return rows,transfers,drives


def score(w,z,result,metadata):
    rows,refs,reference_drives=labels(z,w)
    absent=not result or "failed" in result
    d=result if not absent else {}
    samples=set(d.get("stamps",[]))
    covered=samples&{r["stamp"]for r in rows}
    predictions=d.get("actions",[])
    offset=d.get("offset",0)
    # Two genuine tracking samples in the source have no corresponding study row.
    # They remain in replay. Owner scoring uses the intersection only.
    if d.get("maxRound",0)>4 or len(samples)!=len(d.get("stamps",[])):
        raise ValueError(("unmatched annotation clock",w["name"],len(covered),len(samples)))
    calls=[dict(track=p["id"],other=p["to"],t=offset+(p["t"]+p["received"])/2)for p in predictions if p["kind"]=="pass"]
    drives=[dict(p,known=p["known"]+offset) for p in predictions if p["kind"]=="drive"]
    controls=dict(zip(d.get("stamps",[]),d.get("control",[]),strict=True))
    comparison=[(controls.get(p["stamp"]),str(p["tag"]))for p in rows
                if p["tag"]in w["offense"] and p["kind"]in ("DRIBBLE","HOLD")and p["stamp"]in covered]
    owner=rates(sum(a==b for a,b in comparison),sum(a is not None for a,b in comparison),len(comparison))
    def cost(p,r):
        if p["id"]!=r["track"] or not r["start"]-.600001<=p["known"]<=r["end"]+.600001:
            return math.inf
        return abs(p["known"]-(r["start"]+r["end"])/2)
    drive_links=grouped(drives,reference_drives,(),cost)
    by_tolerance={str(t):rate(calls,refs,pair(calls,refs,tol=t,times=("t",),fields=("track","other")))for t in (.3,.6,1.)}
    return dict(key=w["key"],window=w["name"],**metadata,absent=absent,stamps=len(samples),
                labels=len(rows),common=len(covered),complete=d.get("complete",0),conflicts=d.get("conflicts",0),
                repeated=d.get("duplicates",0),rounded=d.get("rounded",0),maxRound=d.get("maxRound",0),owner=owner,byTolerance=by_tolerance,transfer=by_tolerance["0.6"],
                drive=rate(drives,reference_drives,drive_links),
                kickout=bool(any(p["kind"]=="kickout"and p["side"]=="A" for p in predictions)),
                counts=dict(collections.Counter(p["kind"] for p in predictions)))


def run(hz,require_complete):
    clips=windows()
    groups=categories()
    full=[]
    with ZipFile(LABELS)as z:
        for key,rows in sorted(clips.items()):
            p=OUTBOX/str(hz)/(key+".json")
            result={q["name"]:q for q in load(p)["records"]} if p.is_file() else {}
            if require_complete and (len(rows)!=len(result) or any(q["name"] not in result for q in rows)):
                raise ValueError("no local result for "+key)
            if not result and not require_complete:
                continue
            tests=[score(q,z,result.get(q["name"]),groups[q["name"]])for q in rows]
            if hz==25 and any(not q['absent'] and q['common']!=q['labels'] for q in tests):
                raise ValueError("not all reference stamps were represented")
            summary={k:summarize([q[k]for q in tests])for k in ("transfer","drive","owner")}
            summary.update(key=key,hz=hz,tests=tests)
            if require_complete:
                save(OUT/f"nba-{hz}"/(key+".json"),summary)
            full.extend(tests)
    print("basketball",hz,len(full),"missing",sum(q["absent"]for q in full),
          "real stamps",sum(q["stamps"]for q in full),"shared",sum(q["common"]for q in full),"/",sum(q["labels"]for q in full))
    for k in ("transfer","drive","owner"):
        print(k,summarize([q[k]for q in full]))


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--partial",action="store_true",help="preview available files, never include previews in the report")
    args=ap.parse_args()
    for fps in (25,10):
        run(fps,not args.partial)

