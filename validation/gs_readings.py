"""Signed aggregate evaluation of jersey hints. Output contains no shirt numbers."""
from __future__ import annotations

import argparse
from collections import Counter

from common import HERE, OUT, guard, file_hash, load, save
import gs_source as src
import gs_reference as ref
import gs_match as match
import gs_run as app
import gs_shirts as ocr

TAG="gamestate-readings"
OUTCOMES=("unlinked","mixed","unlabeled","wrong","right")


def revision():
    return guard(TAG,[HERE/f for f in ("GAMESTATE_SCORE.md","GAMESTATE_SHIRTS.md","gs_readings.py","gs_shirts.py",
                                     "gs_match.py","gs_source.py","gs_reference.py","gs_run.py")])


def tall_enough(actor):
    x,y,w,h=[u/match.SCALE for u in actor["box"]]
    return (h>=70 and .22<=w/h<=.72 and min(x,y,src.W-x-w,src.H-y-h)>1)


def join(lookup,scene,track,times,no):
    actors=[lookup.get((scene,track,t)) for t in times]
    if any(a is None for a in actors):
        return "unlinked",None
    if len({a["id"]for a in actors})!=1:
        return "mixed",None
    truth=actors[0]
    num=truth["jersey"]
    if num is None:
        return "unlabeled",truth
    verdict="right" if int(no)==int(num) else "wrong"
    return verdict,truth


def adjudicate(film,stats,votes,hints):
    order,_=match.directions(film)
    lookup={}
    known=set()
    visible=Counter()
    available=set()
    for t in film:
        for a in t.athletes:
            j=a["id"]
            if a["jersey"] is not None:
                known.add(j)
                visible[j]+=int(tall_enough(a))
            if j in t.pairs:
                p=t.pairs[j]
                lookup[t.observed["scene"],p[0],t.observed["t"]]=a
                if a["jersey"] is not None:
                    available.add(j)
    eligible={k for k,v in visible.items() if v>=3}
    row=dict(tracks=stats["athleteTracks"],numbers=stats["jerseyTracks"],seen=len(known),
             height=len(eligible),linked=len(available),samples=len(film))
    for mode,items in (("single",votes),("hint",hints)):
        counts=Counter({k:0 for k in (*OUTCOMES,"withSide")})
        right=set()
        reached=set()
        for r in items:
            if mode=="single":
                result,a=join(lookup,r[0],r[1],[r[2]],r[3])
            else:
                result,a=join(lookup,r["scene"],r["track"],r["times"],r["no"])
            counts[result]+=1
            if result in ("right","wrong"):
                reached.add(a["id"])
            if result=="right":
                right.add(a["id"])
                if mode=="hint" and r["side"]==order[a["side"]]:
                    counts["withSide"]+=1
        if sum(counts[k]for k in OUTCOMES)!=len(items) or not right<=reached<=available<=known:
            raise ValueError("unreconciled shirt populations")
        if mode=="single":
            del counts["withSide"]
        row[mode]=dict(total=len(items),rightTracks=len(right),reached=len(reached),rightTall=len(right&eligible),
                       **counts)
    if not 0<=row["linked"]<=row["seen"]<=row["numbers"]<=row["tracks"]:
        raise ValueError("invalid denominator")
    return row


def signature(key,split,mode,rev):
    return dict(clip=key,mode=mode,subset=split,engine=rev,labels=file_hash(ref.path(key)),
                video=file_hash(app.path(mode,key)),reader=file_hash(ocr.path(mode,key)))


def read(mode,rev):
    data=load(OUT/TAG/(mode+".json"))
    if len(data)!=sum(src.SPLITS.values()):
        raise ValueError("missing clips")
    for key,row in data.items():
        if row["version"]!=signature(key,row["version"]["subset"],mode,rev):
            raise ValueError("different version")
    return data


def assess(mode):
    rev,ref_rev,app_rev,ocr_rev=revision(),ref.version(),app.version(),ocr.revision()
    result={}
    for split in src.SPLITS:
        with src.open_split(split,verify=False) as (_,names,_digest):
            for key in names:
                game=ref.read(key,split,ref_rev)
                run=app.read(mode,key,split,app_rev)
                digits=ocr.read(key,split,mode,ocr_rev)
                row=adjudicate(match.align(game,run),game["counts"],digits["votes"],digits["hints"])
                result[key]=dict(version=signature(key,split,mode,rev),data=row)
                print(mode,split,key,row["seen"],row["single"]["total"],row["hint"]["total"],row["hint"]["right"],flush=True)
    if rev!=revision():
        raise RuntimeError("analysis changed")
    save(OUT/TAG/(mode+".json"),result)
    read(mode,rev)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",action="append",choices=app.MODES)
    opts=cli.parse_args()
    for selected in opts.mode or app.MODES:
        assess(selected)

