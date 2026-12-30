"""Coverage in externally selected clips. No false-positive denominator is available here."""
from __future__ import annotations

from collections import Counter
import numpy as np

from common import HERE,OUT,guard,file_hash,load,save
import ussf_desk as d
from ussf_quality import play,labels,PITCH,GROUPS,TAG as QUALITY
from ussf_id import SETTINGS

TAG="ussf-limits"
VIEWS=("shape","flag","reverse","either")
CUTS=(20,40,80,999)
FEATURES=("available","near","pass","turn","assess","regain","route","advance","eligible","top","only",
          "directPath","directLength","directForward","directOK","directTop","directOnly","free","controlled")
TYPES=("all","clean","warnings","tag","rest")


def version():
    return guard(TAG,[HERE/k for k in ("USSF_DESK.md","USSF.md","ussf_id.py","ussf_quality.py","ussf_score.py",
                             "ussf_desk.py","ussf_desk.mjs")])


def visible(s,t):
    return s is not None and s<=t


def mask(points,a):
    step=np.ones(len(points),dtype=bool)
    step[a]=False
    ball=points[:,-1]
    jumps=step&(np.r_[0.,np.linalg.norm(np.diff(ball,axis=0),axis=1)]>5.4+1.e-6)
    return np.logical_or.reduceat(jumps|np.any((ball<0)|(ball>PITCH),axis=1),a)


def inspect(row,view,cut):
    if view not in VIEWS or cut not in CUTS:
        raise ValueError("unexpected display")
    advancing=1-row["attack"]
    # row.sides[0] maps supplier tag 1 to +x, row.sides[1] tag 0 to +x.
    # For 'either', test both teams with their usual opposite directions.
    index=0 if view=="flag" else 1-advancing if view=="reverse" else advancing
    team=row["sides"][index]
    active=team if view=="either" else team[:1]
    def time_present(name,slot):
        return any(visible(q[name][slot],cut)for q in active)
    def has(name,factor):
        return any(any(v<=cut*factor for v in q[name])for q in active)
    indicator=[cut==999 or row["size"]>cut,has("owner",1),has("passes",100),has("regain",100),
               any(visible(q["assessed"],cut)for q in active),
               *(time_present("counter",i) for i in (1,2,3,4,5,6)),
               *(time_present("direct",i) for i in (0,1,3,4,5,6)),
               *(visible(x,cut)for x in row["geometry"][index])]
    # The geometry diagnostic uses the +x attack only. Do not extend limits
    # on it when allowing a tactics signal for either side.
    for start,stop in ((5,11),(11,17),(17,19)):
        subset=indicator[start:stop]
        if sorted(subset,reverse=True)!=subset:
            raise ValueError("different gates")
    if indicator[5] and not indicator[3] or indicator[11] and not indicator[2]:
        raise ValueError("late handoff")
    if len(indicator)!=len(FEATURES):
        raise ValueError("missing field")
    return indicator


def bins(values,idx):
    selected=values[idx]
    n=int(idx.sum())
    detail={}
    if len(selected)!=n or values.shape[1:]!=(len(VIEWS),len(CUTS),len(FEATURES)):
        raise ValueError("invalid report shape")
    combined=selected.sum(axis=0)
    if np.any(np.diff(combined[:,:,1:],axis=1)<0):
        raise ValueError("earlier evidence disappeared")
    for i,role in enumerate(VIEWS):
        detail[role]={str(t):dict(zip(FEATURES,v.tolist(),strict=True))for t,v in zip(CUTS,combined[i],strict=True)}
    return dict(n=n,views=detail)


def summary(data,y,flag):
    if len(data)!=len(y):
        raise ValueError("different number of episodes")
    tests=np.array([[[inspect(r,view,t)for t in CUTS]for view in VIEWS] for r in data],dtype=bool)
    keep={"all":np.ones(len(flag),dtype=bool),"clean":~flag,"warnings":flag,"tag":y==1,"rest":y==0}
    c=Counter()
    for q in data:
        c.update(q["counts"])
    results={name:bins(tests,keep[name])for name in TYPES}
    primary=tests[:,0,-1]
    onsets=[r["sides"][1-r["attack"]][0]["counter"][6]for r in data]
    times=[q for q in onsets if q is not None]
    if len(times)!=primary[:,FEATURES.index("only")].sum():
        raise ValueError("timing denominator")
    # Count outcomes only after accumulating all feature flags.
    checked=sum(r["checks"]for r in data)
    if checked!=4*len(data):
        raise ValueError("missing checks")
    stats=dict(checks=checked,frames=sum(q["steps"] for q in data),tracker=dict(c),
               first=round(float(np.median(times))/10,3)if times else None,
               wrong=int(np.sum((tests[:,2,-1,10])&~primary[:,10])),
               opposite=int(np.sum((tests[:,3,-1,10])&~primary[:,10])))
    return dict(stats=stats,cells=results)


def signature(group,rev):
    return dict(code=rev,quality=file_hash(OUT/QUALITY/"quality.json"),
                runs={arm:file_hash(d.canonical(group,arm))for arm in SETTINGS})


def measure(group,rev,engine):
    profile=load(OUT/QUALITY/"quality.json")["groups"][group]
    a,b,x,t=play(group)
    y,ids=labels(group)
    if not np.all(np.isin(y,[0,1])) or len(t)!=profile["frames"] or profile["rosterChanges"]:
        raise ValueError("source quality changed")
    flags=mask(x,a)
    if int(flags.sum())!=profile["warnings"]:
        raise ValueError("bad quality partition")
    terms={}
    baseline=None
    for arm in SETTINGS:
        rows=d.complete(group,arm,engine)
        if [q["size"]for q in rows]!=(b-a).tolist():
            raise ValueError("sequence order")
        directions=[r["attack"]for r in rows]
        if baseline is None:
            baseline=directions
        if baseline!=directions or sum(baseline)!=profile["shape"]["sameSide"]:
            raise ValueError("unpaired orientation")
        terms[arm]=summary(rows,y,flags)
    if terms["native"]["stats"]["tracker"]!=terms["long"]["stats"]["tracker"]:
        raise ValueError("long arm changed sampling")
    return dict(version=signature(group,rev),group=group,arms=terms)


def read(group,rev):
    p=load(OUT/TAG/f"{group}.json")
    if p["version"]!=signature(group,rev) or group!=p["group"]:
        raise ValueError("changed external run")
    return p


if __name__=="__main__":
    rev,engine=version(),d.version()
    for group in GROUPS:
        result=measure(group,rev,engine)
        save(OUT/TAG/f"{group}.json",result)
        for name,data in result["arms"].items():
            print(group,name,data["cells"]["all"]["views"]["shape"]["999"])

