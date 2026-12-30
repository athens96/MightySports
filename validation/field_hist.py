"""Preserve the counts AND the values from the final bin for lossless tail percentiles."""
import numpy as np
from common import ratio
from field_play import require
import field_metrics as m

SIZE=m.LIMIT+1


def include(bins,measurements,mask):
    if not bins[-1]:
        return bins
    exact=np.rint(1000.*measurements["error"][mask&measurements["covered"]]).astype("<i8")
    larger=exact[exact>=m.LIMIT]
    require(len(larger)==bins[-1],"tail membership")
    return np.concatenate((bins,larger))


def combine(samples):
    hist=np.zeros(SIZE,dtype="<i8")
    tails=[]
    for q in samples:
        require(q.ndim==1 and q.size>=SIZE and q[m.LIMIT]==q.size-SIZE,"tail count")
        hist+=q[:SIZE]
        if q.size>SIZE:
            tails.append(q[SIZE:])
    return np.concatenate((hist,*tails))if tails else hist


def result(values,bins):
    if bins.size==SIZE:
        return m.score_placement(values,bins)
    n=values["covered"]
    tail=np.sort(bins[SIZE:])
    require(n>0 and len(tail)==bins[m.LIMIT] and int(bins[:SIZE].sum())==n and
            np.all(tail>=m.LIMIT),"full distribution")
    known=np.cumsum(bins[:m.LIMIT])
    def quantile(p):
        k=int(np.ceil(n*p))
        if k<=int(known[-1]):
            return int(np.searchsorted(known,k))/1000
        return int(tail[k-int(known[-1])-1])/1000
    return {**values,"coverage":ratio(n,values["reference"]),"hitRate":ratio(values["at100"],values["reference"]),
            "mae":ratio(values["sumMM"],1000*n),"median":quantile(.5),"p90":quantile(.9)}
