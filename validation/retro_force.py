"""Post-hoc diagnostics for the locked 2016–2025 comparison.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
from itertools import groupby
import re
from zipfile import ZipFile

from common import HERE, OUT, file_hash, guard, load, save
import retro_credit as credit
import retro_game as game
import retro_holdout as review
from retro_ledger import bases, finishers, n, hitter_turns
import retro_moments as moments
import retro_source as src
from retro_source import require

TAG="retro-force"
FILE=OUT/TAG/"audit.json"
YEARS=tuple(sorted(src.YEARS+review.YEARS))
METHODS=("partial","broad","cautious","specific")
FIELDS=("games","groups","tagged","sensitive","known","same","held","wrong","fixed","lost","new",
        "recovered","retained","rbiKnown","rbiSame","rbiWrong")


def force_target(row):
    """Only use the first fielding description before runner advances."""
    if n(row,"outs_post")-n(row,"outs_pre")!=1 or row["pa"]!="1":
        return 0
    lead,*modifiers=row["event"].partition(".")[0].split("/")
    if "FO" not in modifiers:
        return 0
    part=re.fullmatch(r"[1-9]+\(([123])\)",lead)
    if part is None:
        return 0
    spot=int(part[1])
    runners=bases(row,"pre")
    if not all(runners[:spot]) or runners[spot-1] in bases(row,"post"):
        return 0
    return spot


def calls(group):
    choices,changed,mid,events=credit.calls(group)
    original,rbi=choices["partial"]
    targets=[]
    sensitive=False
    parts=[]
    for r,(regular,_) in zip(group,events,strict=True):
        if n(r,"runs"):
            sensitive|=bool(n(r,"outs_post")-n(r,"outs_pre")==1 and game.terminal(r)=="field_out")
            spot=force_target(r)
            if spot:
                targets.append(spot)
                actors=list(bases(r,"pre"))
                actors[spot-1]=None
                regular=game.scorer.scorers(game.terminal(r),actors,bases(r,"post"),r["batter"],0,n(r,"runs"))
        parts.append(regular)
    guesses={"partial":original,"broad":None if sensitive else original,
             "cautious":None if targets else original,
             "specific":credit.joined(parts) if targets else original}
    return guesses,targets,sensitive,rbi,changed,mid


def state(e,truth):
    return "held" if e is None else "same" if sorted(e)==truth else "wrong"


def score(groups,ref,rec,misses):
    local=Counter()
    for group in groups:
        total=sum(n(r,"runs") for r in group)
        if total==0:
            continue
        guesses,targets,sensitive,rbi,swap,mid=calls(group)
        truth=sorted(p for r in group for p in finishers(r))
        value=sum(n(r,"rbi")for r in group)
        require(total==len(truth))
        initial=state(guesses["partial"],truth)
        for key in METHODS:
            mark=state(guesses[key],truth)
            nums=Counter(groups=1,tagged=int(bool(targets)),sensitive=int(sensitive),
                         known=int(mark!="held"),held=int(mark=="held"),
                         wrong=int(mark=="wrong"),same=int(mark=="same"),
                         fixed=int(initial=="wrong" and mark=="same"),
                         lost=int(initial=="same" and mark!="same"),
                         new=int(initial!="wrong" and mark=="wrong"),
                         retained=int(initial==mark=="same"),
                         recovered=int(initial=="held" and mark=="same"),
                         rbiKnown=int(rbi is not None),rbiSame=int(rbi==value),
                         rbiWrong=int(rbi is not None and rbi!=value))
            rec[key].update(nums)
            if key=="partial":
                local.update(nums)
        if "wrong" in (initial,state(guesses["specific"],truth)):
            r=group[-1]
            a,b=credit.calls(group)[0]["turn"]
            metadata=dict(game=r["gid"],year=int(r["gid"][3:7]),start=n(group[0],"pn"),stop=n(r,"pn"),
                          inning=n(r,"inning"),half=n(r,"top_bot"),runs=total,changed=swap,middle=mid,
                          old=state(a,truth),new=initial,rbiBefore=state([b] if b is not None else None,[value]),
                          rbiAfter=state([rbi] if rbi is not None else None,[value]))
            misses.append(dict(**moments.reduce_case(group,metadata),targets=targets,
                               specific=state(guesses["specific"],truth)))
    require(all(ref[k]==local[k] for k in
                ("groups","known","same","held","wrong","rbiKnown","rbiSame","rbiWrong")),
            "changed primary scorer")
    for v in rec.values():
        v.update(games=1)


def duplicate(year,plays):
    require(len(plays)%2==0)
    mid=len(plays)//2
    batches=(plays[:mid],plays[mid:])
    changes=Counter()
    for i,(a,b) in enumerate(zip(*batches,strict=True),1):
        require(a["pn"]==b["pn"]==str(i))
        changes.update(k for k in a if a[k]!=b[k])
    require(set(changes)=={"event"})
    with ZipFile(review.archive(year)) as z:
        official=review.references(year,z)[plays[0]["gid"]]
    with game.reader() as parse:
        first,last=[review.check(official,b,parse) for b in batches]
    require(first==last and first["accepted"])
    return dict(game=first["gid"],rows=2*mid,per=mid,fields=changes.total(),
                score=first["turnScore"],winner=first["turnWinner"],line=first["turnLine"],
                pitches=first["pitches"],joint=first["results"]["partial"]["groups"])


def tail(plays):
    x,y=plays[-2:]
    return ((x["inning"],x["top_bot"])!=(y["inning"],y["top_bot"])
            and y["event"]=="NP" and not n(y,"nump") and n(y,"outs_post")==n(y,"outs_pre")==0
            and not n(y,"runs") and not n(y,"pa"))


def check_end(plays,ref,lines):
    y=plays[-1]
    sides=dict.fromkeys(lines)
    for t in sides:
        sides[t]=[]
    for r in plays[:-1]:
        ar=sides[r["batteam"]]
        inning=n(r,"inning")
        if len(ar)==inning-1:
            ar.append(0)
        require(len(ar)==inning)
        ar[-1]+=n(r,"runs")
    return dict(game=y["gid"],inning=n(y,"inning"),half=n(y,"top_bot"),
                initial=ref["line"],omitting=int(sides==lines))


def seasons(year,base):
    if year in src.YEARS:
        import retro_replay as replay
        return {q["gid"]:dict(accepted=int(q["gid"] in base),line=int(q["ledger"]["innings"]),
                 results=base.get(q["gid"]))for q in replay.read(year)}
    return {q["gid"]:q for q in review.read(year)}


def process(year,base,info):
    import retro_ledger as ledger
    keys=seasons(year,base)
    summary={k:Counter(dict.fromkeys(FIELDS,0))for k in METHODS}
    path=src.input_path(year) if year in src.YEARS else review.archive(year)
    with ZipFile(path) as z:
        scores={}
        for row in review.rows(year,z,"teamstats"):
            scores.setdefault(row["gid"],{})[row["team"]]=ledger.innings(row)
        for row in review.rows(year,z,"gameinfo"):
            if row["vruns"]==row["hruns"] and row["wteam"]=="":
                info["ties"].append(dict(game=row["gid"],phase=row["gametype"],level=n(row,"vruns")))
        for name,grp in groupby(review.rows(year,z,"plays"),key=lambda r:r["gid"]):
            ref=keys.pop(name)
            plays=list(grp)
            if ref.get("state")=="symbols":
                info["repeats"].append(duplicate(year,plays))
                continue
            plays.sort(key=lambda r:n(r,"pn"))
            if tail(plays):
                info["finales"].append(check_end(plays,ref,scores[name]))
            if ref["accepted"]:
                src.sequence(plays)
                score(hitter_turns(plays),ref["results"]["partial"],summary,info["cases"])
    require(not keys)
    print(year,summary["specific"],flush=True)
    for k,v in summary.items():
        info["series"].append(dict(year=year,mode=k,**v))


def version():
    return dict(ref=credit.identity(),decision=file_hash(credit.RESULT),
                supplementary=[file_hash(OUT/review.TAG/f"{y}.json")for y in review.YEARS],
                check=guard(TAG,[HERE/f for f in ("RETRO_FORCE.md","retro_force.py",
                                                    "retro_holdout.py","retro_moments.py")]))


def read():
    r=load(FILE)
    require(r["stamp"]==version())
    return r["result"]


if __name__=="__main__":
    stamp=version()
    primary={r["game"]:r["metrics"]for r in credit.read()["summary"]}
    result=dict(series=[],cases=[],repeats=[],ties=[],finales=[])
    for yr in YEARS:
        process(yr,primary,result)
    save(FILE,dict(stamp=stamp,result=result))

