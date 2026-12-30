"""Locate real court events and, when eligible, attach separately charted shot labels."""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import groupby
import math
import re
from time import monotonic

import numpy as np

from common import CACHE, HERE, OUT, file_hash, load, save, guard
import slam_index as ix
import slam_points as rows
import slam_score as scores

TAG="hawk-evidence"
BASE=CACHE/TAG
SOURCES=805
MAIN=792
LENGTH=23.77
HALF=8.23/2
SERVICE=6.40
TOL=.15
WING={"T":6,"Body":5,"Wide":4,"":0}
WIN={"Down the Line":2,"Cross Court":1}
BASIC=("hit","net","peak","bounce","last")
BALL=("x","y","z")
# First columns encode ordinal, stroke or final serve number and observed geometry.
SERVE="point attempt x y bx by side provider human"
RALLY="point shot x y bx by nx ny direction depth"
END="point shot x y bx by placement"
TABLES=dict(service=SERVE,rally=RALLY,winner=END)
# Exact official characters only. Retain unknown strokes in place for alignment.
HIT=re.compile(r"([fbrsvzopuylmhijktq])([+\-=;!^]*)([0123]?)([789]?)([;!^]*)")
BEGIN=re.compile(r"^c*([0456])[+;!^]*")
ENDMARK=re.compile(r"(?:[nwdxeg]?[#@]?|\*)$")
TERMINAL=re.compile(r"[nwdxeg][#@]?$")


def version():
    return guard(TAG,[HERE/p for p in ("COURT_TRACE.md","hawk_trace.py","slam_index.py","slam_points.py","slam_rules.py")])


def path(k):
    return OUT/TAG/(k+".json")


def target(k):
    return BASE/(k+".npz")


def signature(k,meta,guide,rev):
    return dict(code=rev,raw=guide["signature"],positions=file_hash(ix.trace_path(k)),sheet=file_hash(ix.sheet_path(k)),
                results=file_hash(scores.path(meta))if meta else None)


def notation(row):
    """Read one final attempt, never a prefix salvaged from a broken sequence."""
    text=(row["2nd"]or row["1st"]).strip()
    m=BEGIN.match(text)
    if not m:
        return None
    symbols=[(int(m[1]),0)]
    start=m.end()
    while start<len(text):
        entry=HIT.match(text,start)
        if not entry:
            break
        if entry[4] and len(symbols)!=1:
            return None
        symbols.append((int(entry[3]or 0),int(entry[4]or 0)))
        start=entry.end()
    if not ENDMARK.fullmatch(text[start:]):
        return None
    if len(symbols)==1 and TERMINAL.fullmatch(text[start:]):
        return None
    return symbols


def xyz(r):
    v=tuple(float(r[k])for k in BALL)
    if not all(math.isfinite(q)for q in v):
        raise ValueError("nonfinite ball")
    return v


def loaded(positions):
    blocks=[]
    for number,group in groupby(positions,lambda r:r["strike_index"]):
        if number!=str(len(blocks)+1):
            return []
        line=defaultdict(list)
        for item in group:
            line[item["position"]].append(xyz(item))
        if len(line["hit"])!=1:
            return []
        blocks.append((line["hit"][0],(line["bounce"]or[None])[0]))
    return blocks


def corresponds(hit,summary,serve=False):
    cols=[c+"_ball_serve_impact"if serve else "last_ball_impact_"+c for c in BALL]
    if any(not summary[c]for c in cols):
        return False
    return all(abs(q-float(summary[k]))<1.e-5 for q,k in zip(hit,cols,strict=True))


def contact(v):
    return bool(v and .15<=abs(v[0])<=21 and abs(v[1])<=10)


def bounce(a,b,serve=False):
    return bool(contact(a)and b and a[0]*b[0]<0 and abs(b[1])<=HALF+TOL
        and abs(b[0])<=(SERVICE if serve else LENGTH/2)+TOL)


def inspect(k):
    raw=list(ix.rows(ix.sheet_path(k)))
    book={r["point_ID"]:r for r in raw if rows.KEY.fullmatch(r["point_ID"])}
    if len(book)!=sum(bool(rows.KEY.fullmatch(r["point_ID"]))for r in raw):
        raise ValueError("repeated key")
    counts=Counter(files=1,rows=len(raw),usable=len(book),attempts=sum(q["is_track_avail"]=="True"for q in raw),
                   missingColumns=int(not raw or "player1"not in raw[0]))
    ticks=dict.fromkeys(BASIC,0)
    trace={}
    stream=ix.rows(ix.trace_path(k))
    for code,q in groupby(stream,lambda r:r["point_ID"]):
        if code in trace or code not in book:
            raise ValueError("unpaired trajectory")
        trajectory=list(q)
        for r in trajectory:
            if code!="_".join(r[t+"_num"]for t in ("set","game","point","serve")):
                raise ValueError("inconsistent strike identity")
            ticks[r["position"]]+=1
        trace[code]=trajectory
    if set(trace)!={j for j,q in book.items()if q["is_track_avail"]=="True"}:
        raise ValueError("inconsistent coverage flag")
    counts.update(ticks)
    counts["positions"]=sum(ticks.values())
    counts["empty"]=int(not trace)
    counts["tracks"]=len(trace)
    return raw,trace,counts


def align(metadata,guide,model):
    q=scores.checked(metadata,guide,model)
    allowed=q["links"].get("chart_hawk",{}).get("clean")
    if not allowed:
        return None
    d=ix.linked(metadata,guide)
    info,paired=rows.replay(d,"chart",rows.chart_points(d["book"]))
    if info!=q["scores"]["chart"]or not info["verified"]:
        raise ValueError("chart changed")
    return paired,d["order"]["chart"]^d["order"]["hawk"],q["links"]["chart_hawk"]


def columns(xs,name):
    return np.array(xs,dtype="<f8").reshape(-1,len(TABLES[name].split()))


def build(k,h,meta,guide,rev,model):
    sig=signature(k,meta,guide,rev)
    raw,tr,c=inspect(k)
    sample=align(meta,guide,model)if meta else None
    c["primary"]=int(bool(meta))
    c["paired"]=int(bool(sample))
    output={name:[]for name in TABLES}
    if meta:
        points,flow=rows.court_rows(h,raw)
        c["points"]=len(points)
        if sample and len(points)!=len(sample[0]):
            raise ValueError("different number of points")
        for j,p in enumerate(points):
            r=p.row
            code=r["point_ID"]
            known=False
            chart=None
            if sample:
                ref,flip,stats=sample
                peer=ref[tuple(map(int,code.split("_")[:3]))]
                if (peer.server^flip,peer.winner^flip)!=(p.server,p.winner):
                    raise ValueError("chart crossed a game boundary")
                c["linked"]+=1
                known=p.attempt==peer.attempt
                c["agreed"]+=int(known)
                if known:
                    chart=notation(peer.row)
            if p.double:
                c["double"]+=1
                continue
            c["legal"]+=1
            c["humanLegal"]+=int(known)
            c["parsed"]+=int(bool(chart))
            c["labelled"]+=int(bool(chart and chart[0][0]))
            declared=(r["point_end_type"]=="Winner"and r["winner_placement"]in WIN)
            c["winnerLabel"]+=int(declared)
            if code not in tr:
                continue
            c["tracked"]+=1
            c["humanTracked"]+=int(known)
            blocks=loaded(tr[code])
            if not blocks or not corresponds(blocks[0][0],r,True):
                c["malformed"]+=1
                continue
            c["ordered"]+=1
            first,b=blocks[0]
            c["allHits"]+=len(blocks)
            if abs(first[0])<8 or not contact(first):
                c["badStart"]+=1
                continue
            if bounce(first,b,True):
                side=1 if r["court_side"]=="DeuceCourt"else -1
                if r["court_side"]not in ("DeuceCourt","AdCourt"):
                    raise ValueError("unknown court side")
                direction=WING[r["serve_dir"]]
                human=chart[0][0]if chart else 0
                output["service"].append((j,p.attempt,*first[:2],*b[:2],side,direction,human))
                c["service"]+=1
                c["tag"]+=int(direction!=0)
                c["chartServe"]+=int(human!=0 and direction!=0)
                c["courtSide"]+=int(first[0]*first[1]*side>0)
                c["courtWing"]+=int(first[0]*b[1]*side<0)
            if not all(contact(v)and (v[0]*first[0]>0)==(i%2==0)for i,(v,_)in enumerate(blocks)):
                c["sides"]+=1
                continue
            c["orderedSides"]+=1
            compatible=bool(chart and len(chart)==len(blocks))
            c["chartComplete"]+=int(compatible)
            if declared and len(blocks)>=2:
                old,landing=blocks[-1]
                if (bounce(old,landing)and corresponds(old,r)
                        and (p.winner==p.server)==(len(blocks)%2==1)):
                    output["winner"].append((j,len(blocks),*old[:2],*landing[:2],WIN[r["winner_placement"]]))
                    c["winner"]+=1
            for i in range(1,len(blocks)-1):
                c["inside"]+=1
                hit,b=blocks[i]
                following=blocks[i+1][0]
                if not bounce(hit,b)or abs(b[0]-hit[0])<1:
                    continue
                c["rally"]+=1
                tag,depth=chart[i]if compatible else (0,0)
                c["targets"]+=int(bool(tag))
                c["returns"]+=int(bool(depth))
                output["rally"].append((j,i+1,*hit[:2],*b[:2],*following[:2],tag,depth))
        if sample:
            q=sample[2]
            if [c["linked"],c["agreed"],c["humanLegal"]]!=[q["keys"],q["attempt"],q["legal"]]:
                raise ValueError("changed human pool")
    if any(c[name]!=len(output[name])for name in output):
        raise ValueError("missing trajectory")
    dest=target(k)
    dest.parent.mkdir(parents=True,exist_ok=True)
    pending=dest.with_suffix(".partial.npz")
    np.savez_compressed(pending,**{field:columns(group,field)for field,group in output.items()})
    pending.replace(dest)
    save(path(k),dict(id=k,tour=meta,signature=sig,archive=file_hash(dest),counts=dict(c),
         year=h["year"],league=h["league"],event=ix.tournament(h["tournament"])))


def records():
    guide=ix.index()
    rev,model=version(),scores.version()
    ids={s["hawk"]:k for k in guide["files"]if "hawk"in (s:=ix.linked(k,guide))}
    if len(ids)!=MAIN:
        raise ValueError("premature tally")
    return guide,rev,model,ids


def checked(k,metadata,guide,rev):
    d=load(path(k))
    if (d["id"]!=k or d["tour"]!=metadata or d["signature"]!=signature(k,metadata,guide,rev)
            or d["archive"]!=file_hash(target(k))):
        raise ValueError("changed stroke table "+k)
    return d


def main():
    guide,rev,model,ids=records()
    totals=Counter()
    start=monotonic()
    for i,(k,h)in enumerate(sorted(ix.runs().items()),1):
        if not path(k).exists():
            build(k,h,ids.get(k),guide,rev,model)
        d=checked(k,ids.get(k),guide,rev)
        totals.update(d["counts"])
        if i%100==0:
            print(i,round(monotonic()-start,2),flush=True)
    if totals["files"]!=SOURCES or totals["primary"]!=MAIN or totals["paired"]!=136 or totals["linked"]!=25400:
        raise ValueError("wrong match counts")
    print(dict(totals))


if __name__=="__main__":
    main()

