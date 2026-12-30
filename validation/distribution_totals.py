"""Pool geometry, compare fixed event groups and resample whole fixtures with both teams together."""
from __future__ import annotations

from collections import Counter
from statistics import median
import numpy as np

from common import OUT,HERE,guard,save,load,file_hash,ratio
import distribution_match as paired
from distribution_match import require,EDITIONS

TAG="delivery-summary"
ITERATIONS=10000
DETAILS=("charts","printed","ok","passes","complete","attempt","lines","lineNumber",
    "passBreak","keepers","mixed","outsideStart","outsideEnd","fine","feet","feetOk","feetPrinted",
    "hand","handOk","handPrinted","throw","throwOk","throwPrinted","records","completeS",
    "unknown","named","feetS","handS","throwS","otherS")
SCOPE=("n","m","pairs","unique")
METRICS=("allF","allS","n","f","s","both","neither")
TYPES=("n","ok","build","paired","unique","same","both","f","s","buildF","buildS","shared")


def version():
    return guard(TAG,[HERE/k for k in ("DISTRIBUTION_LINK.md","distribution_match.py",
        "distribution_index.py","distribution_totals.py","common.py")])


def path(year):return OUT/TAG/(str(year)+".json")


def signature(year):
    return dict(version=version(),scores=file_hash(paired.report(year)),data=paired.signature(year,paired.version()))


def sums(rows,keys):
    return {k:sum(r[k]for r in rows)for k in keys}


def line(r):
    report=r["game"]
    q=r["stats"]
    pairs=next(s for s in r["gates"]if s["mode"]=="paired"and s["gate"]==5)
    short=next(s for s in r["row"]if s["kind"]=="build"and not s["strict"])
    goals=next(s for s in r["play"]if s["group"]=="goal")
    return dict(year=report["year"],match=report["match"],team=report["name"],rival=report["other"],
        **{k:q[k]for k in DETAILS},paired=pairs["pairs"],unique=pairs["unique"],
        buildF=short["allF"],buildS=short["allS"],retained=short["both"],goal=goals["n"],
        goalPaired=goals["paired"],goalBuild=goals["build"],multi=int(q["keepers"]>1),
        sameLines=int(q["lineNumber"]==q["passBreak"]),sameChart=int(q["charts"]==q["printed"]),
        samePass=int(q["charts"]==q["passes"]),sameComplete=int(q["ok"]==q["complete"]))


def interval(z):
    require(len(z)==ITERATIONS and np.isfinite(z).all(),"all resamples defined")
    low,high=np.percentile(z,[2.5,97.5])
    return round(float(low),7),round(float(high),7)


def compare(groups,draws):
    results=[]
    for gate in paired.GATES:
        both=None
        base=None
        for mode in paired.MODES:
            rows=[next(w for w in g["gates"]if w["gate"]==gate and w["mode"]==mode)for g in groups]
            totals=sums(rows,SCOPE)
            games=np.array([[q["pairs"],q["n"]+q["m"]]for q in rows],dtype="i8").reshape(64,2,2).sum(axis=1)
            values=draws@games
            scores=2*values[:,0]/values[:,1]
            score=2*totals["pairs"]/(totals["n"]+totals["m"])
            if mode=="paired":both=scores;base=score
            low,high=interval(scores)
            dl,dh=interval(both-scores)
            results.append(dict(mode=mode,gate=gate,**totals,f1=round(score,7),low=low,high=high,
                          diff=round(base-score,7),dLow=dl,dHigh=dh))
    return results


def score(rows):
    totals=sums(rows,METRICS)
    require(totals["both"]+totals["neither"]<=totals["n"]and
           totals["both"]<=min(totals["f"],totals["s"]),"paired keeper checks")
    measures=[abs(q["allF"]-q["allS"])for q in rows]
    return dict(**totals,same=totals["both"]+totals["neither"],
           matched=ratio(2*totals["both"],totals["f"]+totals["s"]),
           conservative=ratio(2*totals["both"],totals["allF"]+totals["allS"]),
           exact=sum(v==0 for v in measures),mae=ratio(sum(measures),len(measures)),worst=max(measures))


def pool(year,entries):
    fixtures=[line(r)for r in entries]
    require([q["match"]for q in fixtures]==[i for i in range(1,65)for _ in range(2)],"paired fixture order")
    draws=np.random.default_rng(281220+year).multinomial(64,np.repeat(1/64,64),size=ITERATIONS)
    total=sums(fixtures,(*DETAILS,"multi","sameLines","sameChart","samePass","sameComplete"))
    require(total["sameLines"]==128 and total["charts"]>=total["printed"],"GK line attempts and printed numbers")
    checks=compare(entries,draws)
    outcomes=[]
    for strict in (0,1):
        for kind in paired.KINDS:
            items=[x for r in entries for x in r["row"]if x["kind"]==kind and x["strict"]==strict]
            require(len(items)==128,"all participant clubs")
            outcomes.append(dict(kind=kind,strict=strict,**score(items)))
    groups=[]
    for group in paired.SOURCE:
        items=[x for r in entries for x in r["play"]if x["group"]==group]
        require(len(items)==128,"all pass groups")
        groups.append(dict(group=group,**sums(items,TYPES)))
    offsets=[]
    for strict in (0,1):
        subset=[p for r in entries for p in r["linked"]if not strict or p["unique"]]
        for k in ("begin","finish"):
            z=np.array([d[k]for d in subset],float)
            offsets.append(dict(strict=strict,point=k,n=len(z),average=round(float(z.mean()),6),
               median=round(float(np.median(z)),6),p90=round(float(np.percentile(z,90)),6)))
    return dict(year=year,source=total,checks=checks,outcomes=outcomes,groups=groups,offsets=offsets,fixtures=fixtures)


def read(year):
    p=load(path(year))
    q=p["result"]
    require(p["signature"]==signature(year)and q["year"]==year,"paired summaries")
    require(len(q["fixtures"])==128 and len(q["groups"])==4 and len(q["outcomes"])==12 and
        len(q["checks"])==len(paired.GATES)*len(paired.MODES),"complete settings")
    base=next(t for t in q["checks"]if t["mode"]=="paired"and t["gate"]==5)
    for r in q["outcomes"]:
        require(r["n"]==base["unique"if r["strict"]else"pairs"],"same links")
    for r in q["checks"]:
        require((r["n"],r["m"])==(q["source"]["charts"],q["source"]["records"]),"same eligibility")
    return q


def main():
    for year in EDITIONS:
        if not path(year).exists():
            sig=signature(year)
            result=pool(year,paired.read(year))
            require(sig==signature(year),"same comparison")
            save(path(year),dict(signature=sig,result=result))
        q=read(year)
        print(year,q["source"]["charts"],q["source"]["records"],q["source"]["samePass"],flush=True)
        print(next(r for r in q["checks"]if r["gate"]==5 and r["mode"]=="paired"),flush=True)


if __name__=="__main__":main()

