"""Post-hoc checks on visibility timing and same-source baselines."""
from __future__ import annotations

from collections import Counter
import numpy as np
from common import HERE, OUT, guard, file_hash, load, save
import player_score as score
import player_table as book
from player_half import require
from player_scope import tracking

TAG="player-bias"
FILE=OUT/TAG/"summary.json"
SHIFT=("first","half","third")
GROUPS=("all","detected","some","none",*SHIFT)


def flags(indicators):
    active=indicators.all(axis=1)
    parts=dict(all=np.ones(len(active),bool),detected=active,
             none=~indicators.any(axis=1),some=~active&indicators.any(axis=1))
    for j,name in enumerate(SHIFT,1):
        parts[name]=np.roll(active,j*len(active)//4)
    require(all(int(parts[k].sum())==int(active.sum()) for k in SHIFT),"different visibility count")
    return parts


def fixed(xy,observed,ticks):
    start=np.arange(0,len(xy)-5,5)
    spans=start[:,None]+np.arange(6)
    p=np.round(xy[spans].astype("f8"),3)
    delta=np.linalg.norm(np.diff(p,axis=1),axis=2)
    gap=np.linalg.norm(p[:,0]-p[:,5],axis=1)
    valid=((p>=0)&(p<=[105,68])).all(axis=(1,2))
    valid&=(np.diff(ticks[spans],axis=1)==1).all(axis=1)
    valid&=(delta<=2.45).all(axis=1)&(gap<=7)
    length=gap[valid]
    return length,flags(observed[spans][valid])


def steps(key,players):
    _,_,ticks,per,_,xy,seen=tracking(key)
    items=[]
    for p in players:
        i=p["track"]
        combined={q:Counter(slots=0,metres=0.,raw=0.,slow=0,still=0) for q in GROUPS}
        for h in (1,2):
            frame=per==h
            moved,subsets=fixed(xy[frame,i],seen[frame,i],ticks[frame])
            for name,mask in subsets.items():
                length=moved[mask]
                combined[name].update(slots=len(length),metres=float(np.sum(length[length>=.65])),
                        raw=float(length.sum()),slow=int((length<.65).sum()),still=int((length==0).sum()))
        require(combined["all"]["slots"]==sum(combined[k]["slots"]for k in ("detected","some","none")),"missing time")
        def rate(n):
            q=combined[n]
            return book.units(q["metres"],q["slots"],120)
        for name,c in combined.items():
            v=rate(name)
            base=rate("all")
            items.append(dict(match=key,track=i,role=p["role"],group=name,**c,pace=v,base=base,
                         shifted=None if base is None or v is None else v-base))
    return items


def summary(line,role):
    values=[r for r in line if role=="field" or r["role"]==role]
    res=[]
    for name in GROUPS:
        batch=[r for r in values if r["group"]==name]
        delta=[r["shifted"] for r in batch if r["shifted"] is not None]
        totals={k:round(sum(r[k]for r in batch),4)for k in ("slots","raw","metres","slow","still")}
        res.append(dict(role=role,group=name,**totals,n=len(delta),higher=sum(q>0 for q in delta),
             avg=score.average(delta),median=score.middle(delta),pace=book.units(totals["metres"],totals["slots"],120),
             unfiltered=book.units(totals["raw"],totals["slots"],120)))
    return res


def limits(value,name):
    return max(0.,min(1.,value) if name=="flank" else value)


def predictions(players,rows):
    for q in rows:
        m=q["metric"]
        if m=="runs":
            continue
        subject=players[q["key"],q["track"]]
        sample=[p for p in players.values() if p["role"]==q["role"] and p["date"]<q["date"]
                and p["person"]!=subject["person"]]
        require(len(sample)==q["peers"],"different peer group")
        for kind in score.INPUTS:
            estimates=[score.metric(p,q["hz"],m,kind)for p in sample]
            require(None not in estimates,"missing peer")
            prior=q[kind+"_mean"]
            baseline=score.average(estimates)
            difference=prior-baseline
            corrected=limits(q["peer"]+difference,m)
            partial=limits(q["peer"]+difference*q["previous"]/(4+q["previous"]),m)
            yield dict(hz=q["hz"],metric=m,mode=kind,key=q["key"],track=q["track"],
                    n=q["previous"],peer=q["peer"],target=q["observed"],before=prior,
                    others=baseline,corrected=corrected,limited=partial)


def review(batch,seed=17458):
    rng=np.random.default_rng(seed)
    outputs=[]
    for hz in score.RATES:
        for metric in score.FEATURES:
            if metric=="runs":
                continue
            for mode in score.INPUTS:
                rows=[r for r in batch if r["hz"]==hz and r["metric"]==metric and r["mode"]==mode]
                key,idx=np.unique([r["key"]for r in rows],return_inverse=True)
                resample=rng.integers(0,len(key),size=(10_000,len(key)))
                weights=np.stack([(resample==i).sum(axis=1)for i in range(len(key))],axis=1)
                def errors(k):
                    return [abs(v["target"]-v[k])for v in rows]
                for k in ("peer","others","before","corrected","limited"):
                    err=errors(k)
                    outputs.append(dict(hz=hz,metric=metric,mode=mode,method=k,n=len(rows),
                        mae=score.average(err),median=score.middle(err),
                        vsPeer=score.paired_bootstrap(err,errors("peer"),(key,idx,weights)),
                        vsInput=score.paired_bootstrap(err,errors("others"),(key,idx,weights))))
    return outputs


def version():
    return dict(code=guard(TAG,[HERE/k for k in ("player_bias.py","PLAYER_BIAS.md")]),
                models=score.version(),inputs=file_hash(score.RESULT))


def read():
    data=load(FILE)
    require(data["version"]==version(),"different player control")
    return data["results"]


if __name__=="__main__":
    raw=book.read()
    data=score.read()
    players={(p["match"],p["track"]):p for g in raw["games"]for p in g["rows"]if score.field(p)}
    movement=[]
    for g in raw["games"]:
        movement.extend(steps(g["key"],[p for p in g["rows"]if score.field(p)]))
    outputs=[d for role in ("field",*score.ROLES)for d in summary(movement,role)]
    forecast=review(list(predictions(players,data["dates"])))
    for r in outputs[:7]:
        print(r["group"],r["slots"],r["pace"],r["median"],r["higher"])
    save(FILE,dict(version=version(),results=dict(movement=movement,summary=outputs,forecast=forecast)))

