"""Pass agreement in two overlapping releases, clustered by real match."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import OUT, ratio, load
import source_pass as src

TAG=src.TAG
METRICS=("counter","success")
SEED=271919
RESAMPLES=10000


def dist(data):
    if not len(data):return dict(n=0,p50=None,p90=None)
    q=np.percentile(data,[50,90]).round(6)
    return dict(n=len(data),p50=float(q[0]),p90=float(q[1]))


def compare(c,key,ci):
    both,one,two,neither=(c[key+j]for j in ("Both","Wy","Sb","None"))
    if both+one+two+neither!=c["pairs"]-c["noPairLabels"]:
        raise ValueError("unlabelled observations")
    hit1=both+one
    hit2=both+two
    yes="Tag"if key=="counter"else "Ok"
    all1,all2=(c[k+yes]for k in ("wy","sb"))
    assert all1>=hit1 and all2>=hit2
    n=both+one+two+neither
    return dict(total=n,both=both,union=both+one+two,wy=one,sb=two,neither=neither,
                positive=ratio(2*both,hit1+hit2),anyOverlap=ratio(both,both+one+two),
                agree=ratio(both+neither,n),interval=ci,outsideWy=all1-hit1,outsideSb=all2-hit2,
                includedWy=hit1,includedSb=hit2,totalWy=all1,totalSb=all2)


def resample(rows,key,weights):
    m=np.array([[q[key+k]for k in ("Both","Wy","Sb")]for q in rows],float)
    yes,a,b=(weights@m).T
    any_count=2*yes+a+b
    ok=any_count>0
    if not ok.any():return None
    return np.round(np.percentile(2*yes[ok]/any_count[ok],[2.5,97.5]),7).tolist()


def counts(r,arm):
    c=Counter()
    for p in r["phases"]:
        c.update(p["scores"][arm]["counts"])
    return c


def measure(series,arm,weights):
    raw=[counts(r,arm)for r in series]
    c=Counter()
    for r in raw:c.update(r)
    source=[p["scores"][arm]for q in series for p in q["phases"]]
    stats={k:dist([d for v in source for d in v[k]])for k in ("start","end","delay")}
    assert stats["delay"]["n"]==stats["start"]["n"]==c["pairs"]
    assert stats["end"]["n"]==c["endCount"]==c["successBoth"]
    results={k:compare(c,k,resample(raw,k,weights))for k in METRICS}
    return dict(**results,**stats,wy=c["wy"],sb=c["sb"],unknown=c["unknown"],unscored=c["noPairLabels"],
                paired=c["pairs"],endFive=c["end5"],measured=c["angles"],direction=c["near"],
                bothTaggedGames=sum(q["counterBoth"]>0 for q in raw),matches=len(raw),
                coverageWy=ratio(c["pairs"],c["wy"]),coverageSb=ratio(c["pairs"],c["sb"]))


def group(series):
    n=len(series)
    indexes=np.random.default_rng(SEED).multinomial(n,[1/n]*n,size=RESAMPLES).astype(float)
    measures={a:measure(series,a,indexes)for a in src.CONFIG}
    before=np.array([counts(q,"after")["pairs"]for q in series])
    later=np.array([counts(q,"prefix")["pairs"]for q in series])
    assert all(measures["after"][k]==measures["prefix"][k]for k in ("wy","sb"))
    paired=measures["prefix"]["paired"]-measures["after"]["paired"]
    obj=indexes@np.array(later-before,dtype=float)
    phases=[p for r in series for p in r["phases"]]
    return dict(arms=measures,n=n,phases=len(phases),usable=sum(p["tune"]>=12 for p in phases),
                shifts=dist([p["lag"]for p in phases if p["tune"]>=12]),
                delta=paired,improved=int((later>before).sum()),worse=int((later<before).sum()),
                interval=np.percentile(obj,[2.5,97.5]).round(3).tolist())


def collect():
    sig=src.version()
    rows=[src.read(int(p.stem),sig)for p in sorted((OUT/TAG).glob("*.json"))]
    if len({p["other"]for p in rows})!=100 or Counter(x["competition"]for x in rows)!={28:64,795:36}:
        raise ValueError("wrong paired competitions")
    return {k:group([r for r in rows if not code or r["competition"]==code])
            for k,code in (("all",None),("cup",28),("league",795))}


def rows(data):
    for cohort,v in data.items():
        for arm,q in v["arms"].items():
            for name in METRICS:
                value=q[name]
                ci=value["interval"]or[None,None]
                yield dict(cohort=cohort,arm=arm,measure=name,
                    **{k:x for k,x in q.items()if not isinstance(x,dict)},
                    **{("pair"+k[0].upper()+k[1:]):x for k,x in value.items()if k!="interval"},
                    lower=ci[0],upper=ci[1],
                    **{field+"_"+p:x for field in ("delay","start","end") for p,x in q[field].items()})


def actor_stats(rows,weights,arm,kind):
    cols=("n","wy","sb","both","outcome")
    m=np.array([[q["arms"][arm][kind].get(k,0)for k in cols]for q in rows],float)
    n,a,b,c,same=map(int,m.sum(axis=0))
    _,left,right,hit,_=(weights@m).T
    mask=(left+right)>0
    ci=np.percentile(2*hit[mask]/(left[mask]+right[mask]),[2.5,97.5]).round(7).tolist()if mask.any()else None
    if not 0<=c<=min(a,b)<=max(a,b)<=n or a+b-c>n:raise ValueError("actor contingency")
    return dict(total=n,wy=a,sb=b,both=c,union=a+b-c,positive=ratio(2*c,a+b),
                interval=ci,agree=ratio(same,n)if kind!="end"else None,confirmed=same)


def add_actors(data):
    import source_actor as direct
    rev=direct.revision()
    full=[]
    for path in sorted((OUT/direct.TAG).glob("*.json")):
        r=load(path)
        if path.stem!=str(r["key"])or r["revision"]!=rev:raise ValueError("actor run")
        full.append(r)
    if len(full)!=100:raise ValueError("identity matching incomplete")
    for name,comp in [("all",None),("cup",28),("league",795)]:
        cohort=data[name]
        items=[r for r in full if comp is None or r["competition"]==comp]
        n=cohort["n"]
        if len(items)!=n:raise ValueError("cohort size")
        weights=np.random.default_rng(SEED).multinomial(n,[1/n]*n,size=RESAMPLES).astype(float)
        actors={}
        for method in direct.ARMS:
            by_name={key:actor_stats(items,weights,method,key)for key in direct.SLICES}
            info=Counter()
            for r in items:info.update(r["arms"][method]["meta"])
            expected=cohort["arms"][method]
            all_=by_name["full"]
            assert all_["total"]==expected["counter"]["total"] and all_["interval"]==expected["counter"]["interval"]
            assert all_["agree"]==expected["success"]["agree"] and all_["both"]==expected["counter"]["both"]
            assert info["total"]==expected["paired"] and info["same"]>=by_name["names"]["total"]
            for k in ("wy","sb"):
                assert by_name["names"][k]==info[k+"Eligible"]
                assert by_name["names"]["both"]<=info[k+"Around"]<=info[k+"Eligible"]
            actors[method]=dict(info=info,tests=by_name)
        cohort["actors"]=actors
    return data


def actor_rows(data):
    for cohort,d in data.items():
        for arm,entry in d["actors"].items():
            for kind,q in entry["tests"].items():
                ci=q["interval"]or [None,None]
                yield dict(cohort=cohort,arm=arm,sample=kind,lower=ci[0],upper=ci[1],
                       **{k:v for k,v in q.items()if k!="interval"},
                       **{"arm_"+k:v for k,v in entry["info"].items()})



if __name__=="__main__":
    data=add_actors(collect())
    for k,v in data.items():
        print(k,"summary",{i:q for i,q in v.items()if i!="arms"})
        for arm in ("main","prefix"):
            q=v["arms"][arm]
            print(arm,q["paired"],q["counter"],q["success"]["agree"],q["end"],q["direction"],q["measured"])
    print("rows",len(list(rows(data))),len(list(actor_rows(data))))


