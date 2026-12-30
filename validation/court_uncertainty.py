"""Reproducible game-cluster resampling with paired draws and variable denominators."""
from __future__ import annotations

import numpy as np

from common import ratio
from assist_tracks import require

REPETITIONS=2000


def interval(z):
    valid=z[np.isfinite(z)]
    if not len(valid):return None
    return np.round(np.quantile(valid,[.025,.975]),7).tolist()


class GameDraws:
    def __init__(self,n):
        self.n=n
        rng=np.random.default_rng(120930+n)
        self.counts=rng.multinomial(n,np.full(n,1/n),size=REPETITIONS).astype(float)
        require(np.all(self.counts.sum(axis=1)==n),"bootstrap draws")

    def estimates(self,values):
        x=np.asarray(list(values),float)
        require(x.shape==(self.n,2)and np.isfinite(x).all()and (x>=0).all() and
                np.all(x[:,0]<=x[:,1]),"bootstrap population")
        sums=self.counts@x
        sample=np.divide(sums[:,0],sums[:,1],out=np.full(len(sums),np.nan),where=sums[:,1]>0)
        return sample,x.sum(axis=0).astype(int).tolist()

    def rate(self,values):
        draws,(a,b)=self.estimates(values)
        return dict(hit=a,total=b,rate=ratio(a,b),interval=interval(draws),samples=int(np.isfinite(draws).sum()))

    def delta(self,values,base):
        a,(m,n)=self.estimates(values)
        b,(i,j)=self.estimates(base)
        z=a-b
        return dict(change=round(m/n-i/j,7)if n and j else None,
                    interval=interval(z),samples=int(np.isfinite(z).sum()))

