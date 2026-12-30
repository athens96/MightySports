"""Separate selection-conditioned coverage from complete matches and timed pass proxies."""
from __future__ import annotations

from common import summarize, ratio
from matchers import describe
import transfer_score as s
from transfer_training import read as settings

TAG=s.TAG
KEYS=(*s.ext.LEAGUE,*s.ext.METRICA)
ARMS=s.ext.f.ARMS
TASKS=s.training.m.KINDS
GROUPS={"manual":s.labels.REREAD,"sample":s.labels.SAMPLE}


def inputs(rows):
    return dict(frames=sum(d["source"]["frames"]for d in rows),points=sum(d["source"]["points"]for d in rows),
          ready=sum(d["source"]["ready"]for d in rows),probes=sum(d["source"]["probes"]for d in rows),
          votes=sum(d["compared"]for d in rows),replays=sum(d["probes"]for d in rows))


def supporting(rows,keys):
    total={code:sum(rows[k]["results"]["counts"][code]for k in keys)for code in s.TYPES}
    arms={}
    for arm in ARMS:
        runs=[rows[k]["results"]["arms"][arm]["analysis"]for k in keys]
        score={v:summarize([q["scores"][v]for q in runs])for v in s.VARIANTS}
        lag=describe([t for d in runs for t in d["lag"]])
        left=describe([t for d in runs for t in d["left"]])
        if (lag["n"]!=left["n"]or score["inside"]["tp"]!=lag["n"]
                or total["forward"]!=score["inside"]["ref"]or total["forward"]+total["switch"]!=score["wide"]["ref"]
                or total["forward"]+total["switch"]+total["restart"]!=score["restarts"]["ref"]):
            raise ValueError("proxy disagreement")
        arms[arm]=dict(scores=score,lag=lag,left=left)
    return dict(arms=arms,types=total,keys=keys)


def volume(rows):
    span=round(sum(r["results"]["seconds"]for r in rows),4)
    output={}
    for arm in ARMS:
        runs={}
        for task in TASKS:
            sample=[d["results"]["arms"][arm]["volume"][task]for d in rows]
            count=sum(v["n"]for v in sample)
            runs[task]=dict(alerts=count,early=sum(q["first"]for q in sample),home=sum(q["home"]for q in sample),
                            per90=round(5400*count/span,4))
        output[arm]=runs
    return dict(seconds=span,keys=[r["key"]for r in rows],arms=output,**inputs(rows))


def collect():
    rev=s.version()
    docs={k:s.checked(k,rev)for k in s.ext.ALL}
    config=settings()
    calibration={}
    for arm,branches in config["models"].items():
        calibration[arm]={t:{name:q[name]for name in ("columns","cut","calibration","checks")}for t,q in branches.items()}
    cases={k:supporting(docs,v)for k,v in GROUPS.items()}
    for k in s.labels.KEYS:
        cases[k]=supporting(docs,[k])
    files={key:volume([docs[key]])for key in KEYS}
    for name,keys in (("league",s.ext.LEAGUE),("sample",s.ext.METRICA),("all",KEYS)):
        files[name]=volume([docs[k]for k in keys])
    groups={}
    for name in s.ext.clips.GROUPS:
        doc=docs[name]
        scope=doc["results"]
        if scope["length"]!=doc["source"]["clips"] or scope["warnings"]!=scope["arms"]["filled"]["counter"]["warnings"]["n"]:
            raise ValueError("clip count")
        for a in ARMS:
            for k,r in scope["arms"][a].items():
                if r["all"]["n"]!=r["clean"]["n"]+r["warnings"]["n"]:
                    raise ValueError("unexplained clip exclusions")
                for direction in s.CLIP_VIEWS:
                    tick=r["all"]["views"][direction]["count"]
                    if sorted(tick.values())!=list(tick.values()):
                        raise ValueError("nonmonotone timing")
        groups[name]=scope
    if sum(r["length"]for r in groups.values())!=1976:
        raise ValueError("external set changed")
    return dict(controls=calibration,windows=cases,full=files,clips=groups,
                calibration=config["signature"]["calibration"],training=config["signature"]["training"],
                names={k:docs[k]["source"]["title"]for k in KEYS},**inputs(list(docs.values())))


def matches_csv(q):
    for key in KEYS:
        match=q["full"][key]
        for arm in ARMS:
            for task,report in match["arms"][arm].items():
                model=q["controls"][arm][task]
                yield dict(game=key,training=arm,task=task,seconds=match["seconds"],ready=match["ready"],
                          points=match["points"],cut=model["cut"],calib_hit=model["calibration"][0],
                          calib_alarms=model["calibration"][1],calib_targets=model["calibration"][2],**report)


def proxies_csv(q):
    for k in s.labels.KEYS:
        run=q["windows"][k]
        for arm,p in run["arms"].items():
            for policy,values in p["scores"].items():
                detail={f"{name}_{stat}":v for name in ("lag","left")for stat,v in p[name].items()}if policy=="inside"else {}
                yield dict(game=k,training=arm,proxy=policy,**run["types"],**values,**detail)


def clips_csv(q):
    for key,p in q["clips"].items():
        for arm,jobs in p["arms"].items():
            for task,views in jobs.items():
                for scope,r in views.items():
                    for label,y in r["views"].items():
                        yield dict(group=key,training=arm,task=task,scope=scope,view=label,n=r["n"],
                                   by2=y["count"]["20"],by4=y["count"]["40"],by8=y["count"]["80"],
                                   any_time=y["count"]["999"],median=y["median"])


if __name__=="__main__":
    d=collect()
    print("exports",*(len(list(f(d)))for f in (matches_csv,proxies_csv,clips_csv)))
    for key in GROUPS:
        for arm,v in d["windows"][key]["arms"].items():
            print(key,arm,v["scores"]["inside"],v["lag"]["medianAbs"],v["left"]["medianAbs"])

