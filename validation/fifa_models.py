"""Train once on 2022. The replay interface receives only StatsBomb features."""
from __future__ import annotations

import argparse
import math
import statistics

import numpy as np

from common import HERE, CACHE, OUT, file_hash, guard, load, save
from fifa_extract import EDITIONS, require
import fifa_events as signals
import fifa_reference as reference

TAG = "fifa-predict"
WEIGHTS = CACHE / TAG / "2022-fit.json"
TRAIN, TEST = EDITIONS
MINIMUM = 5
PENALTY = 12.
AREAS = tuple((key,j) for key in signals.STATES for j in range(3))
SCALE = dict(width=68.,length=105.,height=105.)
KEYS = ("frequency","forward","events","picture")


def version():
    return guard(TAG,[HERE/name for name in ("FIFA_STUDY.md","fifa_models.py","fifa_events.py",
                                             "fifa_reference.py","fifa_tables.py")])


def bound(value, maximum):
    require(math.isfinite(value) and maximum>=0, "invalid model output")
    return min(maximum,max(0.,float(value)))


def fit(x, y):
    a = np.asarray(x,dtype=float)
    b = np.asarray(y,dtype=float)
    require(a.ndim==2 and b.shape==(len(a),) and len(a)>=12 and np.isfinite(a).all()
            and np.isfinite(b).all(),"training sample")
    means=a.mean(axis=0)
    sizes=a.std(axis=0)
    sizes[sizes<1e-9]=1.
    z=(a-means)/sizes
    coefficients=np.linalg.solve(z.T@z + np.eye(a.shape[1])*PENALTY, z.T@(b-b.mean()))
    raw=coefficients/sizes
    offset=float(b.mean()-means@raw)
    require(np.max(np.abs(z@coefficients+b.mean()-offset-a@raw))<1e-8,"centering")
    return dict(n=len(a),beta=raw.tolist(),offset=offset)


def predict(model, x):
    return model["offset"]+math.fsum(a*b for a,b in zip(model["beta"],x,strict=True))


def path(year):
    return CACHE/TAG/f"{year}-forecasts.json"


def signature(year, code):
    items=reference.fixtures(year).values()
    return dict(year=year, code=code, probes={r["id"]:file_hash(signals.path(r["id"]))for r in items})


def train_signature(code):
    return dict(**signature(TRAIN,code), reference=file_hash(reference.path(TRAIN)))


def rows(year):
    code=signals.version()
    return [signals.read(q["id"],code)for q in sorted(reference.fixtures(year).values(),key=lambda r:r["id"])]


def reference_teams(games):
    by_id={m["id"]:m for m in games}
    require(len(by_id)==len(games)==64, "one official row per fixture")
    return {(m["id"],team["code"]):team for m in games for team in m["teams"]}


def target(player):
    return player["passBreak"]+player["crossBreak"]


def vector(example,fields):
    return [example[k] for k in fields]


def shape(rows, truth, status, third, field):
    population=[]
    data=[]
    for key,t in rows:
        actual=truth[key][status][third]
        if actual is None:
            continue
        population.append(actual[field])
        s=t["distances"][status][third]["main"]
        if s["samples"]>=MINIMUM:
            data.append((s,actual[field]))
    require(population, "distance references")
    result=dict(n=len(data),population=len(population),median=statistics.median(population),
                shift=None,model=None)
    if len(data)>=12:
        result.update(shift=statistics.fmean(target-s[field] for s,target in data),
                      model=fit([vector(s, signals.SHAPE)for s,_ in data],[x for _,x in data]))
    return result


def player_fit(items, truth):
    samples=[]
    for k,t in items:
        players={q["id"]:q for q in truth[k]["players"] if q["active"]}
        for person in t["people"]:
            if person["id"] in players:
                label=players[person["id"]]
                require(label["shirt"]==person["shirt"], "wrong player in training")
                samples.append((person,target(label)))
    y=[j for _,j in samples]
    models={"n":len(y)}
    for name,feature in (("frequency","passes"),("forward","forward")):
        total=sum(p[feature]for p,_ in samples)
        require(total>0, "zero activity")
        models[name]=sum(y)/total
    for name,names in (("events",signals.BASE),("picture",signals.BASE+signals.EXTRA)):
        models[name]=fit([vector(p,names)for p,_ in samples],y)
    return models


def learn(code):
    docs=reference.read(TRAIN,reference.version())
    inputs=rows(TRAIN)
    require(all(m["year"]==TRAIN for m in docs),"tournament split")
    truth=reference_teams(docs)
    items=[((r["game"],d["code"]),d)for r in inputs for d in r["teams"]]
    require(len(items)==len(truth)==128 and {k for k,_ in items}==set(truth),"training teams")
    forecasts={status:[{name:shape(items,truth,status,z,name)for name in signals.VALUE}
                       for z in range(3)]for status in signals.STATES}
    return dict(source=train_signature(code),penalty=PENALTY,minimum=MINIMUM,geometry=forecasts,
                persons=player_fit(items,truth),shape=list(signals.SHAPE),
                base=list(signals.BASE),extra=list(signals.EXTRA))


def read_model(code):
    d=load(WEIGHTS)
    require(d["source"]==train_signature(code) and d["penalty"]==PENALTY
            and d["minimum"]==MINIMUM, "unverified 2022 fit")
    return d


def dimensions(model,summary,k):
    direct={n:r[k] if r["samples"]>=MINIMUM else None for n,r in summary.items()}
    r=summary["main"]
    shift=adjusted=None
    if r["samples"]>=MINIMUM and model["model"] is not None:
        shift=bound(r[k]+model["shift"],SCALE[k])
        adjusted=bound(predict(model["model"],vector(r,signals.SHAPE)),SCALE[k])
    return dict(**direct,adjusted=adjusted,bias=shift,median=model["median"])


def by_person(model,p):
    by_rate=model["frequency"]*p["passes"]
    forward=model["forward"]*p["forward"]
    return dict(id=p["id"],shirt=p["shirt"],frequency=by_rate,forward=forward,
                events=bound(predict(model["events"],vector(p,signals.BASE)),p["passes"]),
                picture=bound(predict(model["picture"],vector(p,signals.BASE+signals.EXTRA)),p["passes"]))


def replay(year, model, data):
    require(year in EDITIONS and len(model["source"]["probes"])==64
            and model["source"]["year"]==TRAIN, "expected first tournament")
    ids={d["game"]for d in data}
    if year==TEST:
        require(not ids.intersection(model["source"]["probes"]),"cross-tournament game")
    require(len(ids)==len(data)==64, "same game twice")
    predictions=[]
    for r in data:
        for t in r["teams"]:
            shapes={s:[{k:dimensions(model["geometry"][s][z][k],t["distances"][s][z],k)
                      for k in signals.VALUE}for z in range(3)]for s in signals.STATES}
            players=[by_person(model["persons"],p)for p in t["people"]]
            predictions.append(dict(id=r["game"],code=t["code"],players=players,geometry=shapes))
    return predictions


def proof(year,code):
    return dict(**signature(year,code),fit=file_hash(WEIGHTS))


def read(year,code):
    stored=load(path(year))
    require(stored["signature"]==proof(year,code) and len(stored["estimates"])==128,"wrong predictions")
    return stored["estimates"]


def run(tasks):
    code=version()
    if "train" in tasks:
        model=learn(code)
        if WEIGHTS.exists():
            require(load(WEIGHTS)==model,"changing trial weights")
        else:
            save(WEIGHTS,model)
        print("fit",len(model["source"]["probes"]),model["persons"]["n"])
    for year in EDITIONS:
        if str(year) not in tasks:continue
        sig=proof(year,code)
        book=read_model(code)
        data=rows(year)
        estimates=replay(year,book,data)
        require(estimates==replay(year,book,data),"rerun")
        save(path(year),dict(signature=sig,estimates=estimates))
        print(year,len(estimates),"teams",file_hash(path(year))[:16])


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--stage",action="append",choices=("train","2022","2023"))
    run(cli.parse_args().stage or ("train","2022","2023"))

