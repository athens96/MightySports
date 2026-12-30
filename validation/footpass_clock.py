"""Audit the two published views of half, shirt and event IDs before reading pair counts."""
from __future__ import annotations

from collections import Counter, defaultdict
import math
import re

from common import HERE, OUT, RAW, guard, load, save
from fetch import is_valid

TAG = "footpass-clock"
SOURCE = "https://raw.githubusercontent.com/JeremieOchin/FOOTPASS/f63f37c1a0c6bcebf568a8ce716495a459376af5/"
PINS = {
    "data/TAAD_sample_list.json": "928014aee3357c415bafad93534ba9d1930c5482",
    "playbyplay_GT/playbyplay_train.json": "619cfd1160202cd349a9076c87f345d45942168a",
    "playbyplay_GT/playbyplay_val.json": "84de0d0368d35590e52001da19867d9ff8ea9eb6",
    "playbyplay_PRED/playbyplay_DST_val.json": "a689c209f63810265c29eb106b097b60148b0c7a",
    "playbyplay_PRED/playbyplay_TAAD_val.json": "cad51311d600923ae433c9a9805cb26fe4bcfc1c",
}
SPLITS = ("train","val")
MODELS = ("DST","TAAD")
KINDS = ("drive","pass","cross","throw","shot","header","tackle","block")
LIST = "TAAD_sample_list"
FPS = 25


def need(value, name):
    if not value:
        raise ValueError("FOOTPASS "+str(name))


def revision():
    return guard(TAG, [HERE/"footpass_clock.py",HERE/"FOOTPASS_CLOCK.md"])


def originals():
    index=load(OUT/"footpass-inputs.json")
    need(set(index)=={"footpass/"+p for p in PINS},"public files")
    out={}
    for name,digest in PINS.items():
        key="footpass/"+name
        src=RAW/key
        m=index[key]
        need(m["digest"]==digest and m["url"]==SOURCE+name and is_valid(src,m["size"],digest),name)
        out[src.stem.removeprefix("playbyplay_").removesuffix("_val")]=load(src)
    return out


def half(key):
    match=re.fullmatch(r"game_(\d+)_H([12])",key)
    need(match,"half key")
    return int(match[1]),int(match[2])


def actor(key, event):
    return event[1] ^ (half(key)[1]-1), event[2]


def event_counts(rows,marks,length,prediction):
    need(rows and len(rows)>0,"no events")
    for e in rows:
        t,side,no,code=e[:4]
        need(all(type(v) is int for v in e[:4]) and 0<=t<length and side in (0,1)
             and 1<=no<=99 and 1<=code<=len(KINDS),"event range")
        if prediction:
            need(len(e)==5 and math.isfinite(e[4]) and 0<=e[4]<=1,"probability")
        else:
            need(e[4:] in ([1,0],[0,0],[0,1]), "visibility bits")
    counts=Counter(dict.fromkeys(KINDS,0))
    counts.update(KINDS[r[3]-1] for r in rows)
    counts.update(total=len(rows),ties=len(rows)-len({r[0]for r in rows}),
                  duplicate=len(rows)-len({tuple(r[:4])for r in rows}),
                  reversed=sum(a[0]>b[0] for a,b in zip(rows,rows[1:])))
    if not prediction:
        need(not(counts["ties"] or counts["reversed"]), "reference clock")
        expected=Counter((r[0],r[3]-1) for r in rows if r[4])
        need(Counter((t,k)for t,k,p in marks)==expected,"TAAD labels")
        counts.update(box=len(marks), blank=sum(r[5] for r in rows),
                      without=sum(not(r[4] or r[5])for r in rows))
        need(counts["total"]==counts["box"]+counts["blank"]+counts["without"],"visibility union")
    return dict(counts)


def buckets(tag,data):
    marks=data[LIST][tag]
    out=defaultdict(list)
    lengths={}
    sampled=zip(*(marks[k] for k in ("games","frames","events","player_id","end_frames")),strict=True)
    for key,frame,kind,who,end in sampled:
        game,period=half(key)
        need(lengths.setdefault(game,end)==end,"frame duration")
        out[key].append((frame,kind,who))
    return out,lengths


def pairs(row,marks):
    by_frame={e[0]:e for e in row}
    players={}
    shirts={}
    teams={}
    for t,_,number in marks:
        side,jersey=by_frame[t][1:3]
        need(players.setdefault(number,(side,jersey))==(side,jersey),"ambiguous player")
        need(shirts.setdefault((side,jersey),number)==number,"ambiguous shirt")
        need(teams.setdefault(side,number//100)==number//100,"ambiguous side")
    need(set(teams.values())=={1,2} and len(teams)==2,"missing team")
    return players


def collisions(left,right):
    both=set(left)&set(right)
    slots=set(left.values())|set(right.values())
    u={v:k for k,v in left.items()}
    v={v:k for k,v in right.items()}
    conflicts=sum(u[k]!=v[k] for k in u.keys()&v.keys())
    joined=sum(left[k]==right[k]for k in both)
    need(len(slots)==len(left)+len(right)-conflicts-joined,"pair counts")
    return dict(slots=len(slots),merged=conflicts,joined=joined)


def compare(first,second):
    both=first.keys()&second.keys()
    naive=collisions(first,second)
    flip=collisions(first,{p:(1-side,n) for p,(side,n) in second.items()})
    return dict(before=len(first),after=len(second),players=len(first.keys()|second.keys()),shared=len(both),
                sameNumber=sum(first[p][1]==second[p][1]for p in both),
                otherSide=sum(first[p][0]!=second[p][0]for p in both),
                **{s+k.title():v for s,r in (("raw",naive),("flip",flip)) for k,v in r.items()})


def assemble(data):
    games=[]
    for tag in SPLITS:
        marks,lengths=buckets(tag,data)
        models=[tag]+([m for m in MODELS] if tag=="val" else [])
        for m in models:
            d=data[m]
            need(len(d["keys"])==len(marks) and set(d["keys"])==set(d["events"])==set(marks),"same halves")
        for game,n in sorted(lengths.items()):
            keys=[f"game_{game}_H{i}"for i in (1,2)]
            scores={}
            for k in keys:
                info={m:event_counts(data[m]["events"][k],marks[k],n,m in MODELS)for m in models}
                ref=info.pop(tag)
                scores[k]=dict(reference=ref,**info)
            rows=[data[tag]["events"][k]for k in keys]
            need(rows[0][-1][0]<rows[1][0][0], "overlap")
            maps=[pairs(d,marks[k]) for k,d in zip(keys,rows,strict=True)]
            dates=dict(first=rows[0][0][0],mid=rows[0][-1][0],next=rows[1][0][0],last=rows[1][-1][0])
            games.append(dict(split=tag,game=game,frames=n,halves=scores,players=compare(*maps),**dates))
    need(len(games)==len({r["game"]for r in games})==51 and sum(r["split"]=="val"for r in games)==3,
         "public games")
    return games


def read():
    r=load(OUT/TAG/"matches.json")
    need(r["revision"]==revision(), "clock revision")
    return r["games"]


def add(rows):
    result=Counter()
    for row in rows:
        result.update(row)
    return dict(result)


if __name__=="__main__":
    games=assemble(originals())
    save(OUT/TAG/"matches.json",dict(revision=revision(),games=games))
    for tag in SPLITS:
        sample=[g for g in games if g["split"]==tag]
        print(tag,add(g["players"]for g in sample))
        print(tag,add(r["reference"]for g in sample for r in g["halves"].values()))
