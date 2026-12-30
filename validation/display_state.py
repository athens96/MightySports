"""Decompose unchanged time-aligned estimates by provider status and observed height."""
from __future__ import annotations

import argparse
import time
import numpy as np

from common import HERE, OUT, load, save, guard, file_hash
import feeds
import field_changes as src
import field_metrics as m
import field_play as p
from field_play import require
import field_score as s
import field_clock as clock
import pitch_status as provider

TAG="play-state"
GROUPS=("running","restart","ending","inactive","unknown")
HEIGHTS=("low","middle","high","inactive","unknown")
CLASSES=("around","boundary","missing","other")
GAPS=("stop","start","end","live","unknown")


def version():
    return guard(TAG,[HERE/n for n in ("PLAYBACK_STATE.md","PITCH_STATUS.md","display_state.py","pitch_status.py",
            "feeds.py","field_changes.py","field_metrics.py","field_play.py","field_score.py","field_clock.py","common.py")])


def result(key,h):
    return OUT/TAG/(key+"-"+str(h)+".json")


def signature(key,h,sig):
    return dict(code=sig,key=key,half=h,flags=file_hash(src.result(key,h)),
          states=None if key=="M3"else file_hash(provider.paths(key)[0]),
          fields=[file_hash(s.path(key,hz,h))for hz in p.SPEEDS])


def intervals(status):
    require(np.isin(status,(-1,0,1)).all(),"status labels")
    now=status==1
    past=np.zeros(len(status),bool)
    later=past.copy()
    for n in range(1,6):
        past[n:]|=status[:-n]==0
        later[:-n]|=status[n:]==0
    out=dict(running=now&~past&~later,restart=now&past,ending=now&~past&later,
             inactive=status==0,unknown=status<0)
    require(np.all(sum(v.astype(int)for v in out.values())==1),"time strata")
    return out


def heights(status,z):
    moving=status==1
    out=dict(low=moving&(z<=.5),middle=moving&(z>.5)&(z<=2),high=moving&(z>2),
             inactive=status==0,unknown=status<0)
    require(np.all(sum(v.astype(int)for v in out.values())==1),"height strata")
    return out


def switches(doc,meta,h,status):
    out={kind:dict.fromkeys(GAPS,0)for kind in m.TARGETS}
    init=src.first(meta,h)
    for item in doc["items"]:
        j=item["frame"]-init
        a,b=(int(v)for v in status[j-1:j+1])
        key="unknown"if min(a,b)<0 else GAPS[a*2+b]
        out[item["kind"]][key]+=1
    return out


def why(truth,around,i,j):
    if around[i,j]:return CLASSES[0]
    first=max(0,i-src.RADIUS-1)
    x=truth[first:i+src.RADIUS+2,j]
    span=m.length(x[1:]-x[:-1])
    cap=4. if j==0 else 1.
    steep=span>cap+src.EPS
    if steep.any():
        on=m.valid(x)
        require(not np.any(steep&on[1:]&on[:-1]),"in-pitch step was already checked")
        return CLASSES[1]
    if not np.isfinite(truth[max(0,i-src.RADIUS):i+src.RADIUS+1,j]).all():
        return CLASSES[2]
    return CLASSES[3]


def side_counts(nearest,teams,holding,mask):
    valid=mask&(holding>0)&(nearest>0)
    return dict(assigned=int(valid.sum()),sameTeam=int((valid&(teams[nearest]==holding)).sum()))


def nearby(near,est,teams,holding,mask):
    stats=m.contacts(near,est,mask)
    original=side_counts(near,teams,holding,mask)
    shown=side_counts(est,teams,holding,mask)
    return dict(**stats,**shown,original=original["assigned"],correct=original["sameTeam"])


def tail(kind,arm,events,mask,total,meta,h,truth,near,group,peaks):
    valid=mask&events["known"]
    ok=mask&events["covered"]
    errors=events["error"][ok]
    counts=dict(reference=int(valid.sum()),covered=len(errors),at25=int((errors<=.25).sum()),
                at100=int((errors<=1.).sum()),over10=int((errors>10.).sum()),sumMM=float(errors.sum()*1000),
                **dict.fromkeys(CLASSES,0))
    if counts["over10"]:
        for i,c in zip(*np.nonzero(ok&(events["error"]>10.))):
            j=int(c+1)if kind=="person"else 0
            index=int(i)
            cause=why(truth,near,index,j)
            counts[cause]+=1
            if arm=="review":
                row=meta["players"][j-1]if j else None
                peaks.append(dict(kind=kind,state=group,setting=cause,second=index/25,
                        frame=src.first(meta,h)+index,side=row["side"]if row else None,
                        shirt=row["number"]if row else None,distance=round(float(events["error"][i,c]),6)))
    require(sum(counts[k]for k in CLASSES)==counts["over10"]<=total["covered"],"large displacement classes")
    return counts


def assert_total(rows,target,fields):
    for k in fields:
        require(abs(sum(q[k]for q in rows)-target[k])<.001,"same reference "+k)


def test(key,h,hz,meta,truth,data,values,labels,near,baseline):
    truth_score=s.read(key,hz,h,baseline)[0]
    raw=p.read(key,hz,h,data,p.identity(key,p.version()))[1]
    changed=clock.read(key,hz,h,data,clock.version())[1]
    _,a,b,_,common,_=m.clock_info(data["clock"],hz)
    hold,straight=m.standard(np.round(truth,3),data["clock"],a,b)
    estimates=dict(hold=hold,straight=straight,**{k:raw[:,i]for i,k in enumerate(p.ARMS)},fixed=changed)
    valid=m.valid(truth)
    actual=m.nearest(truth,valid)
    groups=intervals(values["status"])
    levels=heights(values["status"],values["height"])
    holding=np.where(values["status"]==1,values["possession"],-1)
    teams=np.array([0]+[1 if q["side"]=="H"else 2 for q in meta["players"]])
    tails=[]
    table={}
    proximity={}
    for method,z in estimates.items():
        current=m.nearest(z[...,:2].astype("f8"),z[...,2]>0)
        prox={label:nearby(actual,current,teams,holding,mask&common)for label,mask in levels.items()}
        assert_total(prox.values(),truth_score["nearby"][method]["common"],("tp","ref","pred","other","n"))
        proximity[method]=prox
        for kind,sl in (("person",slice(1,None)),("ball",slice(0,1))):
            ref=dict(known=valid[:,sl])
            x=m.distances(truth[:,sl],ref,z[:,sl])
            x.update(ref)
            total=truth_score["placement"][kind]["common"][method]
            checks={}
            for tag,mask in groups.items():
                checks[tag]=tail(kind,method,x,(mask&common)[:,None],total,meta,h,truth,near,tag,tails)
            targets=labels["splits"][str(hz)][kind]["common"][method]
            assert_total(checks.values(),total,("reference","covered","at25","at100","sumMM"))
            flag=sum(q["around"]for q in checks.values())
            count=sum(q["over10"]for q in checks.values())
            require(flag==targets["around"]["over10"]and count-flag==targets["other"]["over10"],"same outliers")
            table.setdefault(kind,{})[method]=checks
    tails.sort(key=lambda row:(row["second"],row["kind"],row["distance"]))
    return dict(groups=table,near=proximity,cases=tails)


def read(key,h,rev):
    doc=load(result(key,h))
    require(doc["identity"]==signature(key,h,rev),"period status snapshot")
    for hz,q in doc["tests"].items():
        require(len(q["cases"])==sum(row["over10"]for kind in m.TARGETS
                for row in q["groups"][kind]["review"].values()),"one case per displayed tail point")
        for kind,g in q["groups"].items():
            for record in g.values():
                require(tuple(record)==GROUPS and sum(row["reference"]for row in record.values())>0,
                        "common reference states")
    return doc


def run(names):
    rev=version()
    marks=src.version()
    anchor=s.version()
    base=provider.version()
    start=time.monotonic()
    for key in names:
        require(key in p.keys(),"high rate")
        meta=load(feeds.BASE/(key+".json"))
        signals=provider.read(key,base)[1]if key!="M3"else None
        for h in p.HALVES:
            out=result(key,h)
            if not out.exists():
                stamp=signature(key,h,rev)
                doc=src.read(key,h,marks)
                data=p.records(key,h)
                truth=data["reference"].astype("f8")
                _,_,_,near=src.flags(truth)
                rows=signals[h-1]if signals else np.tile([-1.,-1.,np.nan],(len(truth),1))
                require(rows.shape==(len(truth),3),"status by frame")
                values=provider.columns(rows)
                transition=switches(doc,meta,h,values["status"])
                tests={str(hz):test(key,h,hz,meta,truth,data,values,doc,near,anchor)for hz in p.SPEEDS}
                require(rev==version()and signature(key,h,rev)==stamp,"code and inputs")
                save(out,dict(identity=stamp,switches=transition,tests=tests))
            saved=read(key,h,rev)
            print(key,h,len(saved["tests"]["10"]["cases"]),round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--key",action="append")
    args=cli.parse_args()
    run(args.key or p.keys())

