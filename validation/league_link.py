"""Identify candidate games from binary pitch order. Do not use the labels being checked.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter, defaultdict
import hashlib
from fractions import Fraction
from urllib.parse import urlsplit, parse_qs

import numpy as np

from common import HERE, RAW, OUT, guard, load, save, file_hash
import retro_source as book
from retro_source import require

LABELS=("segmented","continuous","negative")
METHODS=("source","day","shift")
ARMS={"in play":"XY","foul":"FLR","hit by pitch":"H","hit":"XYFLR","swing":"XYFLRSQTMO"}
SPLITS=("training","testing")
DAY=86400
REPORT=OUT/"league-link"/"summary.json"
B={"B","I","P","H"}


def read_source():
    files=load(OUT/"mlbyt-inputs.json")
    recordings={}
    for group in LABELS:
        path=f"mlbyt/data/mlb-youtube-{group}.json"
        raw=(RAW/path).read_bytes()
        require(len(raw)==files[path]["size"] and
                hashlib.sha1(f"blob {len(raw)}\0".encode()+raw).hexdigest()==files[path]["digest"],
                "labels changed")
        by=defaultdict(list)
        for key,r in load(RAW/path).items():
            if group=="negative":
                vid=r["ytid"]
                begin,end=r["interval"]
                require(end>begin)
            else:
                vid=parse_qs(urlsplit(r["url"]).query)["v"][0]
                begin,end=r["start"],r["end"]
                require(r["subset"] in SPLITS and begin<end)
                if group=="segmented":
                    require((("ball" in r["labels"])+("strike" in r["labels"])==1) and
                            abs(end-begin-7)<1e-6 and len(set(r["labels"]))==len(r["labels"]),"binary")
            by[vid].append(dict(r,key=key,a=begin,b=end))
        recordings[group]=by
    short,long,negative=map(recordings.get,LABELS)
    require(len(short)==20 and set(short)==set(long) and set(negative)<=set(short))
    require([sum(map(len,recordings[k].values())) for k in LABELS]==[5846,2128,2983])
    return short,long,negative


def stamp(t):
    return t+DAY if t<0 else t


def ordered(entries, method):
    shift=method=="shift"
    start=(lambda r:r["a"]) if method=="source" else (lambda r:stamp(r["a"]))
    ranked=sorted(entries,key=lambda r:(start(r),r["key"]))
    half=len(entries)//2 if shift else 0
    return ranked[half:]+ranked[:half]


def pitch_code(r):
    return "B" if "ball" in r["labels"] else "S"


def binary(seq):
    require(set(seq)<=set(book.ACTUAL)-{"U"},"unidentified pitch")
    return "".join("B" if c in B else "S" for c in seq)


def distances(query, haystacks):
    """Unit-cost Levenshtein, one query against every game; exact integer bit vectors."""
    if not query:
        return [len(clip) for clip in haystacks]
    bits={}
    for i,c in enumerate(query):
        bits[c]=bits.get(c,0)|(1<<i)
    top=1<<(len(query)-1)
    out=[]
    for target in haystacks:
        pos,neg=-1,0
        score=len(query)
        for c in target:
            same=bits.get(c,0)
            diagonal=same|neg
            horizontal=(((same&pos)+pos)^pos)|same
            upper=neg|~(horizontal|pos)
            lower=pos&horizontal
            score+=int(bool(upper&top))-int(bool(lower&top))
            upper=1|(upper<<1)
            pos=(lower<<1)|~(diagonal|upper)
            neg=upper&diagonal
        out.append(score)
    return out


def grid(a,b):
    """Ordinary edit distance for all prefix pairs, independent from the fast full score."""
    d=np.empty((len(a)+1,len(b)+1),dtype=np.int32)
    d[0]=np.arange(len(b)+1)
    d[:,0]=np.arange(len(a)+1)
    for i,ac in enumerate(a,1):
        prev=d[i-1].tolist()
        row=[i]
        for j,bc in enumerate(b):
            row.append(min(prev[j+1]+1, row[-1]+1, prev[j]+int(ac!=bc)))
        d[i]=row
    return d


def mandatory(a,b):
    start=grid(a,b)
    finish=grid(a[::-1],b[::-1])[::-1,::-1]
    total=int(start[-1,-1])
    require(total==finish[0,0] and total==distances(a,[b])[0])
    delete=(start[:-1,:]+1+finish[1:,:]==total).any(axis=1)
    insert=(start[:,:-1]+1+finish[:,1:]==total).any(axis=0)
    cost=np.not_equal.outer(np.array(list(a),dtype="U1"),np.array(list(b),dtype="U1"))
    possible=start[:-1,:-1]+cost+finish[1:,1:]==total
    forced=(possible.sum(axis=1)==1)&~delete
    pairs=[]
    for i in np.flatnonzero(forced):
        j=int(np.flatnonzero(possible[i])[0])
        require(not insert[j] and possible[:,j].sum()==1,"reverse path")
        pairs.append((int(i),j))
    miss=int((possible.sum(axis=1)==0).sum())
    extras=int((possible.sum(axis=0)==0).sum())
    return total,pairs,miss,extras


def search(video, entries, games, indexes, compare):
    candidates=[]
    for method in METHODS:
        clips=ordered(entries,method)
        query="".join(map(pitch_code,clips))
        if query not in compare:
            values=distances(query,indexes)
            ranked=[]
            for (gid,record),dist in zip(games.items(),values,strict=True):
                size=max(len(record["seq"]),len(query))
                ranked.append((Fraction(dist,size),gid,dist))
            ranked.sort()
            compare[query]=ranked[:2]+[next(q for q in ranked if games[q[1]]["stage"]=="regular")]
        (cost,best,edit),(other,second,_),(reg,regular,_)=compare[query]
        fixture=games[best]
        initial=cost<=Fraction(8,100) and other-cost>=Fraction(8,100) and fixture["stage"] in book.POST
        candidates.append(dict(video=video,method=method,clips=len(entries),game=best,
                               phase=fixture["stage"], official=len(fixture["seq"]), edits=edit,
                               distance=float(cost),runnerUp=second,second=float(other),gap=float(other-cost),
                               nearestRegular=regular, regular=float(reg),eligible=initial))
    return candidates


def check_activity(game, records, pairs, status):
    matches=[(i,j) for i,j in pairs if game[j]==pitch_code(records[i])]
    stats=[]
    for kind,codes in ARMS.items():
        for split in ("all", *SPLITS):
            valid=[(i,j) for i,j in matches if split in ("all",records[i]["subset"])]
            claims={i for i,r in enumerate(records) if kind in r["labels"] and split in ("all",r["subset"])}
            truth={j for j,x in enumerate(status) if x in codes}
            found=sum(i in claims and j in truth for i,j in valid)
            stats.append(dict(kind=kind,subset=split,pairs=len(valid),cues=len(claims),
                              full=len(truth) if split=="all" else None,
                              found=found,same=sum((i in claims)==(j in truth) for i,j in valid),
                              positive=sum(i in claims for i,_ in valid),
                              labeled=sum(j in truth for _,j in valid)))
    return stats


def link(row,recordings,game):
    clips=ordered(recordings,row["method"])
    test="".join(map(pitch_code,clips))
    seq=game["seq"]
    code=binary(seq)
    cost,pairs,dropped,extra=mandatory(test,code)
    require(cost==row["edits"])
    same=sum(test[i]==code[j] for i,j in pairs)
    diff=len(pairs)-same
    ambiguous=len(test)-len(pairs)-dropped
    other=len(code)-len(pairs)-extra
    require(ambiguous>=0 and other>=0)
    return (dict(video=row["video"],method=row["method"],game=row["game"],clips=len(test),
                official=len(code),edits=cost,same=same,diff=diff,missing=dropped,extra=extra,
                ambiguous=ambiguous,more=other),
            [dict(video=row["video"],method=row["method"],game=row["game"],**s)
             for s in check_activity(code,clips,pairs,seq)])


def game_ledger():
    response={}
    for f,plays,counts in book.slate(2017):
        stream="".join(c for r in plays for c,*_ in r["_pitches"])
        require(len(stream)==counts["pitches"])
        response[f["gid"]]=dict(stage=f["gametype"],seq=stream)
    require(len(response)==2469 and sum(r["stage"] in book.POST for r in response.values())==38)
    return response


def collect():
    games=game_ledger()
    indexes=[binary(q["seq"]) for q in games.values()]
    short,_,_=read_source()
    scores=[]
    links=[]
    activities=[]
    for v,vid in enumerate(sorted(short),1):
        result=search(v,short[vid],games,indexes,{})
        print("video",v,[(r["game"],r["edits"],round(r["gap"],3)) for r in result],flush=True)
        scores.extend(result)
    usage=Counter((r["method"],r["game"]) for r in scores if r["eligible"])
    for r in scores:
        r["accepted"]=r["eligible"] and usage[r["method"],r["game"]]==1
        if not r["accepted"]:
            continue
        vid=sorted(short)[r["video"]-1]
        audit,checks=link(r, short[vid], games[r["game"]])
        links.append(audit)
        activities.extend(checks)
    return dict(search=scores,links=links,activities=activities)


def signature():
    return dict(code=guard("league-alignment",[HERE/"BIG_LEAGUE_LINK.md",HERE/"league_link.py"]),
                book=book.signature(),season=file_hash(book.input_path(2017)),
                marks={k:r["digest"] for k,r in load(OUT/"mlbyt-inputs.json").items() if k.endswith(".json")})


def read():
    pack=load(REPORT)
    require(pack["tag"]==signature())
    return pack["results"]


if __name__=="__main__":
    version=signature()
    result=collect()
    save(REPORT,dict(tag=version, results=result))
    print(Counter(r["method"] for r in result["links"]))
