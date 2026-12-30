"""Recalculate the 3-D report from the numerical arrays before emitting aggregate data."""
from __future__ import annotations

import itertools
import numpy as np
from common import CACHE,OUT,load
import apidis_depth as depth
import apidis_reference as truth

TAG=depth.TAG
COUNT=4500
SOURCES={"app":depth.ALL,"manual":depth.ARMS}
BINS=("slow","middle","fast")
THRESHOLDS=(3.,8.)
METRICS=("error","vertical","floor","inImage","wait")


def displacement(points):
    indices=np.arange(len(points))
    lo=np.maximum(indices-2,0)
    hi=np.minimum(indices+2,len(points)-1)
    return np.linalg.norm(points[hi]-points[lo],axis=1)*25/(hi-lo)


def span(counts):
    return max((len(list(g))for flag,g in itertools.groupby(counts)if flag),default=0)


def verify(doc,arrays,target,shots):
    # Re-count from local coordinates, independent of the original reduction and encoded state strings.
    assert np.array_equal(arrays["target"],target)
    assert len(target)==COUNT and np.isfinite(target).all()
    d=arrays["xyz"]-target
    on=np.isfinite(d).all(1)
    n=arrays["support"]
    assert np.array_equal(n,arrays["mask"].sum(1)) and np.array_equal(on,n>=2)
    many=arrays["count"]>=2
    assert np.all(n<=arrays["rays"]) and np.all(arrays["rays"]<=arrays["count"])
    dist=np.sqrt((d*d).sum(1))
    good=on&(dist<=.5)
    total=doc["total"]
    assert total["n"]==COUNT and total["calls"]==on.sum() and total["hit"]==good.sum()
    assert total["strong"]==(n>=3).sum() and total["strongHits"]==((n>=3)&good).sum()
    assert total["enough"]==many.sum() and total["calls"]==total["strong"]+total["singlePair"]
    assert total["close"]==np.sum(dist<=.25) and total["coarse"]==np.sum(dist<=1.)
    assert np.max(arrays["reproject"][on],initial=0)<=12.0001
    for metric,vals in (("error",dist),("vertical",np.abs(d[:,2])),
                        ("floor",np.sqrt((d[:,:2]**2).sum(1))),
                        ("wait",arrays["delay"]*.001),("inImage",arrays["reproject"])):
        x=vals[on]
        if not len(x):
            assert all(s is None for s in total[metric].values())
        else:
            stats=dict(median=np.median(x),p90=np.percentile(x,90),mean=np.mean(x))
            for k,y in stats.items():
                assert abs(total[metric][k]-y)<.0000051
    states="".join(np.select([good,on,many],["A","B","C"],default="D"))
    assert doc["states"]==states
    c=doc["continuous"]
    assert c["close"]==span(good) and c["longest"]==span(on) and c["holes"]==span(~on)
    assert c["paired"]==np.sum(on[1:]&on[:-1])
    assert c["blocks"]==np.sum(on&(~np.r_[False,on[:-1]]))
    def group(mask):
        out=mask&on
        return dict(n=int(mask.sum()),enough=int((mask&many).sum()),calls=int(out.sum()),hit=int((good&mask).sum()),
                    median=round(float(np.median(dist[out])),5)if out.any()else None)
    bucket=np.digitize(displacement(target),THRESHOLDS)
    strata={k:group(bucket==i)for i,k in enumerate(BINS)}
    assert all(sum(r[k]for r in strata.values())==total[k]for k in ("n","enough","calls","hit"))
    around=[dict(ms=s["ms"],**group(np.abs(np.arange(COUNT)*40-s["ms"])<=600))for s in shots]
    return dict(**doc,speeds=strata,shots=around)


def part(key,target,shots):
    d=load(OUT/TAG/(key+".json"))
    assert d["manual"]==(key=="manual") and d["n"]==COUNT and d["marked"]==4226
    assert d["loop"]["total"]==COUNT and d["loop"]["worst"]<1e-6
    assert sum(r["n"]for r in d["landmarks"])==154
    assert list(d["modes"])==list(SOURCES[key])
    results={}
    for mode,entry in d["modes"].items():
        with np.load(CACHE/TAG/f"{key}-{mode}.npz")as z:
            results[mode]=verify(entry,dict(z),target,shots)
    return d,results


def collect():
    target=depth.truth()
    shots=load(CACHE/truth.TAG/"shots.json")
    shared=None
    data={}
    for key in SOURCES:
        doc,data[key]=part(key,target,shots)
        info={k:doc[k]for k in ("version","n","marked","landmarks","loop")}
        if shared is not None and shared!=info:
            raise ValueError("clock or implementation change")
        shared=info
    return dict(**shared,inputs=data)


def metrics_rows(summary):
    for key,group in summary["inputs"].items():
        for mode,d in group.items():
            for subset in ("total","marked","single"):
                sample=d[subset]
                row=dict(input=key,method=mode,reference=subset,**{k:v for k,v in sample.items()if k not in METRICS})
                for k in METRICS:
                    row.update({f"{k}_{f}":n for f,n in sample[k].items()})
                if subset=="total":
                    row.update({f"run_{k}":v for k,v in d["continuous"].items()if k!="delta"})
                    row.update({f"delta_{f}":n for f,n in d["continuous"]["delta"].items()})
                yield row


def timeline_rows(summary):
    for key,group in summary["inputs"].items():
        for mode,d in group.items():
            for start in range(0,COUNT,25):
                piece=d["states"][start:start+25]
                yield dict(input=key,method=mode,start_second=start//25,within_half_m=piece.count("A"),
                           above_half_m=piece.count("B"),no_solution=piece.count("C"),under_two_views=piece.count("D"))


def diagnostic_rows(summary):
    for key,group in summary["inputs"].items():
        for mode,d in group.items():
            for bin_name,r in d["speeds"].items():
                yield dict(input=key,method=mode,group="displacement",band=bin_name,**r)
            for s in d["shots"]:
                yield dict(input=key,method=mode,group="shot",**s)

