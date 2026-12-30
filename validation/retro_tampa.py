"""Ordered half-inning validation across the spring and summer schedules.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter, defaultdict
from itertools import groupby

from common import OUT, HERE, file_hash, guard, load, save
import retro_source as src
from retro_ledger import lines, n, bases, inning_key
from retro_source import require
from diamond_pitch import companion, address, table

TAG="retro-tampa"
REPORT=OUT/TAG/"summary.json"
ALIAS={"NYY":"NYA","CWS":"CHA","LAA":"ANA","KC":"KCA","NYM":"NYN","WSH":"WAS"}
DOUBLE={633339:1,633360:2}
KINDS={
    "ball":"B","blocked_ball":"B","called_strike":"C","swinging_strike":"S",
    "swinging_strike_blocked":"S","foul":"F","foul_tip":"T","foul_bunt":"L",
    "missed_bunt":"M","bunt_foul_tip":"O","hit_by_pitch":"H","hit_into_play":"X","pitchout":"P",
}
FIELDS=("balls","strikes","count","outs","score","first","second","third","bases","state",
        "hand","bats","symbol","all")
PARTS=("all","occupied","clear","late","extra")


def game_id(r):
    k=address(r)[0]
    ymd=r["game_date"].replace("-","")
    require((ymd=="20210707")==(k in DOUBLE))
    return f"TBA{ymd}{DOUBLE.get(k,0)}"


def snapshot(r):
    taken=tuple(r["on_"+str(i)+"b"] not in ("NA","") for i in [1,2,3])
    return dict(balls=int(r["balls"]),strikes=int(r["strikes"]),outs=int(r["outs_when_up"]),
                score=(int(r["away_score"]),int(r["home_score"])),bases=taken,
                hand=r["p_throws"],bats=r["stand"],symbol=KINDS[r["description"]])


def annotated(r,mark):
    code,b,s=mark
    return dict(balls=b,strikes=s,outs=n(r,"outs_pre"),score=(n(r,"score_v"),n(r,"score_h")),
                bases=tuple(map(bool,bases(r,"pre"))),hand=r["pithand"],bats=r["bathand"],symbol=code)


def compare(a,b):
    hits={}
    for k in ("balls","strikes","outs","score","bases","hand","bats","symbol"):
        valid=k not in ("hand","bats") or all(q[k] in ("R","L") for q in (a,b))
        hits[k]=int(a[k]==b[k]) if valid else None
    hits["count"]=int(hits["balls"] and hits["strikes"])
    for i,k in enumerate(("first","second","third")):
        hits[k]=int(a["bases"][i]==b["bases"][i])
    hits["state"]=int(all(hits[k] for k in ("count","outs","score","bases")))
    hits["all"]=int(all(hits.values()))
    return hits


def zero():
    out=Counter(halves=0,logs=0,plays=0,matched=0,held=0,unaligned=0,rotated=0,
                paired=0,control=0,pairedSymbol=0,controlSymbol=0)
    for k in FIELDS:
        out[k]=out[k+"N"]=0
    return out


def add(summary,a,b,alternate):
    hits=compare(a,b)
    for k,v in hits.items():
        if v is not None:
            summary[k+"N"]+=1
            summary[k]+=v
    if alternate is not None:
        contrast=compare(a,alternate)
        summary["rotated"]+=1
        summary["paired"]+=hits["state"]
        summary["pairedSymbol"]+=hits["symbol"]
        summary["control"]+=contrast["state"]
        summary["controlSymbol"]+=contrast["symbol"]
    summary["matched"]+=1


def inspect(plays,claims,scheduled):
    runs=defaultdict(list)
    tape=defaultdict(list)
    for r in plays:
        runs[inning_key(r)].extend(annotated(r,m) for m in r["_pitches"])
    for r in claims:
        require(r["inning_topbot"] in ("Top","Bot"))
        place=int(r["inning"]),int(r["inning_topbot"]=="Bot")
        tape[place].append(snapshot(r))
    metrics={q:zero() for q in PARTS}
    exceptions=[]
    for place in sorted(set(runs)|set(tape)):
        i,team=place
        left=tape[place]
        right=runs[place]
        sets=["all"]+["late"]*(i>=7)+["extra"]*(i>scheduled)
        for bucket in sets:
            summary=metrics[bucket]
            summary["halves"]+=1
            summary["logs"]+=len(left)
            summary["plays"]+=len(right)
        for part,prefix in (("occupied",True),("clear",False)):
            stats=metrics[part]
            stats["logs"]+=sum(any(a["bases"])==prefix for a in left)
            stats["plays"]+=sum(any(b["bases"])==prefix for b in right)
        if len(left)!=len(right):
            exceptions.append(dict(inning=i,half=team,companion=len(left),record=len(right)))
            for bucket in sets:
                metrics[bucket].update(held=1,unaligned=len(left))
            for a in left:
                metrics["occupied" if any(a["bases"]) else "clear"]["unaligned"]+=1
            continue
        for j,(a,b) in enumerate(zip(left,right,strict=True)):
            variant=right[(j+1)%len(right)] if len(right)>1 else None
            for bucket in (*sets,"occupied" if any(a["bases"]) else "clear"):
                add(metrics[bucket],a,b,variant)
    summary=metrics["all"]
    require(summary["matched"]+summary["unaligned"]==summary["logs"]==len(claims))
    require(summary["matched"]==metrics["occupied"]["matched"]+metrics["clear"]["matched"])
    return metrics,exceptions


def check():
    local={}
    for game,group in groupby(companion(),key=game_id):
        require(game not in local)
        local[game]=list(group)
    require(len(local)==81)
    games,details=[],[]
    for g,plays,sequence in src.slate(2021,local):
        gid=g["gid"]
        log=local[gid]
        last=log[-1]
        require(g["hometeam"]=="TBA" and g["gametype"]=="regular" and
                ALIAS.get(last["away_team"],last["away_team"])==g["visteam"])
        fields,misses=inspect(plays,log,int(g["innings"] or 9))
        pk=address(last)[0]
        end=int(last["post_away_score"]),int(last["post_home_score"])
        require(fields["all"]["plays"]==sequence["pitches"])
        games.append(dict(game=gid,number=pk,day=g["date"],away=g["visteam"],double=pk in DOUBLE,
                          score=end==lines(g),winner=(end[0]>end[1])==(g["wteam"]==g["visteam"])
                          and end[0]!=end[1],groups=fields))
        details.extend(dict(game=gid,**r) for r in misses)
    require(len(games)==81 and sum(r["groups"]["all"]["logs"] for r in games)==23576)
    return dict(games=games,disagree=details)


def version():
    return dict(source=src.signature(),archive=file_hash(src.input_path(2021)),other=file_hash(table()),
                view=guard(TAG,[HERE/k for k in ("retro_tampa.py","retro_ledger.py",
                                                  "diamond_pitch.py","RETRO_TAMPA.md")]))


def read():
    data=load(REPORT)
    require(data["source"]==version())
    return data["output"]


if __name__=="__main__":
    output=check()
    save(REPORT,dict(source=version(),output=output))
    for name in PARTS:
        total=Counter()
        for q in output["games"]:
            total.update(q["groups"][name])
        print(name,total)
    print("gaps",len(output["disagree"]))
