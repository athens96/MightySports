"""Break down candidate agreement without removing missed targets from the denominator."""
from __future__ import annotations

from collections import Counter
from statistics import mean, median

from common import HERE, OUT, guard, file_hash, save, load
import pose_pass as analysis
from pose_pass import require

TAG="pose-score"
RESULT=OUT/TAG/"metrics.json"
BINS=("success","first","second","home","away","one","many","defensive","middle","attacking","miss","offside")
FILTERS=("all","withOptions","four")
ANGLE_FILTERS=("free","motion","all")
MODES=tuple(analysis.app_id(*mode,t) for mode in analysis.APP_MODES for t in (0,2))


def group(batch,name):
    if name in ("miss","offside"):
        return [p for p in batch if p["outcome"]==("unsuccessful"if name=="miss"else "offside")]
    actions=[p for p in batch if p["outcome"]=="successful"]
    key={"first":("scene",1),"second":("scene",2),"home":("side","H"),"away":("side","A"),
             "one":("one",True),"many":("one",False)}
    if name=="success":
        return actions
    col,value=key.get(name,("zone",name+"_third"))
    return [p for p in actions if p[col]==value]


def hit(rank,k=3):
    return 0<(rank or 0)<=k


def pair(ranks,method,baseline,k):
    both=added=missed=neither=0
    for r in ranks:
        q=hit(r[method],k)
        v=hit(r[baseline],k)
        if q and v:
            both+=1
        elif q:
            added+=1
        elif v:
            missed+=1
        else:
            neither+=1
    return [both,added,missed,neither]


def recalc(values,app):
    ranks=[r["rank"] for r in values]
    baseline="app"if app else "near"
    methods={}
    for m in (analysis.IN_APP if app else analysis.RANK):
        one=pair(ranks,m,baseline,1)
        three=pair(ranks,m,baseline,3)
        cast=sum(r["n"]>0 and r["rank"][m]is not None for r in values)
        options=sum(bool(r[m]) for r in ranks)
        require(sum(one)==sum(three)==len(values) and sum(one[:2])<=sum(three[:2])<=options<=cast,
                "candidate accounting")
        methods[m]=[cast,options,*one,*three]
    return dict(n=len(ranks),candidate=sum(r["n"]>0 for r in values),
                shoulder=sum(r["shoulder"]for r in values),methods=methods)


def eligible(q,name):
    return name=="all" or (q["shoulder"]and q["n"]>=(4 if name=="four"else 1))


def error_summary(values):
    out={}
    for mode in ANGLE_FILTERS:
        subset=[v["error"] for v in values if mode=="free" or
                (mode=="motion" and "shoulder"in v["error"] and "travel"in v["error"])or
                (mode=="all"and len(v["error"])==len(analysis.AXES))]
        measures={}
        for name in analysis.AXES:
            if mode=="motion" and name in ("head","hip"):
                continue
            errors=[q[name]for q in subset if name in q]
            if errors:
                measures[name]=[len(errors),round(mean(errors),4),round(median(errors),4),
                    sum(x<=45 for x in errors),sum(x>90 for x in errors)]
        if mode!="free":
            require(all(v[0]==len(subset)for v in measures.values()),"different angle denominators")
        out[mode]=measures
    return out


def distribution(batch):
    scopes={}
    for k in BINS:
        events=group(batch,k)
        require(all(p["known"]for p in events),"unnamed recipients")
        scores={}
        for name in (*analysis.TIME,*MODES):
            app=name in MODES
            rows=[r["app" if app else "times"][name]for r in events]
            data={s:recalc([q for q in rows if eligible(q,s)],app)for s in FILTERS}
            if app:
                data["states"]=dict(Counter(r["status"]for r in rows))
            elif k not in ("miss","offside"):
                data["angle"]=error_summary(rows)
            scores[name]=data
        scopes[k]=dict(n=len(events),estimates=sum(r["extrapolated"]for r in events),scores=scores)
    for parts in (("success","miss","offside"),("first","second"),("home","away"),("one","many"),
                  ("defensive","middle","attacking")):
        expected=len(batch) if "success"in parts else scopes["success"]["n"]
        require(sum(scopes[k]["n"]for k in parts)==expected,"invalid partitions")
    return scopes


def version():
    return dict(revision=guard(TAG,[HERE/"pose_score.py",HERE/"POSE_REVIEW.md"]),
              study=analysis.version(),records=file_hash(analysis.FILE))


def read():
    data=load(RESULT)
    require(data["version"]==version(),"statistics changed")
    return data["games"]


if __name__=="__main__":
    games={g["key"]:g["passes"]for g in analysis.read()}
    games["both"]=[q for batch in games.values()for q in batch]
    out={k:distribution(batch)for k,batch in games.items()}
    save(RESULT,dict(version=version(),games=out))
    for key,result in out.items():
        for when in ("before","exit","10-seen-2"):
            v=result["success"]["scores"][when]
            print(key,when,v["all"]["methods"]["body"],v["four"]["methods"]["body"])

