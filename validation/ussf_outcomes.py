"""Fixed exploratory transfer between the two SSAC full-frame collections."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

from common import HERE,OUT,guard,file_hash,load,save
import ussf_quality as qa

TAG="ussf-transfer"
CLOCKS=(20,0,40)
ARMS=("base","ball","shape","flag")
BALL=("x","lateral","distance","advance","vel","efficiency")
TEAM=("support","crowd","nearest","ahead","back","line","run","channel","local","width","retreat","push")
FEATURES=BALL+TEAM
REPEAT=2000
REG=10.
EPS=1e-8


def version():
    return guard(TAG,[HERE/p for p in ("USSF.md","USSF_OUTCOMES.md","ussf_outcomes.py","ussf_table.py",
                                      "ussf_quality.py")])


def geometry(positions,tags,attack):
    # Use the ball path and unordered team positions at two instants. No stored velocities, identifiers,
    # future frames, clips' overall lengths, or provider-computed sharpness.
    data=np.clip(positions,0.,qa.PITCH)
    trajectory=data[:,-1,:]
    start=trajectory[0]
    ball=trajectory[-1]
    advance=ball[0]-start[0]
    since=max(0,len(data)-11)
    metres=np.linalg.norm(np.diff(trajectory,axis=0),axis=1).sum()
    moving=ball[0]-trajectory[since,0]
    base=[ball[0],abs(ball[1]-34),np.linalg.norm(ball-[105,34]),advance,moving,advance/max(metres,.01)]

    def players(row,flag):
        return data[row,:-1,:][tags[row,:-1]==flag]
    own=players(-1,attack)
    opp=players(-1,1-attack)
    old_own=players(since,attack)
    old_opp=players(since,1-attack)
    if min(map(len,(own,opp,old_own,old_opp)))<3:
        raise ValueError("incomplete teams")
    radius=np.linalg.norm(own-ball,axis=1)
    dist=np.linalg.norm(opp-ball,axis=1)
    support=np.count_nonzero((radius>1.55)&(radius<=16))
    crowd=np.count_nonzero(dist<=5)
    nearest=dist.min()
    ahead=np.count_nonzero(own[:,0]>=ball[0]+5)
    back=np.count_nonzero(opp[:,0]>ball[0])
    line=np.partition(opp[:,0],-2)[-2]
    runner=own[:,0].max()
    # Min distance (m) of a defender to a 20m segment towards the goal,
    # shortened if the goal is closer. A player behind it cannot block the lane.
    vector=np.array([105.,34.])-ball
    segment=vector*min(1.,20./max(np.linalg.norm(vector),.001))
    coord=((opp-ball)@segment)/max(np.sum(segment*segment),1.e-9)
    between=(coord>=0)&(coord<=1)
    delta=np.linalg.norm(opp-ball-coord[:,None]*segment,axis=1)
    channel=min(delta[between].min(initial=20.),20.)
    local=np.count_nonzero(radius<=10)-np.count_nonzero(dist<=10)
    width=np.ptp(own[:,1])
    retreat=np.median(opp[:,0])-np.median(old_opp[:,0])
    push=np.median(own[:,0])-np.median(old_own[:,0])
    q=np.array([*base,support,crowd,nearest,ahead,back,line-ball[0],runner-line,channel,local,width,retreat,push],dtype=float)
    if len(q)!=len(FEATURES) or not np.isfinite(q).all():
        raise ValueError("invalid exploratory row")
    return q


def prefix(positions,tags,tick,official=False):
    if not 0<=tick<len(positions) or len(positions)!=len(tags):
        raise ValueError("out of range")
    x,t=positions[:tick+1],tags[:tick+1]
    flag=1 if official else int(qa.direction(x[0],t[0])>=0)
    return geometry(x,t,flag)


def inputs(group):
    a,b,x,t=qa.play(group)
    records={}
    for tick in CLOCKS:
        is_valid=b-a>tick
        indexes=np.flatnonzero(is_valid)
        features=[]
        for i in indexes:
            left=a[i]
            seq=x[left:b[i]]
            tags=t[left:b[i]]
            q=[prefix(seq,tags,tick,mode) for mode in (False,True)]
            for j,official in enumerate((False,True)):
                short=geometry(seq[:tick+1],tags[:tick+1],1 if official else int(qa.direction(seq[0],tags[0])>=0))
                if not np.array_equal(q[j],short):
                    raise ValueError("future information used")
            features.append(q)
        names=np.asarray(features)
        if not np.array_equal(names[:,0,:len(BALL)],names[:,1,:len(BALL)]):
            raise ValueError("mismatched control")
        records[tick]=dict(matrix=names,active=is_valid,through=b[indexes]-a[indexes]>tick+20)
    # Attach the target only after the two feature matrices are fixed.
    y,ids=qa.labels(group)
    for r in records.values():
        eligible=r.pop("active")
        r.update(y=y[eligible],ids=ids[eligible],excluded=int(np.sum(~eligible)),unseen=int(y[~eligible].sum()))
    return records


@dataclass(frozen=True)
class Logistic:
    mean:np.ndarray
    scale:np.ndarray
    beta:np.ndarray

    def apply(self,x):
        return expit(self.beta[0]+((x-self.mean)/self.scale)@self.beta[1:])


def fit(x,y):
    if x.ndim!=2 or len(x)!=len(y)or set(np.unique(y))!={0,1}or not np.isfinite(x).all():
        raise ValueError("invalid training data")
    mu=x.mean(axis=0)
    sd=x.std(axis=0)
    sd[sd<1e-6]=1.
    z=np.column_stack((np.ones(len(y)),(x-mu)/sd))
    def loss(beta):
        eta=z@beta
        penalty=np.r_[0.,REG*beta[1:]]
        return (np.logaddexp(0.,eta)-y*eta).sum()+beta@penalty/2,z.T@(expit(eta)-y)+penalty
    est=minimize(loss,np.zeros(z.shape[1]),jac=True,method="L-BFGS-B",options=dict(maxiter=500,gtol=1e-8,ftol=1.e-14))
    if not est.success or np.linalg.norm(est.jac,np.inf)>.001:
        raise ValueError("nonconverged fit")
    return Logistic(mu,sd,est.x)


def infer(train,test,kind):
    if kind not in ARMS:
        raise ValueError("invalid method")
    y=train["y"]
    if kind=="base":
        return np.full(len(y),y.mean()),np.full(len(test["matrix"]),y.mean())
    spec=len(BALL) if kind=="ball" else len(FEATURES)
    j=int(kind=="flag")
    x=train["matrix"][:,j,:spec]
    model=fit(x,y)
    return model.apply(x),model.apply(test["matrix"][:,j,:spec])


def auc(y,probs):
    order=np.argsort(probs,kind="stable")
    p=probs[order]
    labels=y[order]
    at=np.r_[0,1+np.flatnonzero(np.diff(p))]
    pos=np.add.reduceat(labels,at)
    neg=np.add.reduceat(1-labels,at)
    if not pos.sum()or not neg.sum():
        return None,None
    value=float(pos@(np.cumsum(neg)-.5*neg)/(pos.sum()*neg.sum()))
    positive=np.cumsum(pos[::-1])
    any_count=positive+np.cumsum(neg[::-1])
    ap=float((pos[::-1]@(positive/any_count))/pos.sum())
    return value,ap


def metrics(y,p,threshold):
    if set(np.unique(y))!={0,1}or len(y)!=len(p)or np.any((p<0)|(p>1))or not np.isfinite(p).all():
        raise ValueError("invalid scores")
    area,ap=auc(y,p)
    used=np.clip(p,EPS,1-EPS)
    select=np.zeros(len(p),dtype=bool)if threshold is None else p>=threshold
    return dict(n=len(p),tag=int(y.sum()),base=float(y.mean()),average=float(p.mean()),auc=area,ap=ap,
                brier=float(np.mean((p-y)**2)),logLoss=float(-np.mean(y*np.log(used)+(1-y)*np.log1p(-used))),
                cutoff=threshold,selected=int(select.sum()),captured=int(y[select].sum()))


def compare(y,a,b,clusters,seed,repeats=REPEAT):
    labels,index=np.unique(clusters,return_inverse=True)
    create=np.random.default_rng(seed)
    groups=np.argsort(index,kind="stable")
    count=np.bincount(index)
    # Repeated positions of one raw ID get the same replication count.
    delta=[]
    for _ in range(repeats):
        freq=np.bincount(create.integers(0,len(labels),size=len(labels)),minlength=len(labels))
        ix=np.repeat(groups,np.repeat(freq,count))
        target=y[ix]
        left=auc(target,a[ix])[0]
        right=auc(target,b[ix])[0]
        if left is not None:
            diff=np.mean((target-b[ix])**2-(target-a[ix])**2)
            delta.append((right-left,diff))
    if len(delta)<repeats*.99:
        raise ValueError("insufficient informative resamples")
    ci=np.quantile(np.asarray(delta),[.025,.975],axis=0)
    return dict(clusters=len(labels),draws=len(delta),auc=ci[:,0].round(7).tolist(),brier=ci[:,1].round(7).tolist())


def score(train,test,seed):
    y=test["y"]
    later=test["through"]
    predictions={}
    results={}
    for name in ARMS:
        left,right=infer(train,{"matrix":test["matrix"]},name)
        threshold=None if name=="base" else float(np.quantile(left,.8))
        predictions[name]=right
        results[name]=dict(all=metrics(y,right,threshold),continues=metrics(y[later],right[later],threshold))
    if abs(results["base"]["all"]["auc"]-.5)>1e-10:
        raise ValueError("constant model tie handling")
    return dict(training=len(train["y"]),trainingTag=int(train["y"].sum()),n=len(y),
                tag=int(y.sum()),excluded=test["excluded"],missing=test["unseen"],checks=2*len(y),
                models=results,interval=compare(y,predictions["ball"],predictions["shape"],test["ids"],seed))


def signature(rev):
    return dict(code=rev,source=file_hash(OUT/qa.TAG/"quality.json"),
        arrays={g:file_hash(OUT/qa.src.TAG/f"{g}.json")for g in qa.GROUPS})


def main():
    rev=version()
    checked=load(OUT/qa.TAG/"quality.json")
    if checked["version"]!=qa.signature() or any(q["overlapElsewhere"]or q["sharedFrames"] for q in checked["groups"].values()):
        raise ValueError("unverified split")
    if len(qa.GROUPS)!=2:
        raise ValueError("two independent source files expected")
    data={group:inputs(group)for group in qa.GROUPS}
    for i,g in enumerate(qa.GROUPS):
        training=qa.GROUPS[1-i]
        trials={}
        for tick in CLOCKS:
            report=score(data[training][tick],data[g][tick],99107+100*i+tick)
            trials[str(tick)]=report
            print(g,tick,report["n"],report["tag"],
                  [(k,round(m["all"]["auc"],4),round(m["all"]["brier"],5))for k,m in report["models"].items()],
                  report["interval"],flush=True)
        save(OUT/TAG/f"{g}.json",dict(version=signature(rev),group=g,training=training,trial=trials))


if __name__=="__main__":
    main()

