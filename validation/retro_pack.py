"""Derived totals for game-level checks and illustrated runner decisions.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter, defaultdict

import retro_credit as credit
import retro_game as game
import retro_force as force
import retro_holdout as holdout
import retro_ledger as ledger
import retro_moments as moments
import retro_replay as replay
import retro_source as src
import retro_tampa as tampa
from retro_source import require

TAGS={replay.TAG:len(src.YEARS), credit.TAG:1, "retro-moments":1, tampa.TAG:1,
      holdout.TAG:len(holdout.YEARS),force.TAG:1}
YEARS=tuple(sorted(src.YEARS+holdout.YEARS))
TOTALS=("rows","score","winner","line","accepted","seven","first","staged","teamChecks","teamWrong",
        "pitches","changed","extra","runs","pa","turns","occupancy","balance","differences",
        "remaining","newErrors","fixed")
DETAILS=("official","turnPlayers","playPlayers")
CHECKS=("Pass","Score","Winner","Line","Pitches")


def combined(rows):
    ans=Counter()
    for r in rows:
        ans.update(r)
    return dict(ans)


def main_game(row,metrics,examples):
    own=row["ledger"]
    f=row["flags"]
    card=own["plays"]
    calls=row["sequence"]
    item=dict(year=row["year"],gid=row["gid"],phase=row["stage"],state="ok",rows=card["events"],
              score=int(own["score"]),winner=int(own["winner"]),line=int(own["innings"]),
              first=f["first"],seven=f["seven"],staged=f["resume"],extra=f["extra"],
              pa=card["pa"],turns=f["appearances"],occupancy=card["occupancy"],balance=card["notBalanced"],
              teamChecks=row["teams"]["fields"],teamWrong=row["teams"]["wrong"],
              runs=card["runs"],pitches=calls["pitches"],changed=calls["unusual"],
              official=holdout.player_sums(row["players"]))
    for tag in game.MODES:
        entry=row[tag]
        item[tag]=entry["status"]
        active=entry["status"]=="ok"
        item[tag+"Pass"]=int(active)
        if not active:
            if item["state"]=="ok":
                item["state"]=entry["status"]
            continue
        item.update({tag+"Score":int(entry["score"]),tag+"Line":int(entry["innings"]),
                     tag+"Winner":int(entry["winner"]),
                     tag+"Pitches":int(entry["pitches"]==calls["pitches"]==entry["card"]["pitches"]),
                     tag+"Players":holdout.player_sums(entry["players"])})
    item["accepted"]=int(item["state"]=="ok")
    require(bool(item["accepted"])==(metrics is not None))
    if metrics is not None:
        item.update(results=metrics,differences=len(examples),
                    remaining=sum(q["new"]=="wrong" for q in examples),
                    newErrors=sum(q["old"]!="wrong" and q["new"]=="wrong" for q in examples),
                    fixed=sum(q["old"]=="wrong" and q["new"]=="same" for q in examples))
    return item


def prepared(raw,totals=None):
    summary={q["game"]:q["metrics"] for q in raw["summary"]}
    diffs=defaultdict(list)
    for change in raw["changes"]:
        diffs[change["game"]].append(change)
    require(len(summary)==len(raw["summary"]))
    for year in YEARS:
        if year in holdout.YEARS:
            yield from holdout.read(year)
            continue
        for q in replay.read(year):
            if totals is not None:
                for mode in ("ledger",*game.MODES):
                    if mode!="ledger" and q[mode]["status"]!="ok":
                        continue
                    players=q["players"] if mode=="ledger" else q[mode]["players"]
                    for role in ledger.ROLES:
                        for k,obs in players[role]["stats"].items():
                            totals[year,mode,role,k].update(obs)
                for name,obs in (("audit",q["ledger"]["plays"]),("flags",q["flags"]),("sequence",q["sequence"])):
                    totals[year,name,None,None].update(obs)
                for mode in game.MODES:
                    if "card" in q[mode]:
                        totals[year,mode,None,None].update(q[mode]["card"])
            yield main_game(q,summary.pop(q["gid"],None),diffs.pop(q["gid"],[]))
    require(not summary and not diffs)


def totals(label,batch):
    require(bool(batch))
    good=[q for q in batch if q["accepted"]]
    states=Counter(q["state"] for q in batch)
    require(states["ok"]==len(good))
    results={}
    for method in credit.METHODS:
        d=combined(r["results"][method]for r in good)
        require(d["groups"]==d["known"]+d["held"]==d["same"]+d["wrong"]+d["held"])
        require(d["groups"]>=d["rbiKnown"]==d["rbiSame"]+d["rbiWrong"])
        results[method]=d
    require(len({v["groups"] for v in results.values()})==1)
    sums={k:sum(q.get(k,0) for q in batch) for k in TOTALS}
    sums.update({m+k:sum(q.get(m+k,0) for q in batch) for m in game.MODES for k in CHECKS})
    tests={m:combined(q[m] for q in batch if m in q) for m in DETAILS}
    for k,players in tests.items():
        for role in ("b","p"):
            require(players[role+"_known"]+players[role+"_absent"]+players[role+"_held"]==players[role+"_total"])
            require(players[role+"_exact"]<=players[role+"_linked"]<=players[role+"_target"])
    require(sums["remaining"]==results["partial"]["wrong"])
    return dict(label=label,games=len(batch),checked=sum("official" in q for q in batch),
                loaded=sum(q["pitches"] for q in good),counts=dict(states),**sums,
                results=results,**tests)


def digest(books):
    require(len(set(q["gid"] for q in books))==len(books))
    sets={"all":books,"design":[q for q in books if q["year"] in src.YEARS],
          "other":[q for q in books if q["year"] in holdout.YEARS]}
    sets.update({str(y):[q for q in books if q["year"]==y] for y in YEARS})
    require(len(sets["design"])+len(sets["other"])==len(books))
    return [totals(label,batch) for label,batch in sets.items()]


def collect():
    original=credit.read()
    by=defaultdict(Counter)
    books=list(prepared(original,by))
    stats=digest(books)
    why=["gid","year","phase","state","seven","first","staged","extra","turn","play","rows"]
    exceptions=[{k:q.get(k) for k in why}for q in books if q["state"]!="ok"]
    examples=moments.read()
    require(len(examples)==len(original["changes"]))
    motion=tampa.read()
    inplay=motion["games"]
    detail=[dict(year=y,track=m,role=p,field=k,**v)for (y,m,p,k),v in by.items()if p]
    totals_by={name:combined(v for (_,m,p,_),v in by.items()if not p and m==name)
               for name in ("audit","flags","sequence",*game.MODES)}
    related=[dict(tag=k,**combined(q["groups"][k]for q in inplay)) for k in tampa.PARTS]
    extra=force.read()
    for row in extra['series']:
        year=next(q for q in stats if q['label']==str(row['year']))
        require(row['groups']==year['results']['partial']['groups'] and row['games']==year['accepted'])
    return dict(post=extra,notice=src.NOTICE,seasons=stats,fields=detail,main=totals_by,
                tally=related,cases=examples,pending=exceptions,survey=original["survey"],
                conflicts=original["conflicts"],changes=original["changes"],
                local=dict(matches=len(inplay),score=sum(q["score"] for q in inplay),
                           winner=sum(q["winner"]for q in inplay),double=sum(q["double"]for q in inplay),
                           missed=len(motion["disagree"])))


def compact(z):
    line={}
    for k,v in z.items():
        if isinstance(v,dict):
            line.update({k+"_"+a:b for a,b in compact(v).items()})
        elif isinstance(v,list):
            line[k]=" ".join(map(str,v)) if v else "[]"
        else:
            line[k]=v
    return line


def attributed(d):
    for i,r in enumerate(d["cases"],1):
        for step,obs in enumerate(r["moves"],1):
            yield compact(dict(case=i,step=step,**{k:v for k,v in r.items() if k!="moves"},**obs))


def matches(d):
    fresh=list(prepared(credit.read()))
    require(digest(fresh)==d["seasons"],"different MLB games for summary and download")
    for row in fresh:
        yield compact(row)


def tables(d):
    return {"mlb-force.csv":d["post"]["series"],"mlb-seasons.csv":[compact(r) for r in d["seasons"]],
            "mlb-games.csv":matches(d),"mlb-players.csv":d["fields"],
            "mlb-hold.csv":d["pending"],"mlb-runners.csv":attributed(d),
            "mlb-anomalies.csv":d["survey"],"mlb-conflicts.csv":d["conflicts"],
            "mlb-pitch-link.csv":[compact(r) for r in tampa.read()["games"]]}

