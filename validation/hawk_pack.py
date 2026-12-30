"""Court diagnostics with match-level resampling and exact denominators."""
from __future__ import annotations

from collections import Counter

import numpy as np

from common import ratio, file_hash
import hawk_compare as c
import hawk_overlap as overlap
import hawk_geometry as g
import hawk_trace as trace
import hawk_symbols as extra

TAGS=((trace.TAG,trace.SOURCES),(extra.TAG,extra.SIZE),(c.TRAIN,1),(c.TAG,c.BUCKETS),(overlap.TAG,54))
SEED=28_019_211
RESAMPLES=4000
STAGES=("late","early","late_atp","late_wta","late_ausopen","late_frenchopen","all")
MATRIX=("provider","service","target","depth","route","change","winner")


def include(d,stage):
    if stage=="all":
        return True
    if stage=="early":
        return not d["late"]
    return d["late"]and (stage=="late"or stage.split("_")[-1]in d["edition"])


def methods(item):
    return item["methods"]


def metrics(a):
    labels=a.sum(axis=1)
    correct=np.diag(a[:,1:])
    counts=a[:,1:].sum(axis=0)
    yes=int(correct.sum())
    shown=int(counts.sum())
    size=int(labels.sum())
    balanced=float(np.mean(correct/labels))if (labels>0).all()else None
    return dict(hits=yes,n=size,rated=shown,coverage=ratio(shown,size),accuracy=ratio(yes,size),
        decided=ratio(yes,shown),macro=round(balanced,7)if balanced is not None else None,matrix=a.tolist())


def distribution(size,baseline,alt,bootstrap=False):
    n=np.asarray(size,dtype="i8")
    gap=np.asarray(alt,dtype="i8")-np.asarray(baseline,dtype="i8")
    if len(n)!=len(gap)or (abs(gap)>n).any()or (n<0).any():
        raise ValueError("inconsistent match counts")
    valid=n>0
    n=n[valid]
    gap=gap[valid]
    total=int(n.sum())
    band=None
    if bootstrap and len(n)>1:
        # Match-level draws. Resample summands and denominators together.
        i=np.random.default_rng([SEED,len(n)]).integers(0,len(n),size=(RESAMPLES,len(n)))
        delta=gap[i].sum(axis=1)/n[i].sum(axis=1)
        band=np.round(np.quantile(delta,[.025,.975]),7).tolist()
    return dict(games=len(n),better=int((gap>0).sum()),worse=int((gap<0).sum()),equal=int((gap==0).sum()),
         delta=ratio(int(gap.sum()),total),interval=band)


def shown(cells,label):
    entries=[a["methods"][label]for a in cells]
    return [int(r["gain"]+r["same"])for r in entries]


def summarize(task,rows,bootstrap=False):
    names=list(rows[0]["methods"])
    base=g.PRIMARY[task]
    sample=[v["n"]for v in rows]
    found=shown(rows,base)
    results={}
    for name in names:
        tests=[v["methods"][name]for v in rows]
        agg={k:sum(a[k]for a in tests)for k in ("gain","loss","same","neither")}
        geometry=metrics(np.sum([p["matrix"]for p in tests],axis=0))
        alt=shown(rows,name)
        if (geometry["n"]!=sum(sample)or sum(agg.values())!=sum(sample)
            or geometry["hits"]!=sum(alt)or sum(found)!=agg["same"]+agg["loss"]):
            raise ValueError("unpaired results")
        paired=distribution(sample,found,alt,bootstrap and name!=base)
        results[name]={**geometry,**agg,**paired}
    return dict(n=sum(sample),methods=results,base=base,contributors=sum(u>0 for u in sample))


def stage_data(rows,late=False):
    grid={}
    for name in g.TASKS:
        sections=rows[0]["tasks"][name]
        grid[name]={view:summarize(name,[q["tasks"][name][view]for q in rows],late and view=="all")
                    for view in sections}
    for task,x in grid.items():
        for keys in (("first","second"),("deuce","ad"),("receive","third","later"),("third","later")):
            if keys[0]not in x or keys[0]=="third"and "receive"in x:
                continue
            for method,r in x["all"]["methods"].items():
                matrix=np.sum([x[k]["methods"][method]["matrix"]for k in keys],axis=0)
                if not np.array_equal(matrix,r["matrix"]):
                    raise ValueError("different trajectory population")
    scope=sum((Counter(d["scope"])for d in rows),Counter())
    amended=sum((Counter(d["extra"])for d in rows),Counter())
    flow={k:np.sum([row["flow"][k]for row in rows],axis=0).tolist()for k in rows[0]["flow"]}
    if (sum(flow["app"])!=scope["rally"]or sum(flow["last"])!=scope["winner"]or
            grid["target"]["all"]["n"]!=amended["targets"]):
        raise ValueError("different app call total")
    return dict(games=len(rows),scope=dict(scope),annotations=dict(amended),tasks=grid,app=flow)


def repeat(rows):
    result={}
    for task in overlap.TASKS:
        methods={}
        parts=[r["results"][task]for r in rows]
        n=[p["fixed"]["n"]for p in parts]
        fixed=[p["fixed"]["same"]for p in parts]
        whole=[p["earlier"]["same"]for p in parts]
        for key in parts[0]:
            tests=[p[key]for p in parts]
            correct=[p["same"]for p in tests]
            same=metrics(np.sum([p["matrix"]for p in tests],axis=0))
            if same["hits"]!=sum(correct)or same["n"]!=sum(n):
                raise ValueError("lost partial recalibration")
            frequency={k:sum(p[k]for p in tests)for k in ("changed","gained","lost")}
            method=dict(**same,vsFixed=distribution(n,fixed,correct,True),
                vsEarlier=distribution(n,whole,correct,True),**frequency)
            if key!="fixed":
                cells=[p["cuts"][key]for p in rows]
                nums=[v["n"]for v in cells]
                method["fit"]=[min(nums),max(nums)]
            else:
                method["fit"]=None
            methods[key]=method
        result[task]=methods
    return dict(n=len(rows),writer=sum(r["repeat"]["writer"]for r in rows),
           overlap=sum(r["repeat"]["players"]>0 for r in rows),
           new=sum(not (r["repeat"]["writer"]or r["repeat"]["players"])for r in rows),scores=result)


def games():
    pool=c.sources()
    rev=c.version()
    c.settings(pool,rev)
    fit=file_hash(c.FILE)
    return [c.checked(k,rev,fit)for k in pool]


def overlaps(docs):
    version=overlap.version()
    return [overlap.checked(r["id"],version)for r in docs if r["extra"]and r["late"]]


def collect():
    data=games()
    source=c.sources()
    plan=c.settings(source,c.version())
    guide,rev,model,ids=trace.records()
    totals=Counter()
    for k in trace.ix.runs():
        d=trace.checked(k,ids.get(k),guide,rev)
        totals.update(d["counts"])
    report={stage:stage_data([r for r in data if include(r,stage)],stage=="late")for stage in STAGES}
    repeats=repeat(overlaps(data))
    for task in overlap.TASKS:
        if repeats["scores"][task]["earlier"]["matrix"]!=report["late"]["tasks"][task]["all"]["methods"][overlap.ORIGINAL[task]]["matrix"]:
            raise ValueError("inconsistent re-fit denominators")
    checks=sum(sum(sum(v)for v in r["flow"].values())for r in data)
    if len(data)!=792 or totals["positions"]!=3275391 or checks!=776651:
        raise ValueError("different court coverage")
    probes=(plan["calls"]+102)//103+(checks-plan["calls"]+102)//103
    if (plan["calls"]+102)//103!=plan["probes"]:
        raise ValueError("incorrect batch checks")
    return dict(files=dict(totals),blocks=report,repeat=repeats,calibration=plan["settings"],majority=plan["majority"],
                draws=RESAMPLES,checks=checks,tests=probes)


def clean_matrix(m):
    return {f"ref{i}_out{j}":v for i,row in enumerate(m,1)for j,v in enumerate(row)}


def metrics_csv(d):
    for label,x in d["blocks"].items():
        for task,views in x["tasks"].items():
            for k,body in views.items():
                for name,measure in body["methods"].items():
                    rest={key:value for key,value in measure.items()if key not in ("matrix","interval")}
                    a,b=measure["interval"]or (None,None)
                    yield dict(group=label,task=task,subset=k,method=name,baseline=body["base"],
                              low=a,high=b,**rest,**clean_matrix(measure["matrix"]))


def identities_csv():
    for doc in games():
        yield dict(id=doc["id"],season=doc["edition"][0],event=doc["edition"][1],league=doc["edition"][2],
                  **doc["scope"],**{"amended_"+k:v for k,v in doc["extra"].items()})


def individual_csv():
    for doc in games():
        for task,q in doc["tasks"].items():
            row=q["all"]
            if not row["n"]:
                continue
            for k,body in row["methods"].items():
                yield dict(id=doc["id"],held_out=doc["late"],task=task,method=k,
                      **{key:v for key,v in body.items()if key!="matrix"},**clean_matrix(body["matrix"]))


def overlap_csv():
    for d in overlaps(games()):
        for task,settings in d["results"].items():
            for k,score in settings.items():
                v=d["cuts"].get(k,{})
                a,b=v["cuts"]["serve"]if v else (None,None)
                mid=v["cuts"]["center"]if v else None
                yield dict(id=d["id"],task=task,method=k,fit=v.get("n"),writers=v.get("writers"),
                    inner=a,outer=b,center=mid,**d["repeat"],
                    **{code:u for code,u in score.items()if code!="matrix"},**clean_matrix(score["matrix"]))


if __name__=="__main__":
    summary=collect()
    print("exports",len(list(metrics_csv(summary))),len(list(identities_csv())),len(list(individual_csv())),len(list(overlap_csv())))
    for task,block in summary["blocks"]["late"]["tasks"].items():
        print(task,[(name,detail["hits"],detail["interval"])for name,detail in block["all"]["methods"].items()])

