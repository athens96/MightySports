"""Descriptive summaries for matched response windows. Gaps never become silent matches."""
from collections import Counter
from math import isfinite

import numpy as np
from common import ratio
from graph_checks import geo,STEPS,RULES,require,TRANSFORMS

ANGLES=("ref","rotated")
CASES=("all","joint")


def merge(items,keys=None):
    add=Counter()
    for row in items:
        add.update(row if keys is None else {k:row[k]for k in keys})
    return dict(add)if keys is None else {k:add[k]for k in keys}


def continuous(entries):
    x=[v for v in entries if v is not None]
    require(all(isfinite(v)and v>=0 for v in x),"finite non-negative distances")
    quantiles=np.quantile(x,[.5,.9]).tolist()if x else (None,None)
    return dict(n=len(x),two=sum(v<=2 for v in x),five=sum(v<=5 for v in x),
              mean=ratio(sum(x),len(x)),median=quantiles[0],p90=quantiles[1],worst=max(x,default=None))


def choose(items,part,custom):
    return items if part=="all"else [e for e in items if all(v is not None for v in custom(e).values())]


def movements(items):
    positions={}
    for side in CASES:
        pool=choose(items,side,lambda r:r["points"])
        positions[side]={str(t):continuous(r["points"][str(t)]for r in pool)for t in geo.OFFSETS}
        positions[side]["mirror"]=continuous(r["mirror"]for r in pool)
        require(side!="joint"or all(v["n"]==len(pool)for v in positions[side].values()),"paired times")
    return positions


def coincidences(entries):
    result={}
    for case in CASES:
        pool=choose(entries,case,lambda r:r["near"])
        output={}
        for t in STEPS:
            z=[r["near"][str(t)]for r in pool if r["near"][str(t)]is not None]
            result_at=continuous(one["distance"]for one in z)
            output[str(t)]=dict(**result_at,**merge(z,("same","near","own")))
            require(case!="joint"or len(z)==len(pool),"all contact times")
        result[case]=output
    return result


def formations(items,controls):
    visible=[q["picture"]for q in items if q["picture"]]
    checks=[q["picture"]for q in controls if q["picture"]]
    stats=dict(frames=len(visible),**merge(visible,("source","reference")))
    for mapping in geo.MAPPINGS:
        col=merge((q[mapping]for q in visible),("n","sum"))
        stats[mapping]=col["n"]
        stats[mapping+"Mean"]=ratio(col["sum"],col["n"])
    extra=merge(checks,("n",*TRANSFORMS))
    require(len(visible)==len(checks)and extra["n"]==stats["reference"] and extra["original"]==stats["teams"]
          and stats["teams"]<=stats["any"]<=min(stats["source"],stats["reference"]),"formations")
    return dict(**stats,**{k:extra[k]for k in TRANSFORMS})


def score(trials):
    # Reference and proposal use the same tactic classifier. This is consistency, not accuracy.
    v=Counter(trials)
    labels=("met","adjust")
    require(all(x in (*labels,None,"wait")and y in (*labels,None,"wait")for x,y in v),"known board outcomes")
    a,b,c,d=[v[ref,test]for ref in labels for test in labels]
    both=a+b+c+d
    refOnly=sum(n for (r,s),n in v.items()if r in labels and s not in labels)
    otherOnly=sum(n for (r,s),n in v.items()if s in labels and r not in labels)
    neither=sum(n for (r,s),n in v.items()if r not in labels and s not in labels)
    n=sum(v.values())
    require(both+refOnly+otherOnly+neither==n,"decision totals")
    return dict(total=n,both=both,refOnly=refOnly,otherOnly=otherOnly,neither=neither,
          bothMet=a,refMet=b,otherMet=c,bothAdjust=d,same=a+d,alwaysAdjust=d+c,alwaysMet=a+b,
          agreement=ratio(a+d,both),positiveF1=ratio(2*a,2*a+b+c),negativeF1=ratio(2*d,2*d+b+c),
          coverage=ratio(both,n))


def reports(items,checks):
    selection={}
    board={}
    for mode in geo.ARMS:
        options=[e["choices"][mode]for e in items]
        selected=Counter(e["status"]for e in options)
        statuses={k:selected[k]for k in ("ready","ambiguous","other","ball")}
        require(sum(statuses.values())==len(items),"selection totals")
        selection[mode]=dict(**statuses,**continuous(e["actorError"]for e in options))
        comparisons={}
        for tag in ANGLES:
            pairs=[(p["reports"]["ref"]if tag=="ref"else q["rotated"],p["reports"][mode])
                    for p,q in zip(items,checks,strict=True)]
            comparisons[tag]={k:score(((a or {}).get(k),(b or {}).get(k))for a,b in pairs)for k in RULES}
        board[mode]=comparisons
    return selection,board


def section(items,checks,events,kind,stop):
    require(len(items)==len(checks)and all(p["period"]==c["period"]<=stop and p["kind"]==c["kind"]==kind
                    for p,c in zip(items,checks,strict=True)),"paired subset")
    tests={k:merge(q["tests"][k]for q in events)for k in geo.match.METHODS}
    ready=merge(q["ready"]for q in events)
    hits=tests["main"]
    require(ready["alignedWindow"]==len(items)<=hits["matched"]<=min(hits["source"],hits["reference"]),
            "interval population")
    position=movements(items)
    contacts=coincidences(checks)
    require(contacts["all"]["0"]["n"]==position["all"]["0"]["n"],"center populations")
    selection,board=reports(items,checks)
    return dict(n=len(items),onField=sum(x["inside"]for x in items),tests=tests,counts=ready,
              space=position,contact=contacts,actors=merge(q["actor"]for q in checks),
              picture=formations(items,checks),choices=selection,board=board)
