"""Aggregate completed runs. Counts are pooled within a common definition only."""
from __future__ import annotations

import collections
import statistics
from pathlib import Path

import numpy as np

from common import CACHE,OUT,RAW,load,ratio,rates,summarize
from feeds import BASE,games,source
from matchers import describe

SIZES={"skill":20,"metrica":1,"dfl":7}
DEFS={
    "metrica":("10-all","5-all","25-all"),
    "dfl":("10-all","5-all","25-all"),
    "skill":("10-observed","10-all","5-observed","5-all"),
}


def entries(tag,n=None):
    rows=[load(x)for x in sorted((OUT/tag).glob("*.json"))]
    if n is not None and len(rows)!=n:
        raise ValueError((tag,len(rows),n))
    return rows


def pooled(rows,fields):
    return {k:sum(r.get(k,0) for r in rows)for k in fields}


def counter(rows):
    result=collections.Counter()
    for r in rows:
        result.update(r)
    return dict(result)


def by(rows,key):
    groups=collections.defaultdict(list)
    for row in rows:
        groups[row[key]].append(row)
    return groups


def distribution(x):
    if not x:
        return {}
    return dict(n=len(x),low=min(x),median=statistics.median(x),high=max(x))


def bootstrap(rows,n=10000,seed=1966):
    # Each entry is a whole game for match data. Do not resample individual frames.
    if len(rows)<2:
        return None
    a=np.array([[r[k]for k in ("tp","pred","ref")] for r in rows],dtype="int64")
    rng=np.random.default_rng(seed)
    totals=rng.multinomial(len(rows),np.ones(len(rows))/len(rows),size=n)@a
    def percentile(key):
        ok=totals[:,key]>0
        if not ok.any():
            return None
        return np.quantile(totals[ok,0]/totals[ok,key],[.025,.975]).round(6).tolist()
    return dict(draws=n,seed=seed,precision=percentile(1),recall=percentile(2))


def grouped_recall(rows):
    counts=collections.defaultdict(lambda:collections.defaultdict(collections.Counter))
    for doc in rows:
        for key,table in doc.items():
            for label,r in table.items():
                counts[key][label].update({k:r[k]for k in ("tp","ref")})
    return {k:{who:dict(m,recall=ratio(m["tp"],m["ref"]))for who,m in v.items()}for k,v in counts.items()}


def soccer():
    records={}
    matches=[]
    controls={}
    for league,specs in DEFS.items():
        for spec in specs:
            tag=league+"-"+spec
            hz=int(spec.split("-")[0])
            docs=entries("passes/"+tag,SIZES[league])
            if {r["key"]for r in docs}!={k for k in games()if source(k)==league}:
                raise ValueError("incomplete football league")
            m=[r["primary"]for r in docs]
            summary=dict(games=len(m),summary=summarize(m),bootstrap=bootstrap(m),
                    perGame=distribution([r["recall"]for r in m if r["recall"]is not None]),
                    counts=counter(r["counts"]for r in docs),aliasMatches=sum(r["aliasMatches"]for r in docs),
                    byTolerance={k:summarize([r["byTolerance"][str(k)]for r in docs])for k in (.3,.6,1.,3.)},
                    errors=describe([e for r in docs for e in r["releaseErrors"]]),
                    recallBy=grouped_recall([r["recallBy"]for r in docs]))
            if "recovery"in docs[0]:
                summary["recovery"]=summarize([r["recovery"]for r in docs])
            if league=="metrica":
                summary["reception"]=docs[0]["reception"]
            if league=="dfl":
                summary["kickoff"]=summarize([r["kickoffOnly"] for r in docs])
                summary["offsets"]=[offset for d in docs for offset in d["reference"]["summary"]["kickoffOffsets"]]
            if hz in (5,10):
                detail=docs if hz==10 else entries("board5/"+tag,SIZES[league])
                if [r["primary"]for r in detail]!=m:
                    raise ValueError((tag,"board input mismatch"))
                summary["ledger"]=summarize([r["ledger"]for r in detail])
                summary["length"]=describe([d for r in detail for d in r["lengthErrors"]])
                analysis=entries("sensitivity/"+tag,SIZES[league])
                controls[tag]={k:dict(radius=analysis[0][k]["radius"],owner=sum(q[k]["owner"]for q in analysis),
                           **summarize([q[k]for q in analysis])) for k in ("native","diagnostic")}
                if controls[tag]["native"]["tp"]!=summary["summary"]["tp"]:
                    raise ValueError("control differs from application")
                if league=="skill":
                    for field in ("wing","wingInside","wingPair","wingRunnerOnly","line","regainInFive"):
                        summary[field]=summarize([r[field]for r in detail])
                        if field in ("line","regainInFive"):
                            summary[field].update(pooled([r[field] for r in detail],("n","tn")))
                    summary.update(pooled(detail,("lineKnown","lineMatched","linePositive","lineCalls",
                                            "lineTypeFound","lineTypeN","wingCarrierMissing")))
                    summary["transition"]=counter(r["transitionCounts"]for r in detail)
                    summary["wingBy"]=grouped_recall([{"types":r["wingReference"]}for r in detail])["types"]
                    summary["bypass"]=describe([d for r in detail for d in r["bypassErrors"]])
                    summary["confirmedLine"]=ratio(summary["line"]["tp"],summary["linePositive"])
            records[tag]=summary
            for doc in docs:
                item={k:doc[k]for k in ("key","title","rate","visible","source","primary","byTolerance","counts","release")}
                item.update(tag=tag)
                if hz!=25:
                    tactical=next(r for r in detail if r["key"]==doc["key"])
                    item.update({k:tactical[k]for k in ("length","ledger","line","lineKnown","linePositive","wing","recovery")if k in tactical})
                matches.append(item)
    clocks=entries("clock",7)
    halves=[dict(p,key=q["key"])for q in clocks for p in q["halves"]]
    alignment={k:summarize([h[k]for h in halves])for k in ("raw","calibrated")}
    alignment.update(improved=sum(h["calibrated"]["tp"]>h["raw"]["tp"]for h in halves),
                   worse=sum(h["calibrated"]["tp"]<h["raw"]["tp"]for h in halves),halves=halves)
    meta=[load(BASE/(k+".json"))for k in games()]
    seconds=sum(q["frames"]/q["rate"] for q in meta)
    return dict(frames=sum(q["frames"]for q in meta),games=len(meta),hours=round(seconds/3600,6),
                groups=records,matches=matches,controls=controls,alignment=alignment)


def plans():
    out={}
    for rate in (10,5):
        records=entries("plan-scored/"+str(rate),20)
        tests={k:[r["results"][k]for r in records] for k in ("wide","compact","support","press")}
        def gather(cells):
            c=pooled(cells,("total","answered","sameOwner","equal","sameEqual","tp","tn","fp","fn",
                            "metRef","pendingMet","pendingAdjust"))
            if c["total"]!=c["answered"]+c["pendingMet"]+c["pendingAdjust"] or c["equal"]!=c["tp"]+c["tn"]:
                raise ValueError("plan accounting mismatch")
            return dict(**c,coverage=ratio(c["answered"],c["total"]),agree=ratio(c["equal"],c["answered"]),
                        confirmed=ratio(c["tp"],c["tp"]+c["fp"]),adjustment=ratio(c["tn"],c["tn"]+c["fn"]),
                        audited=ratio(c["equal"],c["total"]))
        tables={}
        for name,rows in tests.items():
            curr={k:gather([r[k]for r in rows])for k in ("observed","full")}
            curr.update(paired=counter(q["paired"]for q in rows),byCount={k:gather([r["byCount"][k]for r in rows])
                                  for k in ("0-5","6-7","8-9","10")})
            if name=="compact":
                curr["guarded"]=gather([r["guarded"]for r in rows])
            tables[name]=curr
        out[str(rate)]=dict(tables=tables,reference=counter(q["reference"]for q in records),
                    **pooled(records,("seconds","controlledObservedChanges","controlledFullChanges")))
    return out


def shapes():
    a=entries("shapes",28)
    source1=[r for r in a if r["source"]=="skill"]
    endpoints=[x for r in source1 for x in r["tests"]]
    bins={}
    for k,items in by(endpoints,"bucket").items():
        bins[k]=dict(width=describe([r["dw"]for r in items]),depth=describe([r["dd"]for r in items]))
    blocks={}
    for kind in ("blocksFull","blocksObserved"):
        t=[q[kind]for q in source1]
        b=pooled(t,("calls","included","agreed","eligible","covered","anyAgreement"))
        b.update(matrix={name:counter([r["matrix"][name]for r in t])for name in ("high","mid","low")},
                 agreement=ratio(b["agreed"],b["included"]),coverage=ratio(b["covered"],b["eligible"]))
        blocks[kind]=b
    registered=[dict(item,key=q["key"],title=q["title"])for q in a for item in q.get("registration",[])]
    return dict(phases=sum(q["phases"]for q in source1),shared=len(endpoints),bins=bins,**blocks,
                excluded=counter(q["excluded"]for q in source1),published=pooled([q["external"]for q in source1],("close","n")),
                lineups=registered,styles=counter(q["observed"]["unique"]for q in source1))


def choices():
    out={}
    for tag in [f"{k}-{s}"for k in DEFS for s in DEFS[k] if not s.startswith("25-")]:
        docs=entries("choices/"+tag,SIZES[tag.split("-")[0]])
        result={}
        for timing in ("live","earlier"):
            table={}
            arm=[q[timing]for q in docs]
            for field in ("all","successful"):
                choices=[r[field]for r in arm]
                totals=pooled(choices,("attempts","targetKnown","available","included","choices"))
                totals.update(states=counter(s["states"]for s in choices),
                              coverage=ratio(totals["available"],totals["targetKnown"]))
                for key in ("rank","nearest","forward"):
                    totals[key]={}
                    for n in ("1","3"):
                        hits=sum(c[key][n]["hits"]for c in choices)
                        totals[key][n]=dict(hits=hits,conditional=ratio(hits,totals["available"]),
                                              all=ratio(hits,totals["targetKnown"]))
                table[field]=totals
            def outcomes(name):
                rows=counter(q["byStatus"].get(name,{})for q in arm)
                counts=sum(rows.values())
                return dict(**rows,n=counts,completed=ratio(rows.get("successful",0),counts))
            table["outcomes"]={k:outcomes(k)for k in ("space","closing","tight","blocked","unknown")}
            if tag.startswith("skill-"):
                table["supplier"]={k:summarize([q["supplier"][k]for q in arm])for k in ("space","top3","all")}
                table["supplier"].update(lists=counter(q["supplier"]["lists"]for q in arm))
            result[timing]=table
        if tag.startswith("skill-"):
            result["risk"]=load(OUT/f"risk/{tag}.json")
        out[tag]=result
    return out



def snapshots_report():
    complete=load(OUT/"snapshot-completion.json")
    omitted=complete["excluded"]
    if len(complete["included"])+len(omitted)!=complete["checked"] or complete["checked"]!=426:
        raise ValueError("snapshot manifest")
    docs=[load(OUT/"snapshots"/f"{key}.json")for key in complete["included"]]
    if any(d["revision"]!=complete["revision"] for d in docs):
        raise ValueError("snapshot version")
    def section(group,kind):
        rows=[r[kind]for r in group]
        t=collections.Counter(counter(rows))
        if not t["joint"]<=t["near"]<=t["able"]<=t["n"]:
            raise ValueError("invalid joint comparison")
        def rule(k):
            results=[rates(row.get(k+"Under",0),row.get(k,0),row.get("checkedPress",0))for row in rows]
            return dict(**summarize(results),bootstrap=bootstrap(results))
        def outcome(k):
            return dict(n=t.get(k,0),completed=t.get(k+"-complete",0),
                        under=t.get(k+"-pressure",0),completion=ratio(t.get(k+"-complete",0),t.get(k,0)))
        table={k:outcome(k)for k in ("press-met","press-adjust","support-met","support-adjust")}
        return dict(total=t["n"],pressure=t["pressure"],able=t["able"],base=ratio(t["checkedPress"],t["able"]),
                    reference=t["checkedPress"],joint=rule("joint"),near=rule("near"),outcome=table)
    groups={}
    for title,group in sorted(by(docs,"group").items()):
        q=section(group,"all")
        groups[title]=dict(games=len(group),contributing=sum(bool(r["all"]["n"])for r in group),total=q["total"],
                        plain=sum(r["summary"]["plain"]for r in group),reference=q["reference"],
                        able=q["able"],joint={k:v for k,v in q["joint"].items()if k!="bootstrap"})
    source=counter(r["summary"]for r in docs)
    if source["plain"]!=source["passes"]-source["otherTypes"] or source["assessed"]!=sum(r["all"]["n"]for r in docs):
        raise ValueError("snapshot counts")
    return dict(source=source,included=len(docs),contributing=sum(bool(r["all"]["n"])for r in docs),
                noUsable=sum(not r["all"]["n"]for r in docs),excluded=omitted,leagues=groups,
                **{k:section(docs,k)for k in ("all","regular","completeCircle")})


def basketball():
    results={}
    for hz in (25,10):
        docs=entries("nba-"+str(hz),345)
        allrows=[r for d in docs for r in d["tests"]]
        if len({r["key"]for r in allrows})!=345 or len({r["window"]for r in allrows})!=462 or len(allrows)!=462:
            raise ValueError("NBA windows")
        stats=pooled(allrows,("absent","stamps","labels","common","repeated","complete","conflicts","rounded","kickout"))
        stats["maxRound"]=max(r["maxRound"] for r in allrows)
        stats["events"]=counter(r["counts"]for r in allrows)
        if stats["absent"] or stats["conflicts"] or hz==25 and stats["labels"]!=stats["common"]:
            raise ValueError("incomplete NBA replay")
        fields=("transfer","drive","owner")
        def rates_for(tests):
            return {k:summarize([r[k]for r in tests])for k in fields}
        study={k:dict(n=len(g),games=len(by(g,"key")),**rates_for(g)) for k,g in by(allrows,"selection").items()}
        clocks={k:summarize([r["byTolerance"][k]for r in allrows])for k in ("0.3","0.6","1.0")}
        if rates_for(allrows)!=rates_for(docs) or clocks["0.6"]!=rates_for(docs)["transfer"]:
            raise ValueError("NBA counts")
        results[str(hz)]=dict(hz=hz,games=len(docs),windows=len(allrows),**stats,**rates_for(docs),study=study,
              byTolerance=clocks,bootstrap={k:bootstrap([r[k]for r in docs])for k in fields})
    return results


def defence():
    details = entries("defence", 20)
    views = counter(d["visible"] for d in details)
    if any(set(d["variants"]) != set(details[0]["variants"]) for d in details):
        raise ValueError("different defence tasks")
    groups = {}
    for name in details[0]["variants"]:
        rows = [d["variants"][name] for d in details]
        forced = ("newTeam", "newPlayer", "priorPlayer", "allContacts", "exact", "nearby", "defender",
                  "early", "linked", "counter", "counterNear")
        group = pooled(rows, ("events", "ledger", "resolved", "engagements", "callsPerLoss"))
        group.update({k: summarize([d[k] for d in rows]) for k in forced})
        group["roles"] = {k: counter(d["byRole"][k] for d in rows) for k in ("pressure", "support")}
        group["starts"] = {k: counter(d["startType"][k] for d in rows) for k in ("recovery", "pass_interception")}
        group["kinds"] = counter(d["kinds"] for d in rows)
        group["interval"] = bootstrap([r["exact"] for r in rows])
        group["contributing"] = sum(r["exact"]["pred"] > 0 for r in rows)
        if (group["counter"]["ref"] != views["n"] or group["engagements"] != group["exact"]["ref"]
                or sum(group["kinds"].values()) != group["exact"]["tp"]
                or group["newTeam"]["tp"] < group["newPlayer"]["tp"]
                or any(group["exact"][k] != sum(r[k] for r in group["roles"].values()) for k in ("tp", "pred"))):
            raise ValueError("defender matches not reconciled")
        groups[name] = group
    return dict(visible=views, groups=groups)


def season_lines():
    years = entries("yearbook", 4)
    rules = entries("kbo-rules", 4)
    if [d["year"] for d in years] != [2023, 2024, 2025, 2026]:
        raise ValueError("yearbook incomplete")
    for d, r in zip(years, rules, strict=True):
        if d["year"] != r["year"]:
            raise ValueError("wrong rule year")
        for role in ("batters", "pitchers"):
            data = d[role]
            check = data["rules"] = r[role]
            if not (data["active"] == data["held"] + data["eligible"]
                    and 0 <= data["exact"] <= data["complete"] <= data["present"] <= data["eligible"]
                    and check["before"] == data["exact"]
                    and check["after"] == check["before"] + check["gained"] - check["lost"]):
                raise ValueError(("inconsistent yearbook", role, d["year"]))
    results = dict(years=years)
    for role in ("batters", "pitchers"):
        parts = [d[role] for d in years]
        summary = pooled(parts, ("active", "held", "eligible", "complete", "present", "inactive", "extraIDs", "exact"))
        summary["fields"] = {}
        for name in parts[0]["fields"]:
            rows = [p["fields"][name] for p in parts]
            field = pooled(rows, ("known", "exact", "lower", "higher", "absolute"))
            if field["known"] != field["exact"] + field["lower"] + field["higher"]:
                raise ValueError("unaccounted player records")
            field["maximum"] = max((q["maximum"] for q in rows if q["known"]), default=None)
            summary["fields"][name] = field
        summary["agreement"] = pooled([q["agreement"] for q in parts if q["agreement"]],
                                      ("primary", "second", "shared", "exact"))
        summary["rules"] = pooled([p["rules"] for p in parts],
                                  ("changes", "affected", "accepted", "before", "after", "gained", "lost"))
        summary["rules"]["remaining"] = counter(q["rules"]["remaining"] for q in parts)
        results[role] = summary
    return results


def baseball():
    raw=entries("kbo",4)
    if sorted(d["year"]for d in raw)!=[2023,2024,2025,2026]:
        raise ValueError("wrong seasons")
    held=[]
    seasons=[]
    for d in raw:
        if d["matched"]!=len(d["rows"]) or d["listed"]!=len(d["rows"])+len(d["excluded"]):
            raise ValueError("season counts")
        for e in d["excluded"]:
            if e["final"]!=e["external"]:
                raise ValueError("discrepancy in held games")
            held.append(dict(key=e["id"][:-4],reason=e["reason"],year=d["year"],score=e["external"]))
        for flag,field in (("scoreOK","score"),("winnerOK","winner")):
            if sum(r[flag]for r in d["rows"])!=d[field]:
                raise ValueError(f"season {field}")
        ties=sum(r["score"][0]==r["score"][1]for r in d["rows"])
        seasons.append({k:v for k,v in d.items() if k not in ("rows","countDifferences","excluded")})
        seasons[-1].update(unconverted=len(d["excluded"]),differences=len(d["countDifferences"]),ties=ties)
    totals=pooled(seasons,("listed","nonFinal","matched","unconverted","rawRows","rawMatch","score","winner","differences","ties"))
    totals.update(counts=counter(d["counts"]for d in seasons),importRate=ratio(totals["matched"],totals["listed"]),
                  validated=ratio(totals["score"],totals["listed"]))
    pitch=entries("pitch",3)
    dset={d["split"]:dict({k:v for k,v in d.items()if k!="tests"},
            coverage=ratio(d["eligible"],d["total"]),anyRate=ratio(d["anyHits"],d["eligible"]),
            overall=ratio(d["tp"],d["total"]),sources=len(by(d["tests"],"seq")))for d in pitch}
    return dict(archive=totals,players=season_lines(),held=held,seasons=seasons,pitch=dset)


def photo_ball():
    docs=entries("soccer-stills",396)
    empty=[d for d in docs if not d["app"]["ref"]]
    modes={}
    for k in ("app","expert","candidates"):
        game=[r[k]for r in docs]
        a=pooled(game,("smallHits","smallRef","hitImage","anyCall"))
        a.update(summarize(game))
        a.update(empty=len(empty),absentCalls=sum(r[k]["anyCall"]for r in empty),
                 smallRecall=ratio(a["smallHits"],a["smallRef"]),
                 largeRecall=ratio(a["tp"]-a["smallHits"],a["ref"]-a["smallRef"]))
        modes[k]=a
    return dict(total=len(docs),state=dict(collections.Counter(r["state"]for r in docs)),**modes)


def video_group(docs,aux=None):
    teamtrack="team"in docs[0]
    stats={k:summarize([r[k]for r in docs]) for k in ("player","id")}
    stats.update(clips=len(docs),samples=sum(d["samples"]for d in docs),frames=sum(d["n"]for d in docs),
                 states=counter(d["status"]for d in docs),identity=pooled([r["identity"]for r in docs],("changes","ids","matched")))
    if sum(stats["states"].values())!=stats["samples"]or stats["id"]["tp"]!=stats["identity"]["matched"]:
        raise ValueError("track coverage")
    if teamtrack:
        stats.update({k:summarize([r[k]for r in docs])for k in ("ball","ballIncludingUnlabelled","measured")})
        known=stats["ball"]["ref"]
        unlabelled=sum(r["unlabelled"]for r in docs)
        t=pooled([r["team"]for r in docs],("unknown","correct"))
        player=stats["player"]
        mapped=player["tp"]-t["unknown"]
        stats.update(team=dict(**t,assigned=mapped,accuracy=ratio(t["correct"],player["tp"]),precision=ratio(t["correct"],mapped)),
                     unlabelledCalls=unlabelled,unknown=stats["samples"]-known)
        if aux:
            layers=[aux[d["key"]]for d in docs]
            metrics=pooled(layers,("known","hits","truthInside","pred","inside","wrongInside","within12","within24"))
            if metrics["known"]!=known or metrics["hits"]!=stats["ball"]["tp"]or metrics["pred"]!=stats["ball"]["pred"]:
                raise ValueError("ball denominator discrepancy")
            metrics.update(sources=counter(r["sources"]for r in layers),timing=counter(r["timing"]for r in layers))
            stats.update(audit=metrics)
        stats.update(mirror=pooled([r["mirror"]for r in docs],("reconciled","missingInMirror")),
                     maxDiff=max(r["mirror"]["maxDiff"]for r in docs))
    else:
        sets=by(docs,"source")
        stats.update(sources=len(sets),tracks=sum(d["tracks"]for d in docs),boxes=sum(d["total"]for d in docs),
                     sourceMetrics={key:dict(clips=len(g),player=summarize([q["player"]for q in g]),id=summarize([q["id"]for q in g]))for key,g in sets.items()})
    return stats


def footage(tag,expected):
    docs=entries(tag,expected)
    aux={r["key"]:r for r in entries("ball-view") if r["group"]==tag}
    view={k:video_group(g,aux)for k,g in by(docs,"view").items()}
    return dict(**video_group(docs,aux),views=view)



def pro_ball(mode,clock):
    docs=entries(f"proball-{mode}-{clock}",10)
    tests=[r for d in docs for r in d["tests"]]
    if {d["mode"]for d in docs}!={mode} or {d["assumed"]for d in docs}!={clock}:
        raise ValueError("wrong ball mode")
    a=pooled(docs,("samples","hidden","hiddenCalls","multi"))
    a.update(image=summarize([r["image"]for r in docs]),object=summarize([r["object"]for r in docs]),
             clips=len(docs),state=counter(r["state"]for r in docs),hiddenRate=ratio(a["hiddenCalls"],a["hidden"]))
    if a["image"]["ref"]+a["hidden"]!=len(tests) or a["samples"]!=len(tests):
        raise ValueError("denominators")
    if not clock and (len(tests),a["image"]["ref"],a["object"]["ref"])!=(1450,884,924):
        raise ValueError("frame list")
    def box_group(samples):
        return rates(sum(r["hit"]for r in samples),sum(r["call"]for r in samples),len(samples))
    a.update(one=box_group([r for r in tests if r["n"]==1]),many=box_group([r for r in tests if r["n"]>1]),
             size={k:box_group([r for r in tests if r["n"]==1 and lower<=r["size"]<upper])
                   for k,lower,upper in (("lt10",0,10),("10-19",10,20),("20+",20,1e6))},
             methods=dict(collections.Counter(r["method"]for r in tests if r["call"])))
    return a


def tennis_group(docs):
    tests=[r for d in docs for r in d["tests"]]
    a=pooled(docs,("frames","labels","covered","hidden","hiddenCalls"))
    if a["labels"]!=a["covered"]or len(tests)!=a["covered"]:
        raise ValueError("partial replay")
    a.update(summarize(docs))
    if a["tp"]!=sum(r["match"]for r in tests) or a["pred"]!=sum(r["call"]for r in tests)or a["ref"]!=a["labels"]-a["hidden"]:
        raise ValueError("ball metrics")
    a.update(clips=len(docs),hiddenRate=ratio(a["hiddenCalls"],a["hidden"]),residual=max(d["residual"]for d in docs),
             visibleOnly=ratio(a["tp"],a["pred"]-a["hiddenCalls"]),
             meanRecall=distribution([r["recall"] for r in docs if r["recall"] is not None]),
             hitError=describe([r["err"]for r in tests if r["match"]]),
             error=describe([r["err"]for r in tests if r["err"] is not None]),
             seconds=round(sum(r["frames"]/r["fps"]for r in docs),3),
             thresholds={str(k):summarize([r["thresholds"][str(k)]for r in docs])for k in (6,12,24)},
             status=counter(r["state"]for r in docs))
    a.update(methods={str(k):dict(calls=len(g),hits=sum(r["match"]for r in g),hidden=sum(not r["v"]for r in g))
                      for k,g in by([r for r in tests if r["call"]],"source").items()},
             byZone={str(k):rates(sum(t["match"]for t in g),sum(t["call"]for t in g),len(g))for k,g in
                     by([r for r in tests if r["v"]],"zone").items()})
    return a


def racket():
    docs=entries("rv-auto",401)
    from racket_info import metadata
    info = metadata()
    if {q["id"] for q in docs} != set(info):
        raise ValueError("incomplete unseen manifest")
    for row in docs:
        ref = info[row["id"]]
        if row["frames"] != ref["n"] or abs(row["fps"] - ref["fps"]) > .001:
            raise ValueError("tennis recording does not match provider metadata")
        row["split"] = ref["split"]
    group=tennis_group(docs)
    if (group["covered"],group["hidden"])!=(20044,1361):
        raise ValueError("label accounting")
    group.update(fps={str(k):tennis_group(rows)for k,rows in by(docs,"fps").items()},
                 split={k:tennis_group(rows) for k,rows in by(docs,"split").items()})
    if {k:v["clips"] for k,v in group["split"].items()} != {"train":350,"val":29,"test":22}:
        raise ValueError("tennis group changed")
    return group


def tennis_strokes():
    docs=entries("tennis-strokes",432)
    def table(rows):
        stats=pooled(rows,("frames","play","players","balls","contacts","reported","timed","side"))
        stats.update(clips=len(rows),rallies=len(by(rows,"rally")),games=len(by(rows,"game")),recall=ratio(stats["side"],len(rows)))
        return stats
    summary=table(docs)
    if (summary["rallies"],summary["games"],summary["frames"])!=(365,9,10913):
        raise ValueError("stroke sample")
    labels={k:table(v)for k,v in by(docs,"label").items()}
    detail={k:table(v)for k,v in by(docs,"game").items()}
    if len(labels)!=4 or any(x["clips"]!=108 for x in labels.values()):
        raise ValueError("unbalanced sample")
    return dict(**summary,labels=labels,perMatch=detail)


def deep(mode):
    docs=entries("deepsport-"+mode,37)
    rows=[r for d in docs for r in d["tests"]]
    def score(group,d):
        hit=sum(r["visible"]and r["pred"] and r["err"]<=d for r in group)
        return rates(hit,sum(r["pred"]for r in group),sum(r["visible"]for r in group))
    hidden=[r for r in rows if not r["visible"]]
    shown=[r for r in rows if r["visible"]]
    if len(shown)!=320 or len(hidden)!=44:
        raise ValueError("deep visibility")
    mask=[r for r in shown if r["mask"]]
    calls=sum(r["pred"]for r in hidden)
    return dict(mode=mode,images=len(rows)*2,games=len(docs),annotated=len(rows),visible=len(shown),hidden=len(hidden),
            hiddenCalls=calls,hiddenRate=ratio(calls,len(hidden)),**score(rows,12),
            status=dict(collections.Counter(r["status"]for r in rows)),
            thresholds={str(d):score(rows,d)for d in (6,12,24)},
            byWidth={str(k):score(g,12)for k,g in by(rows,"width").items()},
            maskValidation=dict(n=len(mask),aligned=sum(r["aligned"]for r in mask),
                        centroid=describe([r["centroid"]for r in mask]),
                        insideBox=sum(r["boxHit"]for r in mask),subset=score(mask,12)),
            methods=dict(collections.Counter(r["source"]for r in rows if r["pred"])))



def continuity(tag):
    source=entries(tag)
    docs=entries("stability/"+tag,len(source))
    if {r["key"]for r in source}!={r["key"]for r in docs}:
        raise ValueError("stability manifest")
    def section(f):
        totals={}
        for seconds in ("0.5","1","2","5"):
            cells=[d["windows"][seconds]for d in f]
            a=pooled(cells,("eligible","first","both","same","allHit","continuous","recovered","switched","dropped","halfHit"))
            if (a["switched"]+a["same"]!=a["both"] or a["dropped"]+a["both"]!=a["first"]
                    or a["continuous"]+a["recovered"]!=a["same"] or a["continuous"]>a["allHit"]
                    or not a["continuous"]<=a["halfHit"]<=a["same"]):
                raise ValueError("temporal accounting")
            totals[seconds]={**a,"maxDelta":max(c["maxDelta"]for c in cells),
                              "kept":ratio(a["continuous"],a["eligible"]),"retained":ratio(a["continuous"],a["first"]),
                              "atHalf":ratio(a["halfHit"],a["eligible"]),
                              "endpoints":ratio(a["same"],a["eligible"]),"lost":ratio(a["dropped"],a["first"])}
        return totals
    return dict(group=section(docs),view={k:section(rows)for k,rows in by(docs,"view").items()if k})


def deep_pairs():
    """Recover paired camera IDs from timestamped predictions, not aggregate deltas."""
    import math
    from deep import SHA
    from score_candidates import paired, summarize_pairs
    stamps = set()
    grouped = collections.defaultdict(list)
    for q in load(CACHE/"instant-reference.json"):
        t, idx = q["stamp"], q["camera"]
        if (t, idx) in stamps:
            raise ValueError("duplicate camera")
        stamps.add((t,idx))
        def prediction(mode):
            obs = load(CACHE/("deepsport-"+mode)/(str(t)+".json"))
            if (obs["stamp"],obs["source"]) != (t,SHA):
                raise ValueError("wrong camera")
            view = obs["views"][idx]
            if (view["w"],view["h"]) != (q["w"],q["h"]):
                raise ValueError("different camera image")
            b=view["ball"]
            called=b is not None
            hit=q["visible"] and called and math.hypot(q["u"]-b["u"]*view["w"],q["v"]-b["v"]*view["h"]) <= 12
            return dict(i=(t,idx),n=int(q["visible"]),call=called,hit=hit)
        grouped[q["game"]].append((prediction("auto"), prediction("detail")))
    rows = [summarize_pairs([paired(seq)]) for seq in grouped.values()]
    summary = summarize_pairs(paired(seq) for seq in grouped.values())
    if len(rows)!=37 or summary["all"]!=364:
        raise ValueError("basketball comparison")
    summary.update(better=sum(s["gained"]>s["lost"] for s in rows),
                   worse=sum(s["gained"]<s["lost"] for s in rows),
                   equal=sum(s["gained"]==s["lost"] for s in rows))
    return summary
