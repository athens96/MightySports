"""Balance abstentions against large misses. Preserve within-match pairing."""
from __future__ import annotations

import argparse
from collections import Counter,defaultdict
import statistics

import numpy as np

from common import OUT,HERE,CACHE,guard,save,load,file_hash,ratio
from court_uncertainty import GameDraws,REPETITIONS,interval
import camera_check as audit
import camera_predict as image
import camera_inventory as source
from camera_inventory import require
import camera_apps as app
import camera_reconcile as compare
import camera_risk as risk
import camera_resize as resize

TAG="mark-report"
REPORT=OUT/TAG/"stills.json"
TABLES=CACHE/TAG
FILES=("pitch-games","pitch-settings","pitch-pairs","pitch-resize","pitch-buckets")
WORLDS=("wc","ts")
RISK=("none","negative","low","medium","high","top")
PAIR=("mapped","given","within","severe")


def version():
    return guard(TAG,[HERE/n for n in ("camera_pack.py","camera_reconcile.py","camera_check.py",
                                      "camera_risk.py","camera_resize.py","court_uncertainty.py")])


def median(xs):
    clean=[x for x in xs if x is not None]
    return round(statistics.median(clean),5)if clean else None


def distribution(v):
    return np.round(np.quantile(v,[.5,.9,.99]),5).tolist() if v else None


def total(rows):
    result=Counter()
    for row in rows:result.update(row)
    return dict(result)


def collect_score(entries):
    s={k:sum(q[k]for q in entries)for k in audit.SUMMARY}
    s["frameError"]=median(x["median"]for x in entries)
    s["tenError"]=median(x["med10"]for x in entries)
    s["thirtyError"]=median(x["med30"]for x in entries)
    s["lineError"]=median(x["line"]for x in entries)
    e=[v for x in entries for v in x.get("errors",[])]
    s["error"]=distribution(e)
    if entries and "errors"in entries[0]:
        require(len(e)==s["measured"],"landmark distances")
    return s


def population(rows):
    return dict(images=len(rows),refs=sum(d["ref"]for d in rows),usable=sum(d["ref"]>0 for d in rows),
                play=sum(d["state"]=="play"for d in rows),rejected=sum(d["rejected"]for d in rows),
                scenes=dict(Counter(r["state"]for r in rows)),any=sum(d["count"]>0 for d in rows),
                games=len(set(r["game"]for r in rows)),choices=dict(Counter(r["chosen"]or "none"for r in rows)))


def summary(rows):
    p=population(rows)
    outcomes={k:collect_score([d["result"][k]for d in rows]) for k in audit.METHODS}
    for key,v in outcomes.items():
        require(v["gain"]-v["lost"]==v["hit"]-outcomes["app"]["hit"]and
                v["goodPhoto"]+v["badPhoto"]<=v["scored"]<=p["usable"] and
                v["near"]<=v["hit"]<=v["measured"]<=p["refs"] and v["lineHit"]<=v["linePhoto"]<=p["images"],
                "stills denominator "+key)
    require(outcomes["any"]["mapped"]==p["any"] and all(outcomes["gate"][m]<=outcomes["any"][m]
            for m in ("hit","large","measured","mapped")),"declining cannot add predictions")
    return dict(population=p,methods=outcomes)


def sections(kind,rows):
    groups={"all":rows,"play":[m for m in rows if m["state"]=="play"],
            "other":[m for m in rows if m["state"]!="play"]}
    if kind in source.GROUPS:
        for label in ("same","later","earlier"):groups[label]=[r for r in rows if r["role"]==label]
        for n,filtering in (("none",lambda n:n==0),("few",lambda n:0<n<4),("many",lambda n:n>=4)):
            groups[n]=[r for r in rows if filtering(r["ref"])]
    return {k:summary(g)for k,g in groups.items() if g}


def games(kind,rows):
    groups=defaultdict(list)
    for r in rows:groups[r["game"]].append(r)
    if kind in source.GROUPS:require(len(groups)==source.GROUPS[kind][1],"input matches")
    elif kind=="ts":require(len(groups)==10,"TS clips")
    else:require(len(groups)==1,"WC gallery")
    items=[]
    for i,(name,frames)in enumerate(sorted(groups.items()),1):
        base=name if kind in source.GROUPS else f"{kind}{i:02d}"
        for label,sub in (("all",frames),("same",[r for r in frames if r["role"]=="same"]),
                          ("later",[r for r in frames if r["role"]=="later"])):
            if not sub:continue
            doc=summary(sub)
            p=doc["population"]
            for method,fields in doc["methods"].items():
                values=fields.copy()
                e=values.pop("error")or [None]*3
                items.append(dict(split=kind,game=base,league=frames[0]["league"],sample=label,
                                  method=method,images=len(sub),play=p["play"],refs=p["refs"],usable=p["usable"],
                                  rejected=p["rejected"],**values,p50=e[0],p90=e[1],p99=e[2]))
    return items


def sampling(table):
    groups={method:[r for r in table if r["sample"]=="all" and r["method"]==method]for method in audit.METHODS}
    baseline=groups["app"]
    res={}
    draw=GameDraws(len(baseline))
    def metric(lst,key):return [(r[key],r["refs"])for r in lst]
    for key,values in groups.items():
        require([r["game"]for r in values]==[r["game"]for r in baseline],"match order")
        per_game=[(q["hit"]-s["hit"])/q["refs"]for q,s in zip(values,baseline,strict=True)if q["refs"]]
        res[key]=dict(score=draw.rate(metric(values,"hit")),gain=draw.delta(metric(values,"hit"),metric(baseline,"hit")),
            risk=draw.delta(metric(values,"large"),metric(baseline,"large")),
            games=len(per_game),better=sum(x>0 for x in per_game),worse=sum(x<0 for x in per_game),
            equal=sum(x==0 for x in per_game),average=round(float(np.mean(per_game)),7)if per_game else None)
    return res


def rank(score):
    if score is None:return "none"
    for limit,label in ((0,"negative"),(.5,"low"),(.8,"medium"),(.95,"high")):
        if score<risk.TREES*limit:return label
    return "top"


def buckets(kind,rows):
    groups={s:[] for s in RISK}
    for r in rows:groups[rank(r["score"])].append(r)
    out=[]
    for label,items in groups.items():
        a=collect_score([d["result"]["any"]for d in items])
        g=collect_score([d["result"]["gate"]for d in items])
        out.append(dict(split=kind,band=label,images=len(items),ref=sum(r["ref"]for r in items),located=a["measured"],
                        hit=a["hit"],large=a["large"],mapped=g["mapped"],retained=g["measured"],correct=g["hit"],
                        severe=g["large"]))
    return out


def fractional_delta(draws,later,first):
    # Each event contributes a whole count but a possibly fractional success.
    def rate(items):
        v=np.asarray(items,float)
        require(v.shape==(draws.n,2) and np.isfinite(v).all() and
                np.all(v[:,0]<=v[:,1]+1.e-8) and np.min(v)>=0,"paired frame value")
        sums=draws.counts@v
        r=np.divide(sums[:,0],sums[:,1],out=np.full(len(sums),np.nan),where=sums[:,1]>0)
        return r,ratio(v[:,0].sum().item(),v[:,1].sum().item())
    a,avg=rate(later)
    b,base=rate(first)
    diff=a-b
    return dict(change=round(avg-base,7)if avg is not None and base is not None else None,
                interval=interval(diff),samples=int(np.isfinite(diff).sum()))


def paired(kind,records):
    groups=defaultdict(lambda:defaultdict(list))
    for r in records:
        groups[(r["game"],r["period"],r["event"],r["base"])][r["role"]].append(r)
    subset=[(k[0],r["same"][0],r["later"])for k,r in groups.items()if len(r["same"])==1 and r["later"]]
    require(len(subset)==load(source.INDEX)["groups"][kind]["counts"]["paired"],"exposure groups")
    def entry(frame,k):
        p=frame["result"][k]
        return dict(mapped=p["mapped"],given=ratio(p["measured"],frame["ref"]),
                    within=ratio(p["hit"],frame["ref"]),severe=ratio(p["large"],frame["ref"]))
    def linked(method):
        per_game=defaultdict(Counter)
        for game,first,later in subset:
            counter=per_game[game]
            counter.update(events=1,subsequent=len(later))
            a=entry(first,method)
            b=[entry(r,method)for r in later]
            for key in PAIR:
                vals=[q[key]for q in b if q[key] is not None]
                if a[key]is None or not vals:continue
                counter[key+"N"]+=1
                counter[key+"First"]+=a[key]
                counter[key+"Later"]+=sum(vals)/len(vals)
        return [dict(split=kind,game=name,method=method,events=q["events"],subsequent=q["subsequent"],
                     **{k+s:round(q[k+s],8) for k in PAIR for s in ("N","First","Later")})
                for name,q in sorted(per_game.items())]
    summary_rows=[]
    main={}
    for k in audit.METHODS:
        counts=linked(k)
        summary_rows.extend(counts)
        d=GameDraws(len(counts))
        report=dict(games=len(counts),events=len(subset),subsequent=sum(m["subsequent"]for m in counts))
        for key in PAIR:
            earlier=[(s[key+"First"],s[key+"N"])for s in counts]
            later=[(s[key+"Later"],s[key+"N"])for s in counts]
            n=sum(b for _,b in earlier)
            report[key]=dict(n=n,first=ratio(sum(a for a,_ in earlier),n),later=ratio(sum(a for a,_ in later),n),
                             change=fractional_delta(d,later,earlier))
        main[k]=report
    return main,summary_rows


def resize_rows():
    index=load(resize.INDEX)
    table=[]
    results={}
    for kind in source.GROUPS:
        d=resize.read(kind)
        records=d["rows"]
        info=index["trials"][kind]["info"]
        expect=resize.items(kind)
        require([(r["game"],r["role"],r["i"])for r in expect]==
                [(r["game"],r["role"],r["i"])for r in records],"resizing cases")
        views={}
        for role in ("all","same","later"):
            sample=[r for r in records if role=="all"or r["role"]==role]
            summary={k:total(r["metrics"][k]for r in sample)for k in resize.ARMS}
            a,b=(summary[k]for k in resize.ARMS)
            require(a["ref"]==b["ref"]and b["bothTen"]<=min(a["ten"],b["ten"])and
                    b["bothHit"]<=min(a["hit"],b["hit"]),"common resizing responses")
            if role=="all":require(summary==d["totals"],"resizing totals")
            games=sorted(set(r["game"]for r in sample))
            draw=GameDraws(len(games))
            grouped=[total([r["metrics"]["original"]for r in sample if r["game"]==g])for g in games]
            second=[total([r["metrics"]["square"]for r in sample if r["game"]==g])for g in games]
            def delta(k):
                return draw.delta(((r[k],r["ref"])for r in second),((r[k],r["ref"])for r in grouped))
            views[role]=dict(games=len(games),data=summary,ten=delta("ten"),hit=delta("hit"))
        results[kind]=dict(scope=info,views=views)
        for r in records:
            for arm in resize.ARMS:
                table.append(dict(split=kind,game=r["game"],role=r["role"],image=r["i"],arm=arm,
                                  **r["metrics"][arm]))
    return results,table


def metadata(device):
    data=load(source.INDEX)
    parity=load(image.preflight(device))
    counts={k:r["counts"]for k,r in data["groups"].items()}
    require(data["version"]==source.version()and parity["data"]==file_hash(source.INDEX),"input inventory")
    baseline=load(app.PREFLIGHT)
    app.verify(baseline,dict(source=app.stamps(app.version()),original=file_hash(CACHE/"fieldmarks"/"sn"/"0000.json")))
    return dict(device=parity["device"],framework=parity["torch"],unique=data["unique"],
                checks={k:{z:q[z]for z in ("reference","repeat")}for k,q in parity["checks"].items()},
                baseline={k:baseline[k]for k in ("inputs","matrices","exact")},
                counts=counts,replications=compare.collect(),trees=risk.TREES,repetitions=REPETITIONS)


def complete(kind,device,doc):
    rows=audit.read(kind,device,audit.version())
    if kind in audit.COLD:
        require(compare.review(kind,rows)==doc["replications"][kind],"changed field baseline")
    table=games(kind,rows)
    by_confidence=buckets(kind,rows)
    result=dict(categories=sections(kind,rows),confidence=by_confidence)
    contrasts=[]
    if kind in source.GROUPS:
        result["draws"]=sampling(table)
        result["events"],contrasts=paired(kind,rows)
        known=doc["counts"][kind]
        for k in ("same","later","earlier"):
            require(known[k]==result["categories"][k]["population"]["images"],"exposure denominator")
        if kind=="valid":
            selection=load(risk.TUNE)
            pop=result["categories"]["all"]
            require(pop["population"]["refs"]==selection["population"]["ref"],"validation count")
            for m,cut in (("gate",selection["cut"]),("any",-200)):
                choice=next(t for t in selection["settings"]if t["cut"]==cut)
                z=pop["methods"][m]
                require(z["mapped"]==choice["images"] and all(choice[k]==z[k]for k in ("measured","hit","large")),
                        "threshold replay")
    return result,table,contrasts


def signature(kinds,device):
    return dict(code=version(),device=device,inputs={k:file_hash(audit.path(k))for k in kinds},
                fit=file_hash(risk.TRAIN),tune=file_hash(risk.TUNE),resize={k:file_hash(resize.result(k))for k in resize.SETS})


def run(device,partial=False):
    kinds=[k for k in audit.SPEC if audit.path(k).is_file()]
    require(kinds and (partial or kinds==list(audit.SPEC)),"no partial score tables")
    stamps=signature(kinds,device)
    meta=metadata(device)
    training=load(risk.TRAIN)["summary"]
    chosen=risk.chosen(device)
    tune=load(risk.TUNE)
    selection=dict(population=tune["population"],cut=chosen,study=tune["settings"],training=training)
    exposure=[]
    games=[]
    confidence=[]
    archive={}
    for kind in kinds:
        group,table,events=complete(kind,device,meta)
        archive[kind]=group
        games.extend(table)
        exposure.extend(events)
        confidence.extend(group["confidence"])
        print("stills",kind,len(table),len(events),flush=True)
    resizes,examples=resize_rows()
    tables={}
    for key,table in zip(FILES,[games,tune["settings"],exposure,examples,confidence],strict=True):
        p=TABLES/(key+".json")
        require(table,"no entries "+key)
        save(p,table)
        tables[key]=file_hash(p)
    save(REPORT,dict(source=stamps,outputs=tables,summary=dict(info=meta,tuning=selection,photos=archive,
                    resize=resizes,kinds=kinds,complete=kinds==list(audit.SPEC))))


def collect(final=True):
    saved=load(REPORT)
    data=saved["summary"]
    require(not final or data["complete"]and data["kinds"]==list(audit.SPEC),"incomplete photograph scores")
    require(saved["source"]==signature(data["kinds"],data["info"]["device"])and
            all(file_hash(TABLES/(k+".json"))==saved["outputs"][k]for k in FILES),"stills summary identity")
    return data


def tables():
    return {key+".csv":load(TABLES/(key+".json"))for key in FILES}


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--device",choices=("mps","cpu"),default="mps")
    cli.add_argument("--partial",action="store_true")
    args=cli.parse_args()
    run(args.device,args.partial)

