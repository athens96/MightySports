"""How often incomplete defensive lines change the observed tactical class."""
from __future__ import annotations

from collections import Counter
from functools import lru_cache
from itertools import combinations
import time

import numpy as np

from common import HERE, OUT, guard, save, load, file_hash
import block_inputs as source
from block_inputs import KEYS, SIDES, check
import block_metrics as metric
import block_transfer as cup

TAG = "block-limits"
NATURAL = "natural"
MASKS = ("every", "near", "far", "low", "high")
COLS = ("n","shift","span","sameZone","sameClass","positive","reducedPositive",
        "appears","lost","changes","fixedZone","fixedOther","stableZoneChanges")


def version():
    return guard(TAG,[HERE/n for n in ("BLOCK_LIMITS.md","block_limits.py","block_inputs.py",
        "block_metrics.py","block_transfer.py","fifa_reference.py","fifa_frames.py","snapshots.py")])


def geometry(x, balls):
    """Last axis of x holds 8, 9 or 10 goal-line distances. balls broadcasts over masks."""
    m=10-x.shape[-1]
    check(m in (0,1,2) and np.isfinite(x).all() and np.isfinite(balls).all() and
          np.all((0<=x)&(x<=105)),"valid player distances")
    a=np.sort(x,axis=-1)
    n=x.shape[-1]
    def middle(i,j):
        return ((a[...,i]+a[...,j])*.5).astype("f4")
    centre=middle((n-1)//2,n//2)
    lo,hi=middle(4-m,5-m),middle(4,5)
    check(np.all((lo<=centre)&(centre<=hi)), "centre outside missing-player bounds")
    distance=(a[...,-1]-a[...,0]).astype("f4")
    count=(a<=balls[...,None]).sum(axis=-1)
    stage=metric.classify(centre)
    met=(distance<=32.) & (count>=6)
    same=metric.classify(lo)==metric.classify(hi)
    other=(distance>32.) | (count+m<6)
    return dict(centre=centre,length=distance,behind=count,zone=stage,tight=np.where(met,stage,0),
                fixedZone=same,fixedOther=other)


def retain(values, seen, n):
    check(values.ndim==2 and values.shape==seen.shape and seen.dtype==np.bool_
          and np.all(seen.sum(axis=1)==n), "line membership")
    return values[seen].reshape(len(values),n)


def signals(x,ref):
    check(all(x[k].shape==x["centre"].shape for k in x), "shape fields")
    check(np.all(x["length"]<=ref["length"]) and np.all(x["behind"]<=ref["behind"]),
          "impossible added player in subset")
    both=(x["tight"]!=0)&(ref["tight"]!=0)
    zone=x["zone"]!=ref["zone"]
    changes=x["tight"]!=ref["tight"]
    check(not (zone&x["fixedZone"]).any() and not ((ref["tight"]!=0)&x["fixedOther"]).any(),
          "guarantee contradicted by full player list")
    same=~zone
    gain=(x["tight"]!=0)&(ref["tight"]==0)
    loss=(x["tight"]==0)&(ref["tight"]!=0)
    check(np.array_equal(changes,gain|loss|(zone&both)),"partition of rule changes")
    n=changes.size
    y=dict(n=n,shift=float(np.abs(x["centre"].astype("f8")-ref["centre"]).sum()),
       span=float((ref["length"].astype("f8")-x["length"]).sum()),
       sameZone=int(same.sum()),sameClass=int((~changes).sum()),
       positive=int(np.broadcast_to(ref["tight"]!=0,changes.shape).sum()),reducedPositive=int((x["tight"]!=0).sum()),
       appears=int(gain.sum()),lost=int(loss.sum()),changes=int((zone&both).sum()),
       fixedZone=int(x["fixedZone"].sum()),fixedOther=int(x["fixedOther"].sum()),
       stableZoneChanges=int((changes&x["fixedZone"]).sum()))
    check(tuple(y)==COLS and y["positive"]+y["appears"]-y["lost"]==y["reducedPositive"] and
          y["sameClass"]+y["appears"]+y["lost"]+y["changes"]==n, "row identities")
    return y


def subset(g, condition):
    return {k:v[condition]for k,v in g.items()}


def serial(where, n, how, original, values):
    check(values["n"] == original*({8:45,9:10}[n] if how=="every"else 1), "mask expansion")
    return dict(scope=where,players=n,choice=how,points=original,**values)


def equal_line(s,indices,saved):
    for k in ("centre","length","behind"):
        check(np.array_equal(s[k],saved[indices,KEYS[k]]),"line check "+k)


def observed(key):
    record,d=source.read(source.TAG,key,source.signature(key,source.version()))
    meta=load(source.BASE/(key+".json"))
    with np.load(source.BASE/(key+".npz"),allow_pickle=False)as z:
        raw=np.round(z["xy"].astype("f8"),3)
        seen=z["seen"]
        check(np.array_equal(d["scene"],z["period"]) and
              np.array_equal(d["tick"],np.rint(z["t"]*10)),"source defence clock")
    out=[]
    for j,side in enumerate(SIDES):
        members=[i for i,p in enumerate(meta["players"],1)if p["side"]==side and not p["keeper"]]
        data=raw[:,[0,*members]].copy()
        for half in (1,2):
            if meta["directions"][half-1]*(1 if j==0 else -1)<0:
                data[d["scene"]==half]=np.array([105.,68.])-data[d["scene"]==half]
        x=data[:,1:]
        good=source.field(x)
        usable=good & seen[:,members]
        check(np.array_equal(good.sum(axis=1),d["allN"][j]) and
              np.array_equal(usable.sum(axis=1),d["seenN"][j]),"positions by visibility")
        for size in (8,9,10):
            indices=(d["truth"][j]>=0) & d["seenBall"] & (d["allN"][j]==10) & (d["seenN"][j]==size)
            xx=x[indices,:,0]
            ball=data[indices,0,0]
            ten=geometry(retain(xx,good[indices],10),ball)
            shown=geometry(retain(xx,usable[indices],size),ball)
            equal_line(ten,indices,d["all"][j])
            equal_line(shown,indices,d["seen"][j])
            for mask,scope in ((np.ones(len(xx),bool),"time"),(d["passed"][indices],"pass")):
                measured=signals(subset(shown,mask),subset(ten,mask))
                out.append(serial(scope,size,NATURAL,int(mask.sum()),measured))
    return dict(key=key,sources=record["live"],actions=record["passes"]["used"],rows=out)


def masked(points,ball,n):
    missing=10-n
    check(n in (8,9)and points.ndim==3 and points.shape[1:]==(10,2) and
          ball.shape==(len(points),2),"complete pitch mask inputs")
    x=points[...,0]
    choices=np.asarray(list(combinations(range(10),n)),dtype=np.intp)
    yield "every",x[:,choices]
    dist=((points-ball[:,None,:])**2).sum(axis=-1)
    for name,score in (("near",dist),("far",-dist),("low",x),("high",-x)):
        keep=np.argsort(score,axis=1,kind="stable")[:,missing:]
        yield name,np.take_along_axis(x,keep,axis=1)[:,None,:]


def removed(points,ball):
    base=geometry(points[:,:,0],ball[:,0])
    ref={k:v[:,None]for k,v in base.items()}
    rows=[]
    for n in (8,9):
        for method,cut in masked(points,ball,n):
            after=geometry(cut,ball[:,0,None])
            rows.append(serial("pass",n,method,len(ball),signals(after,ref)))
    return rows


def tournament(key,game,engine):
    board=cup.scenes.read(key,engine)
    scored=dict(board["frames"])
    chart={v["event_uuid"]:v["freeze_frame"] for v in load(cup.fixtures.sb_path(key,"three-sixty"))}
    counts=Counter()
    changes=[]
    points=[]
    ball=[]
    for e in load(cup.fixtures.sb_path(key,"events")):
        if e["index"] not in scored:
            continue
        s=scored.pop(e["index"])["defend"]
        ids=s["players"]
        n=len(ids)
        if not 8<=n<=10:
            continue
        counts[n]+=1
        frame=chart[e["id"]]
        def loc(r):
            x,y=cup.norm(r["location"])
            return (105-x,y)
        actor,=[r for r in frame if r["actor"]]
        check(actor["teammate"] and all(not frame[i-1]["teammate"] and not frame[i-1]["keeper"]
              for i in ids), "source field roster")
        positions=[loc(frame[i-1])for i in ids]
        p=loc(e)
        if n==10:
            ball.append(p)
            points.append(positions)
        actor_x=loc(actor)[0]
        x=sorted(r[0]for r in positions)
        a=sum(v<=actor_x for v in x)
        b=sum(v<=p[0]for v in x)
        check(s["behind"]==a and abs(s["length"]-(x[-1]-x[0]))<1.e-6, "carrier and length match")
        counts["different"]+=a!=b
        if s["length"]<=32 and (a>=6)!=(b>=6):
            changes.append(dict(key=key,labels=game["labels"],half=e["period"],time=e["timestamp"],
                index=e["index"],size=n,actor=actor_x,ball=p[0],sixth=x[5],carrierCount=a,ballCount=b,
                centre=s["center"],span=s["length"]))
    check(not scored and len(ball)==counts[10], "all source instants")
    rows=removed(np.asarray(points,"f8").reshape(-1,10,2),np.asarray(ball,"f8").reshape(-1,2))
    return dict(key=key,eligible=[counts[k]for k in (8,9,10)],different=counts["different"],
                changes=changes,rows=rows)


def stamp(rev):
    return dict(code=rev,observed={k:file_hash(source.receipt(source.TAG,k))for k in source.motion.keys()},
                snapshots={str(y):file_hash(cup.product(y))for y in cup.fixtures.EDITIONS})


def path():
    return OUT/TAG/"score.json"


def raw():
    t=time.monotonic()
    skill=[observed(k)for k in source.motion.keys()]
    print("league",len(skill),round(time.monotonic()-t,1),flush=True)
    data={"league":skill}
    engine=cup.scenes.version()
    for year in cup.fixtures.EDITIONS:
        packets=[]
        for i,game in enumerate(cup.fixtures.fixtures(year).values(),1):
            packets.append(tournament(game["id"],game,engine))
            if i%16==0:
                print(year,i,round(time.monotonic()-t,1),flush=True)
        data[str(year)]=packets
    return data


@lru_cache(None)
def resample(n):
    weights=np.random.default_rng(4538211+n).multinomial(n,np.full(n,1/n),size=2000)
    weights.setflags(write=False)
    return weights


def interval(sums,n):
    a=sums[:,COLS.index("n")]
    b=a-sums[:,COLS.index("sameClass")]
    valid=a>0
    values=b[valid]/a[valid]
    check(len(a)==n and len(values)>0,"interval draws")
    return dict(draws=int(valid.sum()),low=float(np.quantile(values,.025)),high=float(np.quantile(values,.975)))


def pooled(games):
    by={}
    for j,g in enumerate(games):
        for row in g["rows"]:
            key=(row["scope"],row["players"],row["choice"])
            if key not in by:
                by[key]=np.zeros((len(games),1+len(COLS)),dtype="f8")
            by[key][j]+=[row[k]for k in ("points",*COLS)]
    all_rows=[]
    for (where,size,name),values in by.items():
        n=values[:,0]
        counts={k:float(c) if k in ("shift","span")else int(c)
                for k,c in zip(COLS,values[:,1:].sum(axis=0),strict=True)}
        draws=interval(resample(len(games))@values[:,1:],2000)
        all_rows.append(dict(games=int((n>0).sum()),**serial(where,size,name,int(n.sum()),counts),**draws))
    return all_rows


def combine(data):
    check(list(data)==["league","2022","2023"],"sample populations")
    report={}
    for tag,games in data.items():
        check(len({row["key"] for row in games})==len(games)==(20 if tag=="league"else 64),
              "one result per match")
        rows=pooled(games)
        if tag=="league":
            sources=sum(q["sources"]for q in games)
            actions=sum(q["actions"]for q in games)
            check(sources==630230 and actions==15893 and len(rows)==6, "actual observation population")
            for r in rows:
                check(r["points"]>0 and (r["players"]!=10 or r["n"]==r["sameClass"]==r["sameZone"]),
                     "all player control")
            report[tag]=dict(sources=sources,actions=actions,rows=rows)
        else:
            eligible=np.sum([q["eligible"]for q in games],axis=0).tolist()
            different=sum(q["different"]for q in games)
            changes=[a for q in games for a in q["changes"]]
            expected=cup.read(int(tag),cup.version())
            check(sum(eligible)==expected["block"] and len(changes)==expected["different"] and
                len(rows)==10 and all(q["points"]==eligible[2] for q in rows), "World Cup population")
            report[tag]=dict(eligible=eligible,different=different,changes=changes,rows=rows)
    return report


def read():
    q=load(path())
    check(q["stamp"]==stamp(version()),"versions")
    check(q["summary"]==combine(q["fixtures"]),"match totals")
    return q["summary"]


def tables(report):
    return {"block-limits.csv":[dict(dataset=tag,**r) for tag,x in report.items() for r in x["rows"]],
            "block-centres.csv":[dict(dataset=tag,fixture=" – ".join(r["labels"]),
                **{k:v for k,v in r.items()if k!="labels"})for tag,x in report.items()for r in x.get("changes",[])]}


def run():
    key=stamp(version())
    if not path().exists():
        batches=raw()
        result=combine(batches)
        check(key==stamp(version()),"unchanged inputs")
        save(path(),dict(stamp=key,fixtures=batches,summary=result))
    report=read()
    print([(name,len(rows)) for name,rows in tables(report).items()],flush=True)


if __name__=="__main__":
    run()
