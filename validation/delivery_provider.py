"""Compare fixed tracking cues with provider tags and with the board over the whole game."""
from __future__ import annotations
from itertools import product
import time
import numpy as np

from common import OUT,HERE,guard,save,load,file_hash
from delivery_tuning import METHODS,PAIRED,STYLES,require,labels,review,board
import delivery_tuning as tuning
import route_score as routes

TAG="delivery-provider"
FILE=OUT/TAG/"comparisons.json"
VARIANTS=routes.SETS
RANKS=routes.LEVELS
KEYS=("scene","side","track","other","id","from","t")


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_PROVIDER.md","delivery_provider.py","delivery_tuning.py",
        "delivery_score.py","delivery_truth.py","route_tags.py","route_score.py","counter_board.py",
        "camera_inventory.py","common.py")])


def signature():
    return dict(code=version(),tags=routes.version(),inputs=routes.t.b.version(),
        study=tuning.signature(),frozen=file_hash(tuning.FILE),
        archives={key:[file_hash(routes.path(key,arm))for arm in routes.t.b.ARMS]for key in routes.t.b.keys()})


def public_sets(ref,rows):
    require(len(rows)==len(ref["seq"])==len({q["id"]for q in rows})and
        all(all(a[k]==b[k]for k in KEYS)for a,b in zip(rows,ref["seq"],strict=True)),"aligned pass evidence")
    all_records={q["id"]for q in rows}
    flags={}
    agreement=[]
    for kind,variant in product(STYLES,VARIANTS):
        truth={q["id"]for q in rows if q["checks"]["actor"][kind]is True}
        measurable={q["id"]for q in rows if q["checks"]["actor"][kind]is not None}
        target={i for (i,)in ref[variant][kind]}
        missing={i for (i,)in ref["missing"][variant][kind]}
        require(target<=all_records and missing<=all_records and not target&missing,"reference accounting")
        common=measurable-missing
        both=target&truth
        new=target&common-truth
        old=truth&common-target
        neither=common-(target|truth)
        require(sum(map(len,(both,new,old,neither)))==len(common),"reference partition")
        agreement.append(dict(kind=kind,variant=variant,n=len(rows),measured=len(measurable),true=len(truth),
             ref=len(target),unknown=len(missing),common=len(common),both=len(both),provider=len(new),
             position=len(old),negative=len(neither)))
        flags[kind,variant]=dict(target=target,missing=missing,truth=truth,both=both,new=new,old=old)
    return flags,agreement


def groups(answers,kind,links):
    # Clock links are computed before selecting a style and remain unchanged at all ranks.
    predicted={}
    for i,answer in enumerate(answers):
        card=answer["seen"]
        if kind not in card["eligible"]or kind not in card["alone"]:continue
        claimed=kind in card["best"]
        rank=1+int(len(card["best"])==1)if claimed else 0
        predicted[i]=rank
    groups=[]
    for rank in range(len(RANKS)):
        claims={i for i,z in predicted.items()if z>=rank}
        confirmed={links[i]for i in claims if i in links}
        require(len(confirmed)==len(claims&links.keys()),"no duplicate claims")
        groups.append((len(claims),confirmed))
    return groups


def condition(points,ordered,prior,flags,links):
    target=flags["target"]
    found=target&ordered
    neither=ordered-flags["missing"]-target
    unresolved=ordered&flags["missing"]
    result=dict(pred=points,linked=len(ordered),ref=len(target),tp=len(found),unknown=len(unresolved),
        rejected=len(neither),both=len(ordered&flags["both"]),position=len(ordered&flags["old"]),
        provider=len(ordered&flags["new"]),attributed=len(ordered&flags["truth"]),
        available=len(target&links),geoUnknown=len(found-flags["new"]-flags["both"]))
    require(result["tp"]+result["unknown"]+result["rejected"]==result["linked"]<=result["pred"]and
        result["tp"]==result["provider"]+result["both"]+result["geoUnknown"]and
        result["tp"]<=result["available"]<=result["ref"],"attribution partition")
    if prior is not None:
        order=sorted(target)
        earlier={order[i]for i in prior["found"]}
        require(len(earlier)==prior["tp"]and prior["ref"]==len(order)and
           prior["evidence"]==result["available"]and prior["unscored"]==len(flags["missing"]),
           "continuous reference parity")
        result.update(history=prior["tp"],issued=prior["pred"],overlap=len(found&earlier))
    return result,dict(ref=len(target),pred=points,items=found)


def previous(key,method,seen,signature,events,links,rows):
    arm=method if seen else dict(native="complete",long="completeLong").get(method)
    if arm is None:return {}
    bank=routes.t.b.read(key,arm,signature["inputs"])
    prior=routes.read(key,arm,signature["tags"])
    require([q for q in bank["events"]if q["type"]=="pass"]==events,"same pass recordings")
    require((prior["passes"]["tp"],prior["passes"]["ref"],prior["passes"]["pred"])==
        (len(links),len(rows),len(events)),"same reference links")
    return prior["stats"]


def evaluate(key,signature,meta,items):
    rows=labels.read(key,meta[0][1]["revision"])["rows"]
    ref=routes.labels.tags(load(board.BASE/(key+".json")))
    flags,agreements=public_sets(ref,rows)
    results=[]
    changes=[]
    live={}
    for seen,method in product((True,False),METHODS):
        events,answers=tuning.load_record(key,seen,method,meta)
        links={i:rows[j]["id"]for i,j in review.correspond(events,rows,"600").items()}
        old=previous(key,method,seen,signature,events,links,rows)
        base=next(q for q in items if q["key"]==key and q["seen"]==seen)
        trial=next(q for q in base["trials"]if q["method"]==method)
        compared={t["kind"]:t for t in trial["metrics"]if t["view"]=="seen"and t["gate"]=="600"}
        for kind in STYLES:
            ranks=groups(answers["answers"],kind,links)
            for variant,(level,(calls,records))in product(VARIANTS,zip(RANKS,ranks,strict=True)):
                earlier=old[level][variant][kind]if old else None
                row,match=condition(calls,records,earlier,flags[kind,variant],set(links.values()))
                u=compared[kind]
                n,h={"eligible":("qualified","tp"),"top":("top","best"),"only":("soloTop","sole")}[level]
                require((row["pred"],row["attributed"])==(u[n],u[h]),"same geometry conclusions")
                results.append(dict(kind=kind,variant=variant,method=method,seen=seen,level=level,**row))
                if level=="eligible":live[seen,method,variant,kind]=match
    for seen,variant,kind,(first,second)in product((True,False),VARIANTS,STYLES,PAIRED):
        diff=tuning.retention(live[seen,first,variant,kind],live[seen,second,variant,kind])
        changes.append(dict(seen=seen,variant=variant,kind=kind,base=first,other=second,**diff))
    return dict(key=key,agreements=agreements,results=results,changes=changes)

def compare(items):
    results=[]
    for variant in VARIANTS:
        group=[dict(sport="skill",seen=seen,changes=[
            q for q in v["changes"]if q["variant"]==variant and q["seen"]==seen])
            for v,seen in product(items,(True,False))]
        for seen in (True,False):
            draws=np.random.default_rng(281223).multinomial(20,np.repeat(.05,20),size=tuning.ITER)
            for (a,b),kind in product(PAIRED,STYLES):
                parts=[q for r in group if r["seen"]==seen for q in r["changes"]
                    if (q["base"],q["other"],q["kind"])==(a,b,kind)]
                require(len(parts)==20,"provider bootstraps")
                sums={k:sum(q[k]for q in parts)for k in ("ref","pred","later","same","loss","gain")}
                results.append(dict(variant=variant,seen=seen,base=a,other=b,kind=kind,**sums,**tuning.delta(parts,draws)))
    return results


def read():
    q=load(FILE)
    data=q["items"]
    require(q["signature"]==signature()and [v["key"]for v in data]==routes.t.b.keys(),"20 signed provider comparisons")
    require(q["summary"]==compare(data)and len(q["summary"])==100 and
      all((len(v["agreements"]),len(v["results"]),len(v["changes"]))==(10,240,100)for v in data),
      "all provider comparisons")
    return data,q["summary"]


def main():
    start=time.monotonic()
    if not FILE.exists():
        stamp=signature()
        prior,_=tuning.read()
        meta=tuning.namesets()
        group=[]
        for key in routes.t.b.keys():
            group.append(evaluate(key,stamp,meta,prior))
            print(key,len(group),round(time.monotonic()-start,2),flush=True)
        require(stamp==signature()and meta==tuning.namesets(),"frozen comparisons")
        save(FILE,dict(signature=stamp,items=group,summary=compare(group)))
    data,summary=read()
    print(len(data),len(summary),flush=True)


if __name__=="__main__":main()
