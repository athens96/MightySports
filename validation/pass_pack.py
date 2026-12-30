"""Pass timing diagnostics by feed, match and gate. No per-event data leave scratch."""
from __future__ import annotations

from collections import defaultdict
import numpy as np

from common import summarize
import pass_grid as experiment
import score_pass_grid as check

TAG=check.TAG
METHODS=experiment.ALL
STEPS=check.STAGES
ORDER=("seen","full","seenEnds","fullEnds","aligned","utc","metrica")
SIZES={"seen":(20,13449),"full":(20,13449),"seenEnds":(20,12450),"fullEnds":(20,12450),
       "aligned":(7,4693),"utc":(7,4693),"metrica":(1,1121)}
CATEGORIES={"high":("heights","h"),"low":("heights","f"),"line":("line","Y"),"plain":("line","N")}
COMPARISONS=(("native","wide"),("native","firstNear"),("native","first"),
             ("firstNear","first"),("wide","first"),("firstNear","secondNear"),
             ("first","second"),("first","either"),("first","both"),("first","early"),
             ("first","vote"),("either","both"),("wide","vote"))
REPEATS=10_000
RATIOS=("precision","recall","f1")


def observations():
    rev=check.version()
    grouped=defaultdict(list)
    for key,seen in experiment.variants():
        record=check.checked(key,seen,rev)
        for label,q in record["results"].items():
            grouped[label].append(dict(key=key,title=record["title"],details=record["conditions"],**q))
    if set(grouped)!=set(ORDER):
        raise ValueError("missing source")
    for name,rows in grouped.items():
        if (len(rows),sum(q["labels"]for q in rows))!=SIZES[name] or len({q["key"]for q in rows})!=len(rows):
            raise ValueError("missing or redundant matches")
        for q in rows:
            if len(q["line"])!=q["labels"]or len(q["heights"])!=q["labels"]:
                raise ValueError("missing category")
    if any([r["key"]for r in grouped[a]]!=[r["key"]for r in grouped[b]] for a,b in
           (("seen","full"),("seenEnds","fullEnds"),("seen","seenEnds"),("aligned","utc"))):
        raise ValueError("different match order")
    for a,b in (("seen","full"),("seenEnds","fullEnds"),("aligned","utc")):
        for s,t in zip(grouped[a],grouped[b],strict=True):
            if (s["line"],s["heights"])!=(t["line"],t["heights"]):
                raise ValueError("different reference corpus")
    return grouped


def quantiles(records,key):
    pieces=[(int(ms),n)for q in records for ms,n in q[key].items()]
    if not pieces:
        return dict(median=None,p90=None,mean=None)
    times=np.repeat([v for v,n in pieces],[n for v,n in pieces])
    median,p90=np.quantile(times,[.5,.9])
    return dict(median=round(float(median),2),p90=round(float(p90),2),mean=round(float(times.mean()),2))


def flags(sequence):
    return np.frombuffer(sequence.encode("ascii"),dtype=np.uint8)-ord("0")


def counts(steps):
    return {name:int(np.count_nonzero(steps>=i)) for i,name in enumerate(STEPS,1)}


def metric(rows,method):
    items=[r["methods"][method]for r in rows]
    q=summarize(r["score"]for r in items)
    details=[r["details"][method]for r in rows]
    group={k:sum(d[k]for d in details)for k in details[0]}
    hits="".join(v["hits"]for v in items)
    if len(hits)!=q["ref"]or hits.count("1")!=q["tp"]:
        raise ValueError("unpaired references")
    bands={}
    for name,(field,code)in CATEGORIES.items():
        values="".join(v[field]for v in rows)
        n=values.count(code)
        if n:
            bands[name]=[sum(a=="1"and b==code for a,b in zip(hits,values,strict=True)),n]
    resolution={"tight":sum(r["tight"]for r in items),"loose":sum(r["loose"]for r in items)}
    result=dict(score=q,delay=quantiles(items,"delays"),hitDelay=quantiles(items,"foundDelays"),
                diagnostic=group,band=bands,**resolution)
    if rows[0]["ends"]:
        result["sequences"]={k:{m:sum(r["windows"][k][m]for r in items)for m in ("n","all","chain")}
                              for k in check.combos.GROUPS}
        if method in experiment.TIMERS and "levels"in items[0]:
            result["contacts"]={field:counts(flags("".join(x["levels"][i]for x in items)))
                               for i,field in enumerate(check.FIELDS)}
            if result["contacts"]["both"]["contact"]<q["tp"]:
                raise ValueError("unmatched contact count")
    return result


def distributions(rows,methods=METHODS):
    mass=len(rows)
    if mass<2:
        return None
    weights=np.random.default_rng(761083+mass).multinomial(mass,[1/mass]*mass,size=REPEATS)
    values={}
    for method in methods:
        t=np.array([[q["methods"][method]["score"][k] for k in ("tp","pred","ref")]for q in rows])
        h,p,n=(weights@t).T
        if np.any(p==0)or np.any(n==0):
            raise ValueError("zero denominator")
        values[method]=np.column_stack((h/p,h/n,2*h/(p+n)))
    return values


def membership(row,left,right):
    x,y=(flags(row["methods"][k]["hits"])for k in (left,right))
    return x+2*y


def paired(rows,left,right,summary,distribution):
    combinations=[membership(r,left,right)for r in rows]
    events=np.concatenate(combinations)
    counts4=np.bincount(events,minlength=4).tolist()
    delta=[int(np.sum(e==2)-np.sum(e==1)) for e in combinations]
    hits=counts4[3]
    a,b=(summary[k]["score"]for k in (left,right))
    if (hits+counts4[1],hits+counts4[2],sum(counts4),sum(delta))!=(a["tp"],b["tp"],a["ref"],b["tp"]-a["tp"]):
        raise ValueError("different matching population")
    ranges={}
    for i,k in enumerate(RATIOS):
        bounds=None
        if distribution is not None:
            draws=distribution[right][:,i]-distribution[left][:,i]
            bounds=np.quantile(draws,[.025,.975]).round(7).tolist()
        ranges[k]=dict(delta=round(b[k]-a[k],7),ci=bounds)
    out=dict(left=left,right=right,both=hits,leftOnly=counts4[1],rightOnly=counts4[2],
             neither=counts4[0],differences=ranges,
             more=sum(v>0 for v in delta),fewer=sum(v<0 for v in delta),same=delta.count(0))
    if rows[0]["ends"]:
        for name,source,mask in (("lost",right,events==1),("gained",left,events==2)):
            if source in experiment.TIMERS and "levels"in rows[0]["methods"][source]:
                level=flags("".join(r["methods"][source]["levels"][2]for r in rows))
                out[name]=np.bincount(level[mask],minlength=6).tolist()
    return out


def aggregate(rows):
    result={k:metric(rows,k)for k in METHODS}
    labels=[dict(key=r["key"],title=r["title"],scores={k:r["methods"][k]["score"]for k in METHODS})
            for r in rows]
    draws=distributions(rows)
    pairs=[paired(rows,a,b,result,draws) for a,b in COMPARISONS]
    return dict(matches=labels,methods=result,pairs=pairs,ends=rows[0]["ends"])


def collect():
    groups=observations()
    return dict(groups={k:aggregate(groups[k])for k in ORDER},repeats=REPEATS)


def csv_rows():
    for label,rows in observations().items():
        for row in rows:
            for k,x in row["methods"].items():
                d=metric([row],k)
                out=dict(key=row["key"],arm=label,method=k,**d["score"],tight=d["tight"],loose=d["loose"],
                         delay_ms=d["delay"]["median"],p90_ms=d["delay"]["p90"],mean_ms=d["delay"]["mean"],
                         matched_delay_ms=d["hitDelay"]["median"],**d["diagnostic"])
                for name,(h,n)in d["band"].items():
                    out[name+"_hit"]=h
                    out[name+"_n"]=n
                for kind,v in d.get("contacts",{}).items():
                    out.update({kind+"_"+field:value for field,value in v.items()})
                for kind,v in d.get("sequences",{}).items():
                    out.update({kind+"_"+field:value for field,value in v.items()})
                yield out


def pairs_csv():
    for name,rows in observations().items():
        for r in rows:
            for a,b in COMPARISONS:
                mask=membership(r,a,b)
                neither,x,y,both=np.bincount(mask,minlength=4).tolist()
                item=dict(key=r["key"],arm=name,left=a,right=b,both=both,left_only=x,right_only=y,neither=neither)
                if r["ends"]:
                    for method,value,k in ((a,2,"right_only"),(b,1,"left_only")):
                        if method in experiment.TIMERS:
                            level=flags(r["methods"][method]["levels"][2])
                            reasons=np.bincount(level[mask==value],minlength=6).tolist()
                            item.update({k+"_stop_"+stage:n for stage,n in zip((*STEPS,"link"),reasons,strict=True)})
                yield item


if __name__=="__main__":
    d=collect()
    for key,p in d["groups"].items():
        print(key,len(p["matches"]),p["methods"]["first"]["score"],flush=True)
    print("csv",sum(1 for r in csv_rows()),sum(1 for r in pairs_csv()),flush=True)

