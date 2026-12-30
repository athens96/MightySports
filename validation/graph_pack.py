"""Package WC22 matching, on-pitch controls and broader actor-axis checks."""
from __future__ import annotations
from collections import Counter
from statistics import median

from common import ratio
import graph_numbers as stats
import graph_checks as checks
from graph_checks import clock,geo,match,final,require
from graph_numbers import merge
import axis_pack as axes
import facing_pack
import shirt_pack

table=match.table
TAG=checks.TAG
PARTS=("all",*table.SPLITS)
FIELDS=("samples","unique","multiple","conflicts","conflictingXY","removed","remaining","spaced",
    "ball","inside","players","people","unpaired","mismatched","speed","unavailable","flagged",
    "aligned","visible","insideNow","ready")
LENGTHS=("seconds","pre","post")


def individual(g,ref,series):
    raw=g["candidates"]
    keys=[(q["period"],q["event"])for q in raw if q["frames"]]
    counts=Counter(q["kind"]for q in raw if q["frames"])
    require(len(keys)==len(series)and sum(counts.values())==len(keys),"window count")
    return dict(id=ref["id"],teams=ref["labels"],split=g["split"],game=g["game"],raw=len(raw),windows=len(keys),
          events=len(set(keys)),**{k:counts[k]for k in table.ANCHORS},**merge(series,FIELDS),
          **{k:sum(row["view"][k][c]for c in ("time","player","ball","number")for row in series)
             for k in ("att","def")})


def summarize(games,metadata,split):
    group=[q for q in games if split=="all"or q["card"]["split"]==split]
    sections=[q["card"]for q in group]
    seq=[row for g in group for row in g["samples"]]
    fields=("raw","windows","events",*table.ANCHORS,*FIELDS,"att","def")
    data=merge(sections,fields)
    require(data["unique"]+data["multiple"]==data["samples"] and data["remaining"]+data["conflicts"]==data["unique"]and
       data["aligned"]+data["flagged"]+data["unavailable"]==data["windows"] and
       data["ready"]<=data["insideNow"]<=data["visible"]<=data["aligned"],"aggregate positions")
    durations={k:median(q[k]for q in seq)for k in LENGTHS}
    cases=[g["periods"]for g in group]
    kicks=merge(r["penalties"]for r in cases)
    included=sum(r["included"]for r in cases)
    gaps=sum(r["missing"]for r in cases)
    require(data["raw"]==kicks["labels"]+included and included==gaps+data["windows"],"period totals")
    records=[g["records"]for g in group]
    pairs={k:merge(v[k]for key,v in metadata["pairs"].items()if split=="all"or key==split)for k in table.TYPES}
    policies={}
    for name,limit in zip(match.SCOPES,(2,4),strict=True):
        policy={}
        for kind in match.KINDS:
            events=[q["summary"][name][kind]for q in cases]
            subset=[(r,s)for records_in_game in records for r,s in records_in_game if r["period"]<=limit and r["kind"]==kind]
            policy[kind]=stats.section([r for r,s in subset],[s for r,s in subset],events,kind,limit)
        policies[name]=policy
    return dict(games=len(group),time=dict(**data,**durations,included=included,gaps=gaps),
                pairs=pairs,shootout=kicks,**policies)


def check_actor_totals(sample,results):
    for k,group in (("cup22","2022"),("cup23","2023")):
        compare=sample["groups"][k]["by"]
        for kind,name in (("foul_explicit","Foul Won"),("shot","Shot")):
            src=results[group][kind]
            dest=compare[name]
            require((src["events"],src["actor"],src["near"],src["turned"])==
                    (dest["events"],dest["actor"],dest["raw2"],dest["turn2"]),"actor counts across studies")


def collect():
    rev=checks.version()
    shape=geo.version()
    periods=final.version()
    sampling=clock.version()
    meta=table.read()
    games=[]
    for g,ref in match.pairings():
        rows=clock.read(g,sampling)
        details=final.read(g,ref,periods)
        primary=geo.read(g,ref,shape)
        controls=checks.read(g,ref,rev)
        records=list(zip(primary,controls,strict=True))
        require(all(p["kind"]==s["kind"]and p["period"]==s["period"]for p,s in records),"parallel studies")
        card=individual(g,ref,rows)
        card.update(included=details["included"],gaps=details["missing"],kicks=details["penalties"]["kicks"],
               matching=details["penalties"]["joint"],differences=len(details["bad"]))
        games.append(dict(card=card,samples=rows,periods=details,records=records))
    audits={}
    for year in (2022,2023):
        measured=[checks.read_inner(ref,year,rev)for ref in match.tournament.fixtures(year).values()]
        audits[str(year)]={k:merge(q[k]for q in measured)for k in match.KINDS}
    parts={k:summarize(games,meta,k)for k in PARTS}
    data=parts["all"]
    require(data["games"]==64 and data["time"]["windows"]==4070 and sum(q["n"]for q in data["pairs"].values())==26270,
            "source totals")
    for name in match.KINDS:
        for scope in match.SCOPES:
            vals=data[scope][name]
            require(vals["n"]==sum(parts[z][scope][name]["n"]for z in table.SPLITS)
                     and vals["tests"]["main"]==merge(parts[z][scope][name]["tests"]["main"]for z in table.SPLITS),
                     "split accounting")
        require(data["throughExtra"][name]["tests"]["main"]["reference"]==audits["2022"][name]["events"],
                "reference inclusion")
    facing_pack.collect(games,parts)
    conduct=axes.collect()
    check_actor_totals(conduct,audits)
    return dict(parts=parts,extra=shirt_pack.collect(parts),labels=meta["labels"],reference=audits,fixtures=[q["card"]for q in games],
                wrong=[dict(id=g["card"]["id"],teams=g["card"]["teams"],**e)
                        for g in games for e in g["periods"]["bad"]],axis=conduct)


def csv_files(data):
    files=axes.csv_files(data["axis"])
    files.update(shirt_pack.csv_files(data["extra"]))
    files["graph-facing.csv"]=facing_pack.csv_rows(data["parts"])
    games=[]
    for item in data["fixtures"]:
        games.append(dict(home=item["teams"][0],away=item["teams"][1],**{k:v for k,v in item.items()if k!="teams"}))
    out={k:[]for k in ("clocks","pairs","agreement","time","teams","centres","overlap","choices","plans")}
    for year,by_kind in data["reference"].items():
        for kind,row in by_kind.items():
            out["centres"].append(dict(year=year,source="world",split="all",scope="throughExtra",kind=kind,**row))
    for split,g in data["parts"].items():
        out["clocks"].append(dict(split=split,games=g["games"],**g["time"],**{"direction_"+k:v for k,v in g["directions"].items()},
                           **{"shootout_"+k:v for k,v in g["shootout"].items()}))
        for name,q in g["pairs"].items():
            out["pairs"].append(dict(split=split,category=name,**q))
        for scope in match.SCOPES:
            for kind,case in g[scope].items():
                keys=dict(split=split,scope=scope,kind=kind)
                ctx=dict(**keys,windows=case["n"])
                out["centres"].append(dict(year=2022,source="paired",**keys,**case["actors"]))
                out["teams"].append(dict(**ctx,inside=case["onField"],**case["picture"]))
                for method,res in case["tests"].items():
                    extra={("bothGoal"if k=="same"else k):v for k,v in case["counts"].items()}if method=="main"else{}
                    out["agreement"].append(dict(**keys,condition=method,**res,**extra))
                for source,target in (("space","time"),("contact","overlap")):
                    for group,seq in case[source].items():
                        for ms,r in seq.items():
                            out[target].append(dict(**ctx,sample=group,offset_ms=ms,**r))
                for mode,selection in case["choices"].items():
                    out["choices"].append(dict(**ctx,mode=mode,**selection))
                    for angle,signals in case["board"][mode].items():
                        for rule,report in signals.items():
                            out["plans"].append(dict(**ctx,mode=mode,orientation=angle,plan=rule,**report))
    files["graph-fixtures.csv"]=games
    files.update({f"graph-{k}.csv":rows for k,rows in out.items()})
    return files


if __name__=="__main__":
    result=collect()
    print(result["parts"]["all"]["time"])
    print({k:len(v)for k,v in csv_files(result).items()})
