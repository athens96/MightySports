"""Separate missing-instant effects from classification, using exactly the same opponents."""
from __future__ import annotations

import numpy as np

from block_inputs import KINDS, SIDES, VIEWS, KEYS, check
from block_metrics import TRACK, OPTIONS, METHODS, PROFILES, BLOCKS, summaries, mix, counts
from block_metrics import matrix, performance, lists, score


def options(d,side):
    live=d["truth"][side]>=0
    views={"source":live}
    for arm in VIEWS:
        n=d[arm+"N"][side]
        players=live & (n>=8)&(n<=10)
        views[arm+"Players"]=players
        views[arm+"Ready"]=players&d[arm+"Ball"]
        check(np.array_equal(views[arm+"Ready"],live&(d[arm][side,:,KEYS["players"]]>0)),
              "matching coverage")
    return views


def portion(v):
    return (np.asarray(v)/sum(v)).tolist()if sum(v)else [None]*len(KINDS)


def team(key,d,outputs,side):
    y=d["truth"][side]
    eligible=options(d,side)
    full=counts(mix(y[eligible["source"]]))
    row=dict(game=key,team=SIDES[side],total=full,truth=portion(full),sample={},methods={})
    for base in TRACK:
        mask=d["passed"] if base=="pass"else np.ones_like(d["passed"],bool)
        population={k:counts(mix(y[v&mask]))for k,v in eligible.items()}
        row["sample"][base]=population
        row["methods"][base]={}
        for view in VIEWS:
            selected=eligible[view+"Ready"]&mask
            x=d[view][side,selected]
            ballot=[outputs[view][kind][side,selected]for kind in ("ball","shape")]
            calls,tendency=summaries(x,*ballot)
            count=population[view+"Ready"]
            errors={k:matrix(y[selected],v) for k,v in calls.items()}
            check(all(np.sum(v,axis=1).tolist()==count for v in errors.values()),"class totals")
            row["methods"][base][view]=dict(game=key,team=SIDES[side],n=len(x),truth=portion(full),total=full,
                                            sample=portion(count),shares=tendency,confusions=errors)
    return row


def bias(rows):
    total=sum(sum(t["total"])for t in rows)
    result={}
    for base in TRACK:
        result[base]={}
        for method in OPTIONS:
            values=[t["sample"][base][method]for t in rows]
            by=[portion(v)for v in values]
            profile={}
            for i,k in enumerate(KINDS):
                if i:
                    profile[k]=score([(r["game"],r["truth"][i],s[i])for r,s in zip(rows,by,strict=True)])
            result[base][method]=dict(n=sum(sum(v)for v in values),scope=total,
               counts=counts(np.sum(values,axis=0)),profiles=profile)
    return result


def comparison(rows, kind, view):
    selected=[r["methods"][kind][view]for r in rows]
    # Time profiles always compare to the full defending clock. Pointwise classification
    # on pass instants uses the pass population, not all between-pass negatives.
    reference=np.sum([r["sample"][kind]["source"]for r in rows],axis=0)
    metrics={k:performance(reference,np.sum([q["confusions"][k]for q in selected],axis=0))
             for k in METHODS}
    return dict(points=metrics,truth=lists(selected,"truth"),sample=lists(selected,"sample"))


def collect(rows):
    check(len(rows)==40 and sum(sum(r["total"])for r in rows)==630230,"all defensive time")
    data=bias(rows)
    check(data["pass"]["source"]["n"]==15893 and data["pass"]["seenReady"]["n"]==7900,
          "observed pass totals")
    return dict(choices=data,tests={q:{k:comparison(rows,q,k)for k in VIEWS}for q in TRACK})

