"""Switch by elapsed input at the moment of inference. Never infer time from a label."""
from __future__ import annotations

import numpy as np

from common import HERE, CACHE, OUT, guard, file_hash, load, save
import cold_model as m
import cold_features as c
import cold_score as score
import attack_alerts as a
import attack_score as old
import transfer_echo as ext
import transfer_score as transfer

TAG="history-switch"
REPLAY={"bridge":(True,2),"patient":(True,3),"halves":(False,2),"halvesThree":(False,3)}
US=("bridge","patient")


def version():
    return guard(TAG,[HERE/name for name in ("COLD_BRIDGE.md","COLD_ALARMS.md","cold_bridge.py","cold_model.py",
        "cold_score.py","attack_alerts.py","attack_score.py","transfer_score.py","matchers.py")])


def path(key):
    return OUT/TAG/(key+".json")


def signature(key,label,rev):
    return dict(code=rev,inputs=file_hash(m.path(label)),earlier=file_hash(score.destination(key)))


def ages(tick,groups):
    fresh=np.r_[True,np.diff(groups)!=0]
    if not len(tick)or (np.diff(groups)<0).any()or (np.diff(tick)<=0).any() or (np.diff(tick)[~fresh[1:]]!=2).any():
        raise ValueError("bad event grid")
    first=np.maximum.accumulate(np.where(fresh,np.arange(len(groups)),0))
    return tick-tick[first]


def emit(tick,groups,high,early,minimum):
    if minimum not in (2,3)or high.shape!=(2,len(tick))or (high.sum(axis=0)>1).any():
        raise ValueError("invalid support")
    # Independent state-machine implementation of the existing onset policy.
    result=[]
    for i in range(len(tick)):
        if i==0 or groups[i]!=groups[i-1]:
            count=[0,0]
            active=[-1000,-1000]
            latest=[-1000,-1000]
        t=int(tick[i])
        limit=minimum if early[i]else 2
        for side in (0,1):
            count[side]=count[side]+1 if high[side,i]else 0
            if count[side]<limit:
                continue
            if t-active[side]>10 and t-latest[side]>=40:
                result.append((i,side))
                latest[side]=t
            active[side]=t
    return result


def alarms(tick,part,now,prior,initial,after,minimum):
    for votes in (now,prior):
        a.validate(tick,part,votes)
    age=ages(tick,part)
    early=age<c.WINDOW
    votes=np.where(early,now,prior)
    threshold=np.where(early,initial,after)
    eligible=(votes>votes[::-1])&(votes>=threshold)
    output=emit(tick,part,eligible,early,minimum)
    if minimum==2:
        # Encoding is used only to check the boolean onset computation.
        expected=a.alerts(tick,part,eligible.astype("i1"),1)
        if output!=list(zip(*expected)):
            raise ValueError("legacy policy disagreement")
    indices=np.flatnonzero(age==80)[::53]
    cuts=np.unique(np.r_[indices,indices-1,np.array([i for i,_ in output],dtype=int)[::5]])
    for stop in cuts:
        start=int(np.searchsorted(part,part[stop]))
        selected=slice(start,stop+1)
        sample=emit(tick[selected],part[selected],eligible[:,selected],early[selected],minimum)
        if [(i-start,who)for i,who in output if start<=i<=stop]!=sample:
            raise ValueError("later votes changed earlier output")
    return output,votes,age,len(cuts)


def check_continuous(tick,group,votes,cut,held):
    raw=a.alerts(tick,group,votes,cut)
    high=(votes>=cut)&(votes>votes[::-1])
    if emit(tick,group,high,np.ones(len(tick),dtype=bool),2)!=list(zip(*raw)):
        raise ValueError("fixed model mismatch")
    if held is not None and len(raw[0])!=held["pred"]:
        raise ValueError("incompatible baseline")
    return len(raw[0])


def league(k,stored,thresholds,origin):
    tick,scene=a.stamps(k)
    all_rows,refs=old.references(k,m.KIND)
    with np.load(c.target(k),allow_pickle=False)as data:
        group=data["group"]
        if not np.array_equal(data["age"],ages(tick,group)):
            raise ValueError("inconsistent elapsed time")
    prior=origin["views"]
    data={name:stored[k+"_"+name]for name in ("short","original","new","continuous")}
    tested=0
    for name,(code,criterion,reset)in m.CONDITIONS.items():
        tested+=check_continuous(tick,group if reset else scene,data[code],thresholds[criterion],prior[name])
    result={}
    checks=0
    for name,(split,minimal)in REPLAY.items():
        parts=group if split else scene
        x,y=(data["new"],data["short"]) if split else (data["continuous"],data["original"])
        found,votes,age,count=alarms(tick,parts,x,y,thresholds["mixed"],thresholds["original"],minimal)
        checks+=count
        events=[dict(scene=int(scene[j]),kind=m.KIND,t=int(tick[j]),side=c.f.SIDES[i],vote=int(votes[i,j]))
               for j,i in found]
        rank=old.score(events,all_rows,refs,tick,scene,votes[0]>=0)
        fired=rank["events"]
        short=[row for (j,_),row in zip(found,fired,strict=True)if age[j]<80]
        result[name]=dict(**rank["scores"]["inside"],early=len(short),earlyHits=sum(r[4]=="hit"for r in short),
            hits=sorted(p[5]for p in fired if p[4]=="hit"),delay=[p[4]for p in rank["cases"]if p[4]is not None],
            opposite=rank["scores"]["opposite"]["tp"],shift=rank["scores"]["late"]["tp"])
    return dict(views=result,checks=checks,control=tested)


def ussf(k,stored,thresholds,origin):
    with np.load(ext.target(k),allow_pickle=False)as p:
        tick,part,shape,lengths,times=[p[r]for r in ("tick","scene","shape","duration","clock")]
    if np.any(np.abs(ages(tick,part)*.1-times)>1.e-7):
        raise ValueError("clip clock disagreement")
    a0,_,x,_=ext.clips.play(k)
    mask=transfer.us.mask(x,a0)
    cases={}
    checks=0
    fixed=0
    for name in US:
        cfg={}
        for setting in ext.ASSIGNMENTS:
            x,y=(stored[k+"_"+setting+"_"+tag]for tag in ("new","short"))
            if name==US[0]:
                for votes,rule in ((x,"mixed"),(y,"original")):
                    fixed+=check_continuous(tick,part,votes,thresholds[rule],None)
            found,votes,age,count=alarms(tick,part,x,y,thresholds["mixed"],thresholds["original"],REPLAY[name][1])
            checks+=count
            rows=[[int(part[j]),round(float(times[j]),4),c.f.SIDES[i],int(votes[i,j])]for j,i in found]
            cfg[setting]={m.ARM:{m.KIND:dict(events=rows)}}
        choices=transfer.clip_slots(cfg,shape,lengths,m.ARM,m.KIND)
        for scope,eligible in (("all",np.ones_like(mask)),("clean",~mask),("warnings",mask)):
            cases.setdefault(scope,{})[name]={}
            for direction,indices in choices.items():
                t=indices[eligible]
                hit=t[t<999]
                observed={str(cut):int(np.sum(t<=cut))for cut in transfer.us.CUTS}
                if name=="bridge":
                    old=origin["groups"][scope]["rows"][direction]["mixed"]["times"]
                    if any(old[u]["found"]!=observed[u]for u in ("20","40")):
                        raise ValueError("unexpected early change")
                cases[scope][name][direction]=dict(times=observed,median=round(float(np.median(hit))/10,3)if len(hit)else None)
    return dict(groups=cases,checks=checks,control=fixed)


def checked(key,rev):
    q=load(path(key))
    if q["key"]!=key or q["signature"]!=signature(key,q["label"],rev):
        raise ValueError("changed switch comparison")
    return q


def main():
    rev,baseline,initial=version(),score.version(),m.version()
    for label,fold in m.design().items():
        doc=m.checked(label,fold,initial)
        with np.load(m.votes_path(label),allow_pickle=False)as archive:
            for key in ext.clips.GROUPS if label==m.EXTERNAL else fold["test"]:
                origin=score.checked(key,baseline)
                if not path(key).exists():
                    sig=signature(key,label,rev)
                    method=ussf if label==m.EXTERNAL else league
                    result=method(key,archive,doc["thresholds"],origin)
                    if signature(key,label,rev)!=sig:
                        raise ValueError("switch experiment drift")
                    save(path(key),dict(signature=sig,key=key,label=label,**result))
                q=checked(key,rev)
                print(key,q["checks"],q["control"],flush=True)


if __name__=="__main__":
    main()

