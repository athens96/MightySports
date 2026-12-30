"""Midsummer and postseason video annotation checks. GIFs are performance examples only.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
from statistics import median

from common import ratio
import league_link as link
import league_clock as clocks
import league_film as film
import league_burst as burst
import league_repair as repair
from retro_source import NOTICE,require

TAGS={"league-film":16,"league-burst":16,"league-repair":1,"league-link":1,"league-clock":1}
STYLES=("full","pixel","half","sparse","short","long","trio","wait400","wait800")
PHASES=(1,1,2,5,5,5,5,2,2)
WATCH=("pitch","swing","bunt","contact","inplay","run","throw","repeat")


def total(records,keys):
    return {k:sum(r[k] for r in records) for k in keys}


def evidence(trial,offset):
    events=trial["events"] if trial else []
    valid=[q for q in events if q["used"]]
    shots=[q for q in valid if q["kind"]=="pitch"]
    ids={q["id"] for q in shots}
    shown=[(line[0]+offset,e) for line in (trial["records"] if trial else []) for e in line[-1]
           if e["kind"]=="pitch" and e["id"] in ids and e["used"]]
    timing=[t for t,e in shown if e["points"]]
    require(not shots or shown)
    labels={e["kind"] for e in valid}
    return dict(pitch=int(bool(shots)),extra=max(0,len(shots)-1),
                path=int(any(q["points"] for q in shots)),
                points=sum(q["points"]for q in shots),waited=int(bool(shown) and not shown[0][1]["points"]),
                first=shown[0][0] if shown else None,track=min(timing) if timing else None,
                joined=int(any("learnedBall" in q["signals"] for q in shots)),
                cues=" ".join(sorted(set(s for q in shots for s in q["signals"]))),
                withheld=sum(q["kind"]=="pitch" and not q["used"] for q in events),
                sequence=" ".join(f'{e["kind"]}@{e["ms"]+offset}'for e in valid),
                **{k:int(k in labels)for k in WATCH if k!="pitch"})


def clip_rows(item,loops,repairs):
    name=item["name"]
    base=dict(clip=name,category=name[:-1],active=not name.startswith("neg"),source=item["frames"])
    short={(r["mode"],r["start"]):r for r in item["trials"]}
    if len(short)!=len(film.CONFIG):
        raise ValueError("film views")
    standard=evidence(short["full",0],0)["track"]
    def record(style,s,initial,trial,gate=None,remedy=None):
        mark=evidence(trial,gate["start"] if gate and not remedy else 0)
        count=initial["n"]
        dense=0
        if gate:
            dense=remedy["replay"]["n"] if remedy else trial["n"]
        if remedy and remedy["supplement"]:
            require(mark["pitch"] and not mark["path"])
            mark.update(points=remedy["supplement"],path=1,track=remedy["onset"])
        if gate and not remedy:
            for k in ("first","track"):
                if mark[k] is not None:
                    mark[k]=max(mark[k],gate["at"])
        seen=mark["track"]
        require(mark["path"]==int(mark["points"]>0) and mark["path"]<=mark["pitch"])
        return dict(**base,mode=style,phase=s,initial=count,replayed=dense,input=count+dense,
                    trigger=gate["at"] if gate else None,
                    start=gate["start"] if gate else None,end=gate["end"] if gate else None,
                    repair=int(bool(remedy and remedy["supplement"])),**mark,
                    delta=None if seen is None or standard is None else seen-standard)
    for (mode,phase),r in short.items():
        yield record(mode,phase,r,r)
    for row in loops["points"]:
        span=row["window"]
        track=loops["history"][burst.key(span)] if span else None
        s=row["startPhase"]
        yield record(row["style"],s,short["sparse",s],track,span)
    for row in repairs:
        if row["name"]==name:
            s=row["phase"]
            trial=short["half",s]
            gate=repair.request(trial["records"],item["frames"],row["lag"])
            require(gate==row["gate"])
            require(all(row[k]==v for k,v in repair.decision(trial,row["replay"],gate).items()))
            yield record("wait"+str(row["lag"]),s,trial,trial,gate,row)


def performance(rows):
    work=[]
    for style,expected in zip(STYLES,PHASES,strict=True):
        pool=[q for q in rows if q["mode"]==style]
        trials=[q for q in pool if q["active"]]
        negative=[q for q in pool if not q["active"]]
        require(len(trials)==14*expected and len(negative)==2*expected)
        stable,covered=0,0
        for clip in film.CLIPS:
            parts=[q for q in pool if q["clip"]==clip]
            require(sorted(r["phase"] for r in parts)==list(range(expected)))
            if parts[0]["active"]:
                stable+=int(all(q["path"] for q in parts))
                covered+=int(all(q["pitch"] for q in parts))
        times=[q["delta"] for q in trials if q["delta"] is not None]
        summary=total(pool,("source","initial","input","replayed"))
        work.append(dict(mode=style,phases=expected,positive=len(trials),negative=len(negative),
                false=sum(q["pitch"] for q in negative),stable=stable,covered=covered,
                opened=sum(int(q["trigger"] is not None) for q in pool),
                spare=len(times),lag=median(times) if times else None,
                work=ratio(summary["input"],summary["source"]),**summary,
                **total(trials,("pitch","extra","path","points","repair","joined","waited","withheld"))))
    return work


def aggregate_labels(d,c):
    results=[]
    for way in link.METHODS:
        queries=[r for r in d["search"] if r["method"]==way]
        linked=[q for q in d["links"] if q["method"]==way]
        accepted=sum(q["accepted"] for q in queries)
        require(len(queries)==20 and accepted==len(linked))
        basis=total(linked,("clips","official","edits","same","diff","ambiguous","missing","extra","more"))
        require(basis["same"]+basis["diff"]+basis["ambiguous"]+basis["missing"]==basis["clips"])
        require(basis["same"]+basis["diff"]+basis["more"]+basis["extra"]==basis["official"])
        results.append(dict(method=way,tried=20,matched=accepted,submitted=sum(r["clips"]for r in queries),
                    exact=sum(r["edits"]==0 for r in linked),**basis))
    profile=[]
    for k in link.ARMS:
        records=[r for r in d["activities"] if r["method"]=="day" and r["kind"]==k and r["subset"]=="all"]
        totals=total(records,("pairs","cues","full","positive","labeled","found","same"))
        require(totals["found"]<=totals["positive"]<=totals["cues"] and
                totals["found"]<=totals["labeled"]<=totals["full"])
        profile.append(dict(kind=k,**totals))
    splits=[dict(kind=k,**total([r for r in c["split"] if r["kind"]==k],
                     ("segments","negStart","training","testing","touch","overlap","testMs","allMs")))
            for k in ("short","long")]
    activity=total(c["events"],("annotations","unique","shared","clipOverlap"))
    quiet=total(c["negatives"],("negative","shortOverlap","shortMs","activityOverlap","activityMs"))
    controls=[dict(method=k,**total([r for r in c["virtual"] if r["method"]==k],
               ("query","target","cost","paired","forced","onlyQuery","onlyRecord","aligned","unknown",
                "ties","flagged","placed","walks","affected","mixed")))for k in clocks.VIRTUAL]
    return dict(alignment=results,scores=profile,splits=splits,intervals=activity,quiet=quiet,automatic=controls)


def collect():
    ver=burst.signature()
    repairs=repair.read()
    files=film.paths()
    trials=[]
    for name,f in files.items():
        raw=film.read(name,ver["mode"],f)
        loops=burst.clip(name,ver,raw)
        trials.extend(clip_rows(raw,loops,repairs))
    entries=link.read()
    clock=clocks.read()
    return dict(notice=NOTICE,performance=performance(trials),cases=trials,**entries,**clock,**aggregate_labels(entries,clock))


def tables(d):
    return {f"mlb-{name}.csv":d[tag] for name,tag in [
        ("clips","cases"),("burst","performance"),("game-order","search"),("aligned","links"),
        ("activities","activities"),("overlap","split"),("moments","events"),("quiet","negatives"),
        ("automatic","virtual")]}
