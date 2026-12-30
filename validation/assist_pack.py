"""Reconcile season results and make aggregate evidence tables for the offline review."""
from __future__ import annotations

from collections import Counter,defaultdict
from itertools import chain
import numpy as np

import assist_play as play
import assist_tracks as tracks
import assist_score as score
import assist_refs as refs
import assist_parity
from assist_tracks import require
from common import CACHE,HERE,OUT,file_hash,guard,load,save
from court_uncertainty import GameDraws, REPETITIONS

TAG="assist-report"
REPORT=OUT/TAG/"season.json"
TABLES=CACHE/TAG
FILES=("nba-season","nba-helpers","nba-options")
RANKING=("first","two","near","open","forward","flip","rank")
EVENTS=("pass","change","gap","drive","screen","roll","switch","givego","extra","break","kickout","reversal","pop")
REASONS=("pass","cut","late","change","gap","nohistory","unobserved","reused")
FIELDS=("goals","timed","edge","spread","held","tied","both","linked","same","senderRight","target","pair",
        "placeboBase","trueCommon","placeboHits","decision","early","observedControl","controlledHit",
        "common","earlyHit","lateHit",
        *("reason_"+r for r in REASONS),*(z+"_"+k for z in ("early","decision")for k in RANKING))


def version():
    return guard(TAG,[HERE/f for f in ("assist_pack.py","court_uncertainty.py")])


def numeric(rows,fields=()):
    c=Counter({k:0 for k in fields})
    for row in rows:c.update(row)
    return dict(c)


def brief(x):
    items=np.asarray(list(x))
    if not len(items):return None
    return dict(n=len(items),q=np.round(np.percentile(items,[10,25,50,75,90]),4).tolist(),
                mean=round(float(items.mean()),6))


def season():
    v=refs.version()
    summary=load(OUT/(refs.TAG+".json"))
    by_game=[]
    for path in sorted((OUT/refs.TAG).glob("*.json")):
        row=refs.read(path.stem,v)
        c=row["counts"]
        home,away=row["periods"][-1]["score"]
        require(c["equal"]==sum(g["equal"]for g in row["periods"]) and
                c["assisted"]==sum(x["helper"]>0 for x in row["goals"]) and
                c["fgm"]==sum(x["success"]for x in row["goals"]) and
                home+away==c["fgm"]*2+c["threeMade"]+c["ftm"],"rebuilt score "+row["key"])
        by_game.append(dict(game=row["key"],paired=row["tracked"],home=home,away=away,**c))
    require(v==summary["code"] and len(by_game)==summary["games"] and
            {q["game"]for q in by_game if q["paired"]}==set(tracks.games()),"season membership")
    for label,subset in (("all",by_game),("overlap",[r for r in by_game if r["paired"]])):
        for field,n in summary[label].items():
            require(sum(r.get(field,0)for r in subset)==n,"season total "+field)
    return summary,by_game


def read_all():
    vt,vl,vr,code=tracks.version(),refs.version(),play.version(),score.version()
    groups={hz:[]for hz in play.RATES}
    expected=tracks.games()
    for key in expected:
        meta=load(tracks.report(key))
        require(meta["key"]==key and meta["code"]==vt,"timeline not pinned")
        for hz in play.RATES:
            row=load(score.target(key,hz))
            require(row["key"]==key and row["hz"]==hz and row["source"]==score.stamps(key,hz,code,vt,vl,vr,meta),
                    "stale team comparison")
            base=row["rules"]["base"]
            for pos,received in (("named",True),("solo",False)):
                wanted=[e for e in row["base"]if bool(e["helper"])==received]
                require(base[pos]==score.tally(wanted),"row tally")
            if hz==25:
                require(row["frames"]==meta["details"]["usable"],"native coverage")
            else:
                exact=groups[25][-1]
                require([(r["id"],r["anchor"])for r in exact["base"]]==
                        [(r["id"],r["anchor"])for r in row["base"]]and row["frames"]<=exact["frames"],
                        "different scoring populations")
            groups[hz].append(row)
    return groups


def packet_summary(rows):
    counts=numeric([r["input"]for r in rows])
    details=numeric([{k:v for k,v in r["tracking"].items()if k not in ("begin","end","quarters")}for r in rows])
    require(counts["raw"]==counts["duplicates"]+counts["distinct"] and
            counts["distinct"]==details["usable"]+details["missing"],"input count identity")
    return dict(counts=counts,details=details,
                gamesWithConflict=sum(r["input"].get("conflicted",0)>0 for r in rows),
                fewerPeriods=sum(len(r["tracking"]["quarters"])<r["labels"]["closed"]for r in rows),
                periods=sum(len(r["periods"])for r in rows),
                unknownDirection=sum(not p["sign"]for r in rows for p in r["periods"]),
                weakDirection=sum(abs(p["diff"])<1 for r in rows for p in r["periods"]),
                packets=Counter(a["packet"]for r in rows for a in r["base"]))


def simple(r):
    n=Counter(r["rules"]["base"]["named"])
    s=Counter(r["rules"]["base"]["solo"])
    return dict(named=n["goals"],pair=n["pair"],found=n["linked"],solo=s["goals"],candidates=s["linked"],
                first=n["decision_first"],choices=n["decision"],target=n["target"])


def group_summary(rows):
    return dict(games=len(rows),**numeric([simple(r)for r in rows]))


def comparison(rows,reference,draws):
    def measure(top,bottom="goals",rule="base",w="named",source=rows):
        for r in source:
            c=r["rules"][rule][w]
            yield c.get(top,0),c.get(bottom,0)
    def offset(k):
        return draws.delta(measure("pair",rule=k),measure("pair"))
    def preference(k):
        return draws.delta(measure("decision_first","decision"),measure("decision_"+k,"decision"))
    return dict(pair=draws.rate(measure("pair")),first=draws.rate(measure("decision_first","decision")),
                solo=draws.rate(measure("linked",w="solo")),placebo=draws.delta(measure("trueCommon","placeboBase"),
                measure("placeboHits","placeboBase")),speed=draws.delta(measure("pair"),measure("pair",source=reference)),
                time={k:offset(k)for k in score.RULES if k!="base"},
                prior=draws.delta(measure("lateHit","common"),measure("earlyHit","common")),
                preference={k:preference(k)for k in ("near","open","forward","flip")})


def split_samples(all_rows):
    def label(q):
        a=q["anchor"]
        return ("missing"if not a else"edge"if a["edge"]else
                "stopped"if a["stopped"]or a["spread"]>=250 else"clean")
    def size(e):
        return ("under3"if e["span"]<3000 else"under6"if e["span"]<6000 else"long")
    def space(e):
        v=e.get("pressure")
        return "no"if v is None else("tight"if v<1500 else"medium"if v<3000 else"open")
    keys={"location":label,"points":lambda q:str(q["size"]),"side":lambda q:str(q["side"]),
          "quarter":lambda q:str(min(5,q["quarter"])),"packet":lambda q:q["packet"],
          "range":size,"mark":space}
    result={}
    for name,fn in keys.items():
        choices=defaultdict(list)
        for q in all_rows:
            if not q["helper"] or (name in ("range","mark") and not q.get("pair")):continue
            choices[fn(q)].append(q)
        result[name]={k:numeric([score.tally(items)],FIELDS)for k,items in sorted(choices.items())}
    return result


def role_rows(rows):
    by_role=defaultdict(list)
    seen=defaultdict(set)
    for row in rows:
        for e in row["base"]:
            if not e["helper"]: continue
            for role in ("helper","actor"):
                token=(role,e[role])
                by_role[token].append(e)
                seen[token].add(row["key"])
    out=[]
    ids={v:i for i,v in enumerate(sorted({p[1]for p in by_role}),1)}
    for role,player in sorted(by_role):
        events=by_role[(role,player)]
        c=Counter(score.tally(events))
        out.append(dict(hz=rows[0]["hz"],role=role,tag=f"P{ids[player]:03d}",games=len(seen[(role,player)]),
                        **{field:c[field]for field in ("goals","timed","linked","target","pair","decision",
                           "decision_first","decision_two","decision_near","decision_open","decision_forward")}))
    for role in ("helper","actor"):
        population=[r for r in out if r["role"]==role]
        require(sum(r["goals"]for r in population)==sum(q["labels"]["assisted"]for q in rows),
                "role categories")
    return out


def mode(rows,reference,draws,role):
    all_rows=list(chain.from_iterable(r["base"]for r in rows))
    named=[q for q in all_rows if q["helper"]]
    pairs=[q for q in named if q.get("pair")]
    rules={s:{k:numeric([r["rules"][s][k]for r in rows],FIELDS)for k in ("named","solo")}for s in score.RULES}
    main=rules["base"]["named"]
    require(len(pairs)==main["pair"]and len(named)==main["goals"],"pass pair count")
    counts=dict(frames=sum(r["frames"]for r in rows),contacts=sum(r["contacts"]for r in rows),
                controls=sum(r["controls"]for r in rows),events=numeric([r["events"]for r in rows],EVENTS))
    groups={g:group_summary([r for r in rows if r["plos"]==(g=="common")])for g in ("common","more")}
    require(groups["common"]["games"]==345 and groups["more"]["games"]==286,"PLOS overlap")
    return dict(counts=counts,rules=rules,uncertain=comparison(rows,reference,draws),groups=groups,
                players=role,parts=split_samples(named),lag=brief(q["lag"]for q in pairs),
                confirmed=brief(q["knownBy"]for q in pairs),matches=brief(q["span"]for q in pairs),
                across=brief(simple(r)["pair"]/simple(r)["named"]for r in rows if simple(r)["named"]))


def export(rows):
    for r in rows:
        c=r["rules"]["base"]
        extra={}
        for test,both in r["rules"].items():
            if test!="base":
                extra.update({test+"_"+k:both["named"].get(k,0)for k in ("timed","linked","pair")})
                extra[test+"_solo"]=both["solo"].get("linked",0)
        yield dict(game=r["key"],plos=r["plos"],hz=r["hz"],frames=r["frames"],controls=r["controls"],
                   contact=r["contacts"],passes=r["events"].get("pass",0),
                   original=r["input"]["raw"],distinct=r["input"]["distinct"],conflict=r["input"].get("conflicted",0),
                   complete=r["tracking"]["complete"],gaps=r["tracking"]["gaps"],
                   liveMs=r["tracking"]["liveMs"],**{k:c["named"].get(k,0)for k in FIELDS},
                   **{"solo_"+k:c["solo"].get(k,0)for k in ("goals","timed","linked","same","target")},
                   **extra)


def run():
    code=version()
    info,table=season()
    groups=read_all()
    main=groups[25]
    coverage=packet_summary(main)
    validate=load(OUT/(assist_parity.TAG+".json"))
    require(validate["input"]==tracks.version()and validate["replay"]==play.version(),"transport check")
    parity=dict(cases=len(validate["checks"]),**numeric([{k:r[k]for k in ("frames","controls","contacts","events")}
                                    for r in validate["checks"]]))
    draws=GameDraws(len(main))
    modes={}
    role=[]
    inputs=[]
    for hz,rows in groups.items():
        people=role_rows(rows)
        modes[str(hz)]=mode(rows,main,draws,people)
        require(modes[str(hz)]["rules"]["base"]["named"]["goals"]==info["overlap"]["assisted"],
                "whole-season assist count")
        role.extend(people)
        inputs.extend(export(rows))
        print(hz,group_summary(rows),flush=True)
    sources={}
    for name,entries in zip(FILES,(table,inputs,role),strict=True):
        path=TABLES/(name+".json")
        save(path,entries)
        sources[name]=file_hash(path)
    doc=dict(season=info,coverage=coverage,parity=parity,modes=modes,repetitions=REPETITIONS)
    save(REPORT,dict(source=sources,code=code,content=doc))


def collect():
    payload=load(REPORT)
    require(payload["code"]==version() and payload["content"]["season"]==load(OUT/(refs.TAG+".json")) and
            all(file_hash(TABLES/(k+".json"))==payload["source"][k]for k in FILES),"assist export digest")
    return payload["content"]


def tables():
    return {k+".csv":load(TABLES/(k+".json"))for k in FILES}


if __name__=="__main__":
    run()

