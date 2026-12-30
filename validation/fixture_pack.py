"""Release only aggregates. No source names of individual athletes or per-match score data."""
from __future__ import annotations

from collections import Counter, defaultdict

from common import OUT, load, ratio
import fixture_diag
import fixture_run
import score_fixture as score
from fixture_sources import GROUPS, SB

TAG=score.TAG
DIAG=fixture_diag.TAG
CSVS=("match-audit","match-pairs","match-statistics","match-people","match-sheets","match-goalkeeper")


def total(entries):
    c=Counter()
    for x in entries:c.update(x)
    return dict(c)


def parts(items):
    keys=sorted({k for r in items for k in r})
    return {k:total(t[k]for t in items if k in t)for k in keys}


def screens(rows):
    inputs=total(q["diagnostic"]for q in rows)
    checks=total(q["checks"]for q in rows)
    result=dict(matches=len(rows),raw=inputs["raw"],events=inputs["events"],blank=sum(q["zero"]for q in rows),
                goals=checks["clock"],marks=checks["periods"],csv=checks["csv"],people=checks["grouped"],
                unnamed=inputs.get("nameless",0),identified=inputs["players"],merged=inputs["mergedName"],
                own=sum(q["own"]for q in rows),extra=sum(q["extra"]for q in rows),pk=sum(q["pk"]for q in rows),
                kicks=inputs["shootout"],dates=sum(q.get("day")==False for q in rows),
                reversed=sum(q.get("reverse",False)for q in rows),
                shirts=checks.get("expectedNumber",0),resolved=checks.get("foundNumber",0),
                assigned=checks.get("rightNumber",0),lineup=inputs.get("lineupSize",0),omitted=inputs.get("unusable",0))
    if not (result["csv"]==result["events"] and result["people"]+result["own"]+result["unnamed"]==result["events"]):
        raise ValueError("wire count")
    return result


def by_group(label,source,rows):
    names=sorted({s for q in rows for s in q["ref"]})
    profiles={}
    for name in names:
        buckets=defaultdict(Counter)
        for row in rows:
            for k,v in row["ref"].get(name,{}).items():
                buckets[k][v]+=1
        profiles[name]={k:dict(n=b.total(),ok=b["ok"],unknown=b["absent"],miss=b["different"])for k,b in buckets.items()}
    comparisons={}
    for key in ("sheets","people","team","shirt"):
        comparisons[key]=parts([r[key]for r in rows if key in r])
    for name,c in comparisons["sheets"].items():
        c["matches"]=sum(name in row.get("sheets",{})for row in rows)
        assert c["n"]==c["exact"]+c["minute"]+c["name"]+c["miss"]
    cohort=[r for r in rows if r.get("year",0)>=1970 and "roster"in r]
    if cohort:
        for key in ("starters","appearances"):
            comparisons["shirt"][key]=total({k:d[k]for k in ("tp","pred","ref")}for q in cohort if (d:=q["roster"][key]))
    crossed=[q["crossed"]for q in rows if "crossed"in q]
    paired=dict(n=len(crossed),teams=parts([q["totals"]for q in crossed]),
                same=sum(v["end"]=="ok"for v in crossed))
    return dict(label=label,source=source,audit=screens(rows),profiles=profiles,paired=paired,**comparisons)


def all_rows(kind):
    expected=score.signature()
    loaded=[]
    for p in sorted((OUT/TAG/kind).glob("*.json")):
        r=load(p)
        if (r["key"],r["kind"],r["revision"])!=(int(p.stem),kind,expected):raise ValueError("wrong version")
        loaded.append(r)
    if len(loaded)!=fixture_run.SIZES[kind]:raise ValueError("incomplete sample")
    return loaded


def league_slices(rows):
    def section(key,title,f):
        return "wy-"+key,by_group(title,"wy",[q for q in rows if f(q["comp"])])
    yield section("all","7개 대회 전체",lambda k:True)
    yield section("leagues","5대 리그",lambda k:k not in (102,28))
    yield section("international","유로·월드컵",lambda k:k in (102,28))
    for comp,(slug,_,title,n) in GROUPS.items():
        if sum(q["comp"]==comp for q in rows)!=n:raise ValueError("competition partition")
        yield section(slug,title,lambda k:k==comp)


def stats_slices(rows):
    yield "sb-all",by_group("전체 경기 목록","sb",rows)
    yield "sb-cross",by_group("Wyscout과 공통 대진","sb",[r for r in rows if "crossed"in r])
    yield "sb-spain",by_group("스페인 공통 경기","sb",[r for r in rows if "team"in r])
    yield "sb-world",by_group("월드컵 대진 연결","sb",[r for r in rows if "year"in r])
    for year in [2018,2019,2022]:
        name="여자" if year==2019 else "남자"
        yield "sb-"+str(year),by_group(f"{year} {name} 월드컵","sb",[r for r in rows if r.get("year")==year])
    yield "sb-history",by_group("1958~1990 월드컵 일부","sb",[r for r in rows if r.get("year",2222)<2000])


def seasons(rows):
    available=load(SB/"competitions.json")
    groups=defaultdict(list)
    for q in rows:groups[(q["comp"],q["season"])].append(q)
    result=[]
    for c in available:
        comp,season=c["competition_id"],c["season_id"]
        games=groups.pop((comp,season))
        audit=screens(games)
        result.append(dict(edition=f"{comp}-{season}",title=c["competition_name"]+" "+c["season_name"],
           exact=sum(g["ref"]["sb"]["end"]=="ok"for g in games),**audit))
    if groups or sum(r["matches"]for r in result)!=len(rows):raise ValueError("lost season")
    return result


def collect():
    wy,sb=map(all_rows,("wy","sb"))
    diag=load(OUT/DIAG/"results.json")
    if (diag.pop("scoring"),diag.pop("revision"))!=(score.signature(),fixture_diag.revision()):
        raise ValueError("wrong diagnostic version")
    sets=dict([*league_slices(wy),*stats_slices(sb)])
    if sets["sb-cross"]["paired"]["n"]!=100 or sets["sb-world"]["audit"]["matches"]!=198:
        raise ValueError("case identity")
    if diag["numbers"]["total"]!=sets["sb-all"]["audit"]["lineup"]:raise ValueError("lineup scope")
    if diag["appear"]["used"]+diag["appear"]["early"]!=198:raise ValueError("appearance scope")
    return dict(sets=sets,diag=diag,seasons=seasons(sb))


def csv_rows(value):
    tables={name+".csv":[]for name in CSVS}
    for key,q in value["sets"].items():
        names=dict(source=q["source"],subset=key,title=q["label"])
        tables["match-audit.csv"].append(dict(**names,**q["audit"],exact=q["profiles"][q["source"]]["end"]["ok"]))
        for ref,stages in q["profiles"].items():
            for test,row in stages.items():
                tables["match-pairs.csv"].append(dict(**names,against=ref,measure=test,
                                                     **row,share=ratio(row["ok"],row["n"])))
        for scope,items in (("fd",q["team"]),("wy",q["paired"]["teams"])):
            for field,r in items.items():
                tables["match-statistics.csv"].append(dict(**names,against=scope,measure=field,
                    **r,meanAbs=ratio(r["abs"],r["n"]),share=ratio(r["correct"],r["n"])))
        for field,items in (("people",q["people"]),("shirt",q["shirt"])):
            for task,r in items.items():
                tables["match-people.csv"].append(dict(**names,method=field,measure=task,**r,
                    shareCalled=ratio(r["tp"],r["pred"]),shareReference=ratio(r["tp"],r["ref"])))
        for other,row in q["sheets"].items():
            tables["match-sheets.csv"].append(dict(**names,against=other,**row))
    for s in value["seasons"]:
        tables["match-audit.csv"].append(dict(source="sb",subset="season-"+s["edition"],**s))
    for limit,r in value["diag"]["limits"].items():
        tables["match-goalkeeper.csv"].append(dict(windowSeconds=limit if limit!="None"else "period",**r))
    return tables


if __name__=="__main__":
    packed=collect()
    print("aggregate tables",len(packed["sets"]),len(packed["seasons"]),{k:len(r)for k,r in csv_rows(packed).items()})

