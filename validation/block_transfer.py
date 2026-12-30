"""Apply a league-only instant classifier to genuine 360 observations before reading target percentages."""
from __future__ import annotations

from collections import defaultdict, Counter
import time

import cv2 as cv
import numpy as np

from common import HERE, OUT, CACHE, guard, file_hash, load, save
import block_inputs as base
from block_inputs import check
import block_learning as learn
import block_metrics as metrics
import fifa_reference as fixtures
import fifa_frames as scenes
import fifa_score as results
from snapshots import norm

TAG="block-cups"
INPUT="block-application"
LABELS={"low":"blockLow","mid":"blockMid","high":"blockHigh"}
EXTRA="tightCarrier"


def version():
    return guard(TAG,[HERE/k for k in ("BLOCKS.md","block_transfer.py","block_metrics.py",
                                       "block_inputs.py","block_learning.py","fifa_metrics.py",
                                       "fifa_frames.py","fifa_reference.py","fifa_score.py","snapshots.py")])


def prepare():
    inputs,labels=learn.samples("seen",want_history=False)
    options={}
    where={}
    for i,field in enumerate(learn.SNAP):
        model,info=learn.train(inputs,labels,sorted(inputs),learn.BASE_SEED+8900+i,field)
        options[field]=model
        where[field]=info
    return options,where


def build(key, game, code):
    record=scenes.read(key,code)
    events=load(fixtures.sb_path(key,"events"))
    views={r["event_uuid"]:r for r in load(fixtures.sb_path(key,"three-sixty"))}
    intervals=dict(record["frames"])
    batches=defaultdict(list)
    stats=Counter()
    for e in events:
        p=intervals.pop(e["index"],None)
        if p is None:continue
        check(e["period"]<=4 and e["type"]["name"]=="Pass"and "type"not in e["pass"], "open pass")
        stats["observed"]+=1
        pred=p["defend"]
        ids=pred["players"]
        if not 8<=len(ids)<=10:continue
        raw=views[e["id"]]["freeze_frame"]
        clubs=game["codes"]
        defending=clubs[1-clubs.index(e["team"]["id"])]
        points=[(105.-norm(raw[i-1]["location"])[0],norm(raw[i-1]["location"])[1]) for i in ids]
        check(all(not raw[i-1]["teammate"] and not raw[i-1]["keeper"]for i in ids),"defenders only")
        x,y=norm(e["location"])
        decision=1 if pred["center"]<35 else 2 if pred["center"]<70 else 3
        verified=decision if pred["length"]<=32 and pred["behind"]>=6 else 0
        batches[defending].append(((105.-x,y),points,pred["center"],verified))
        stats["block"]+=1
    check(not intervals and len(batches)==2 and stats["observed"]==len(record["frames"]), "source cover")
    return batches,stats


def features(rows):
    locations=np.full((len(rows),10,2),np.nan)
    for i,(_,points,_,_) in enumerate(rows):
        locations[i,:len(points)]=points
    balls=np.array([r[0]for r in rows])
    x,n,ok=base.compute(balls,locations)
    check((n>=8).all() and (n<=10).all() and ok.all(),"on-pitch readings")
    check(np.allclose(x[:,base.KEYS["centre"]],[r[2]for r in rows],atol=.001),"same outfield line")
    original=np.asarray([r[3]for r in rows],dtype=int)
    return x,original


def measure(rows,options):
    x,original=features(rows)
    ball=learn.votes(options["ball"],x[:,:2],4)
    shape=learn.votes(options["shape"],x,4)
    calls,methods=metrics.summaries(x,ball,shape)
    methods[EXTRA]=metrics.vector(metrics.mix(original)/len(x))
    return dict(n=len(x),shares=methods,different=int(np.sum(calls["tight"]!=original)))


def signature(year,rev,stats):
    code=scenes.version()
    keys=sorted(m["id"]for m in fixtures.fixtures(year).values())
    return dict(engine=rev,transform=code,fit=stats,league=learn.meta_all(),opencv=cv.__version__,
         year=year,frames={k:file_hash(scenes.path(k))for k in keys})


def apply(year, code, models):
    data={}
    totals=Counter()
    start=time.monotonic()
    for i,game in enumerate(fixtures.fixtures(year).values(),1):
        key=game["id"]
        check(key not in data,"one pass per game")
        sets,fields=build(key,game,code)
        totals.update(fields)
        data[key]={str(k):measure(rows,models)for k,rows in sets.items()}
        if i%16==0:
            print(year,i,totals["observed"],totals["block"],round(time.monotonic()-start,2),flush=True)
    check(len(data)==64,"complete edition")
    return dict(games=data,totals=dict(totals))


def score(year,pack):
    # Only this step reads FIFA percentages. Every prediction is retained.
    references=fixtures.read(year, fixtures.version())
    original=results.read(year)
    active=pack["games"]
    check(original["phases"]["block"]==pack["totals"]["block"] and
          original["phases"]["seen"]==pack["totals"]["observed"],"same pass population")
    rows=[]
    for m,prior in zip(references,original["fixtures"],strict=True):
        key=m["id"]
        check(prior["id"]==key and m["no"]==prior["game"],"fixture order")
        for t,prev in zip(m["teams"],prior["teams"],strict=True):
            guess=active[key][str(t["code"])]
            check(prev["team"]==t["label"]and prev["block"]["block"]==guess["n"],"field population")
            values=[None]+[t["phases"][LABELS[s]]/100 for s in metrics.BLOCKS]
            rows.append(dict(game=m["no"],team=t["label"],truth=values,**guess))
    scores=metrics.lists(rows,"truth",metrics.PROFILES+(EXTRA,))
    for k in metrics.BLOCKS:
        earlier=original["phases"]["views"][k]
        for field,method in (("Joint",EXTRA),("Shape","position")):
            baseline=earlier[k+field]
            current=scores[k][method]
            check(current["rho"]==baseline["rho"] and current["order"]==baseline["order"] and
                  abs(current["estimate"]*100-baseline["mean"])<1.e-5,"replication of earlier comparison")
    return dict(year=year,summary=scores,teams=len(rows),records=rows,
                different=sum(r["different"]for r in rows),**pack["totals"])


def stamp(year):
    return CACHE/INPUT/(str(year)+".json")


def product(year):
    return OUT/TAG/(str(year)+".json")


def report_key(year,revision):
    return dict(engine=revision,year=year,pred=file_hash(stamp(year)),
                source=file_hash(results.path(year)),reference=file_hash(fixtures.path(year)))


def read(year,revision):
    q=load(product(year))
    check(q["signature"]==report_key(year,revision),"report key")
    sample=load(stamp(year))
    check(sample["signature"]==signature(year,revision,sample["signature"]["fit"]),"prediction key")
    return q["evaluation"]


def run():
    rev=version()
    learn.version()
    models,desc=prepare()
    for year in fixtures.EDITIONS:
        identity=signature(year,rev,desc)
        if not stamp(year).exists():
            proposal=apply(year,identity["transform"],models)
            save(stamp(year),dict(signature=identity,**proposal))
        check(load(stamp(year))["signature"]==identity,"locked transfer")
    for year in fixtures.EDITIONS:
        scores=score(year,load(stamp(year)))
        doc=dict(signature=report_key(year,rev),evaluation=scores)
        if not product(year).exists():
            save(product(year),doc)
        check(read(year,rev)==scores,"same comparison")
        print(year,scores["teams"],scores["different"],flush=True)
    check(rev==version(),"implementation change")


if __name__=="__main__":
    run()

