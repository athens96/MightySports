"""Check scorer attribution with and without intervening runner information.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
from itertools import groupby

from common import HERE, OUT, load, save, guard, file_hash
import retro_source as src
from retro_source import require
from retro_game import terminal, scorer
import retro_ledger as ledger
from retro_ledger import bases, finishers, hitter_turns, inning_key, n
import retro_replay as replay
import retro_tampa as tampa

TAG="retro-credit"
METHODS=("turn","joined","partial","left")
FIELDS=("groups","known","same","held","wrong","rbiKnown","rbiSame","rbiWrong",
        "scored","ids","exact","switch","switchRight","mid","midRight")
RESULT=OUT/TAG/"summary.json"


def joined(pieces):
    return None if any(v is None for v in pieces) else [p for v in pieces for p in v]


def readout(states, stranded=False):
    first, last=states[0],states[-1]
    start=bases(first,"pre")
    finish=bases(last,"post")
    outs=n(last,"outs_post")-n(first,"outs_pre")
    runs=sum(n(r,"runs") for r in states)
    result=terminal(last)
    lead=last["batter"]
    left=[last[f"lob_id{i}"] for i in (1,2,3) if last[f"lob_id{i}"]]
    if stranded and left and not any(finish):
        actors=[p for p in start if p]+([lead] if result else [])
        if (len(actors)==len(set(actors))==runs+outs+len(left)
                and len(set(left))==len(left) and set(left)<=set(actors)):
            finish=left
    runners=scorer.scorers(result,start,finish,lead,outs,runs)
    physical=[r for r in states for _ in r["_pitches"]]
    # A no-throw ending may follow a pitch in a different event of the same turn.
    # Preserve the converter's actual input row for this baseline.
    endpoint=physical[-1] if len(physical)>1 else first
    field="score_h" if first["vis_home"]=="1" else "score_v"
    already=n(endpoint,field)-n(first,field)
    rbi=scorer.runs_batted_in(result,runs,runs-already,all(start))
    return runners,rbi


def calls(group):
    turn,turn_credit=readout(group)
    members={*bases(group[0],"pre"),group[-1]["batter"],None}
    changed=any(p not in members for r in group for p in bases(r,"pre"))
    mid=any(not ledger.completed(r) and n(r,"runs") for r in group)
    events=[readout([r]) for r in group]
    pieces=joined([v for v,_ in events])
    full=joined([v if v is not None else readout([r],True)[0]
                 for r,(v,_) in zip(group,events,strict=True)])
    _,last_credit=events[-1]
    joined_credit=sum(v for _,v in events) if all(v is not None for _,v in events) else None
    choose=pieces if changed or mid else turn
    options=dict(turn=(turn,turn_credit),joined=(pieces,joined_credit),
                 partial=(choose,last_credit),left=(full if choose is None else choose,last_credit))
    return options,changed,mid,events


def entry(year,plays,record):
    data={m:Counter(dict.fromkeys(FIELDS,0))for m in METHODS}
    local=Counter()
    examples=[]
    for group in hitter_turns(plays):
        total=sum(n(r,"runs") for r in group)
        if not total:
            continue
        variants,swap,mid,events=calls(group)
        for r,(ids,credit) in zip(group,events,strict=True):
            if n(r,"runs"):
                local.update(scoring=1,identified=int(ids is not None),
                     credited=int(ids is not None and sorted(ids)==sorted(finishers(r))),
                     rbiKnown=int(credit is not None),rbiCorrect=int(credit==n(r,"rbi")))
        truth=sorted(p for r in group for p in finishers(r))
        target=sum(n(r,"rbi") for r in group)
        require(len(truth)==total)
        for method,(predicted,rbi) in variants.items():
            visible=predicted is not None
            match=visible and sorted(predicted)==truth
            data[method].update(groups=1,known=int(visible),same=int(match),held=int(not visible),
                    wrong=int(visible and not match),rbiKnown=int(rbi is not None),
                    rbiSame=int(rbi==target),rbiWrong=int(rbi is not None and rbi!=target),
                    scored=total,ids=len(predicted or []),exact=total*int(match),switch=int(swap),
                    switchRight=int(swap and match),mid=int(mid),midRight=int(mid and match))
        baseline,alternative=variants["turn"],variants["partial"]
        def status(pair):
            guess,credit=pair
            who="held" if guess is None else ("same" if sorted(guess)==truth else "wrong")
            points="held" if credit is None else ("same" if credit==target else "wrong")
            return who,points
        left=status(baseline)
        right=status(alternative)
        if "wrong" in left+right or left[0]!=right[0]:
            r=group[-1]
            examples.append(dict(game=r["gid"],year=year,start=n(group[0],"pn"),stop=n(r,"pn"),
               inning=n(r,"inning"),half=n(r,"top_bot"),runs=total,
               changed=swap,middle=mid,old=left[0],new=right[0],rbiBefore=left[1],rbiAfter=right[1]))
    original=record["turn"]["card"]
    by_play=record["play"]["card"]
    for key in ("scoring","identified","credited","rbiKnown","rbiCorrect"):
        require(local[key]==by_play[key],"per-play parser parity")
    for here,app in zip(("groups","known","same","rbiKnown","rbiSame"),
                        ("scoring","identified","credited","rbiKnown","rbiCorrect"),strict=True):
        require(data["turn"][here]==original[app],"turn parser parity")
    return data,examples


def audits(g,plays,record):
    exceptions=[]
    rows=record["ledger"]["plays"]
    if not rows["occupancy"] and not rows["notBalanced"] and record["turn"]["status"]=="ok":
        return []
    prior=None
    check=Counter()
    for r in plays:
        active=prior if prior and inning_key(prior)==inning_key(r) else None
        c=Counter()
        ledger.base_change(r,n(r,"outs_post")-n(r,"outs_pre"),active,c)
        check.update(c)
        if c["occupancy"] or c["notBalanced"] or n(r,"outs_pre")==3 or any(
                b>3 or s>2 for _,b,s in r["_pitches"]):
            exceptions.append(dict(game=g["gid"],pn=n(r,"pn"),inning=n(r,"inning"),half=n(r,"top_bot"),
                before=sum(bool(x) for x in bases(r,"pre")),after=sum(bool(x) for x in bases(r,"post")),
                outs=n(r,"outs_post"),stranded=sum(bool(r[f"lob_id{i}"]) for i in (1,2,3)),
                forced="/FO" in r["event"],noPlay=r["event"]=="NP",
                previousNoPlay=bool(active and active["event"]=="NP"),passedThird=n(r,"outs_pre")==3,
                secondOnly=bases(r,"pre")[0] is None and bool(bases(r,"pre")[1]) and bases(r,"pre")[2] is None,
                occupancy=c["occupancy"],difference=c["notBalanced"],held=record["turn"]["status"]))
        prior=r
    require(check["occupancy"]==rows["occupancy"] and check["notBalanced"]==rows["notBalanced"])
    return exceptions


def pitch_conflicts(g,plays,observations,match):
    out=[]
    details=[(r,mark)for r in plays for mark in r["_pitches"]]
    require(not match["groups"]["all"]["held"])
    for log,(r,m) in zip(observations,details,strict=True):
        a=tampa.snapshot(log)
        b=tampa.annotated(r,m)
        require((int(log["inning"]),int(log["inning_topbot"]=="Bot"))==inning_key(r))
        if (a["balls"],a["strikes"],a["symbol"])!=(b["balls"],b["strikes"],b["symbol"]):
            out.append(dict(game=g["gid"],number=int(log["game_pk"]),plate=int(log["at_bat_number"]),
                       pitch=int(log["pitch_number"]),inning=n(r,"inning"),half=n(r,"top_bot"),
                       event=n(r,"pn"),companion=a["symbol"],reference=b["symbol"],
                       prior=f'{a["balls"]}-{a["strikes"]}',count=f'{b["balls"]}-{b["strikes"]}'))
    return out


def check():
    summary=[]
    changes=[]
    survey=[]
    pitches=[]
    local={k:list(c) for k,c in groupby(tampa.companion(),tampa.game_id)}
    links={q["game"]:q for q in tampa.read()["games"]}
    for y in src.YEARS:
        saved={r["gid"]:r for r in replay.read(y)}
        for g,plays,detail in src.slate(y):
            tag=g["gid"]
            result=saved.pop(tag)
            survey.extend(audits(g,plays,result))
            if tag in local:
                pitches.extend(pitch_conflicts(g,plays,local.pop(tag),links[tag]))
            if result["turn"]["status"]!="ok" or result["play"]["status"]!="ok":
                continue
            metrics,rows=entry(y,plays,result)
            summary.append(dict(game=tag,year=y,metrics=metrics))
            changes.extend(rows)
        require(not saved)
        print(y,len(summary),len(survey),len(changes),flush=True)
    require(not local)
    return dict(summary=summary,changes=changes,survey=survey,conflicts=pitches)


def identity():
    return dict(code=guard(TAG,[HERE/"retro_credit.py",HERE/"RETRO_CREDIT.md"]),
              book=replay.version(),interleague=file_hash(tampa.REPORT),
              games=[file_hash(OUT/replay.TAG/f"{y}.json")for y in src.YEARS])


def read():
    saved=load(RESULT)
    require(saved["impl"]==identity())
    return saved["data"]


if __name__=="__main__":
    data=check()
    save(RESULT,dict(impl=identity(),data=data))
    for m in METHODS:
        print(m,sum((Counter(q["metrics"][m]) for q in data["summary"]),Counter()))
