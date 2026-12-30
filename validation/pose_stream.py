"""Emit suggestions without reference event times and assess their subsequent use."""
from __future__ import annotations

import bisect
import math
from collections import defaultdict, Counter

from common import OUT, HERE, save, load, guard, file_hash
import feeds
import pose_pass as pose
import pose_score as score
from pose_pass import require

TAG="pose-stream"
RESULT=OUT/TAG/"continuous.json"
POLICIES=("always","once","steady")
BASE=("app","near")
EXTRA=("safe","guard")
MISSES=("outside","early","late","unsuccessful","offside","successful")


def names(enabled):
    return BASE+EXTRA if enabled else BASE


def tick(value):
    n=round(10*value)
    require(math.isfinite(value) and n/10==value,"unrecognised clock")
    return n


def orders(raw,scene):
    half,t,actor,team,items=raw
    stamp=tick(t)
    require(len({r[0]for r in items})==len(items)and all(r[0]!=actor for r in items),"options")
    if scene is None:
        votes=pose.choices(items_for_rank(items),{},True)
        return dict(app=votes["app"][:3],near=votes["near"][:3]),False
    sign=scene.meta["directions"][half-1]*(1 if team=="H" else -1)
    require(scene.team[actor]==team,"ball handler team")
    axes=scene.heading(stamp,half,actor,sign)
    candidates=scene.app_choices(stamp,half,actor,items)
    votes=pose.choices(candidates,axes,True)
    return {m:votes[m][:3]for m in names(True)},axes.get("shoulder")is not None


def items_for_rank(items):
    return [(d,None,q,s)for q,s,d,_ in items]


def proposals(rows,hz,scene=None):
    """Produce a sequence independently of any event file."""
    step=10//hz
    history={k:{}for k in POLICIES}
    last=None
    recent=None
    for row in rows:
        h,t,actor,team,items=row
        stamp=tick(t)
        require(last is None or (h,stamp)>last,"unordered suggestion")
        last=h,stamp
        if not items:
            recent=None
            continue
        slot=h,team,actor
        ranks,angle=orders(row,scene)
        linked=bool(recent and recent["slot"]==slot and stamp-recent["stamp"]==step)
        length=stamp-recent["begin"] if linked else 0
        emit=["always"]
        for k in ("once","steady"):
            if k=="steady" and length<4:
                continue
            if stamp-history[k].get(slot,-1000000)>=10:
                emit.append(k)
                history[k][slot]=stamp
        overlap={}
        if linked:
            for m,top in ranks.items():
                prev=recent["rank"][m]
                overlap[m]=[int(top[0]!=prev[0]),int(set(top)!=set(prev))]
        recent=dict(slot=slot,stamp=stamp,begin=stamp-length,angle=angle,rank=ranks,
                    orders=[r[0]for r in items],change=overlap,emit=emit)
        yield recent


class Possessions:
    def __init__(self,references):
        self.refs=references
        self.options=defaultdict(list)
        self.starts={}
        self.lo=[]
        self.hi=[]
        for j,r in enumerate(references):
            low,high=tick(r["start"]),tick(r["from"])
            require(low<=high,"reference order")
            self.lo.append(low)
            self.hi.append(high)
            slot=r["scene"],r["side"],r["track"]
            self.options[slot].append(j)
        for slot,seq in self.options.items():
            seq.sort(key=self.lo.__getitem__)
            self.starts[slot]=[self.lo[j]for j in seq]

    def candidates(self,q):
        slot,stamp=q["slot"],q["stamp"]
        begins=self.starts.get(slot,())
        right=bisect.bisect_right(begins,stamp)
        # Earlier long possessions may overlap with a short later possession.
        live=[j for j in self.options.get(slot,())[:right]if stamp<=self.hi[j]]
        if not live:
            return None,None,"outside",0
        valid=[j for j in live if 2<=self.hi[j]-stamp<=10]
        if valid:
            best=min(valid,key=lambda j:(self.hi[j],j))
            return best,self.hi[best]-stamp,self.refs[best]["outcome"],len(valid)
        return None,None,"late"if min(self.hi[j]for j in live)-stamp<2 else"early",0


def trials(sample,refs,hz,enabled,frames,owners):
    methods=names(enabled)
    base=dict(frames=frames,owners=owners,step=10//hz,seen=len(sample),
              adjacent=sum(bool(r["change"])for r in sample),total=len(refs),
              successful=sum(r["outcome"]=="successful"for r in refs))
    base["stability"]={m:[sum(r["change"][m][i]for r in sample if r["change"])for i in (0,1)]
                       for m in methods}
    oracle=Possessions(refs)
    tags=[oracle.candidates(q)for q in sample]
    result={}
    for kind in POLICIES:
        rows=[(r,d)for r,d in zip(sample,tags,strict=True)if kind in r["emit"]]
        reasons=Counter(why for _,(_,_,why,_) in rows)
        require(set(reasons)<=set(MISSES),"unexpected result")
        good=[(r,e,t,refs[e]["other"])for r,(e,t,why,_) in rows if why=="successful"]
        require(all(other is not None for _,_,_,other in good),"missing completed pass")
        include=[(r,e,t,target)for r,e,t,target in good if target in r["orders"]]
        stats=dict(n=len(rows),multiple=sum(n>1 for _,(_,_,_,n) in rows),
                angled=sum(r["angle"]for r,_ in rows),linked=len({e for _,e,_,_ in good}),
                covered=len(include),distinct=len({e for _,e,_,_ in include}),
                outcomes={k:reasons[k]for k in MISSES})
        ranks={}
        for method in methods:
            counts=[0,0]
            top=set()
            first={}
            for r,e,t,target in include:
                table=r["rank"][method]
                if target==table[0]:
                    counts[0]+=1
                    top.add(e)
                if target in table:
                    counts[1]+=1
                    first.setdefault(e,t)
                    require(t<=first[e],"future head start")
            ranks[method]=dict(one=counts[0],three=counts[1],best=len(top),any=len(first),
                          lead=[sum(t==i for t in first.values()) for i in range(2,11)])
            require(sum(ranks[method]["lead"])==len(first)<=stats["distinct"]<=stats["linked"]<=base["successful"]
                    and len(top)<=len(first)<=counts[1]<=stats["covered"]<=len(good)<=len(rows),
                    "emission consistency")
        result[kind]=dict(**stats,methods=ranks)
    require(result["always"]["n"]==base["seen"]<=base["owners"]<=base["frames"],"initial frames")
    return dict(**base,policies=result)


def replay(key):
    scene=pose.Scene(key)if key in pose.pose.KEYS else None
    pending=[]
    for hz,visible in pose.APP_MODES:
        rows=pose.ledger(key,hz,visible).rows
        frames=load(pose.path(key,hz,visible))["frames"]
        calls=list(proposals(rows,hz,scene))
        # A prefix replay cannot change past proposals or their throttling.
        count=len(rows)//2
        require(calls[:sum(bool(r[-1])for r in rows[:count])]==list(proposals(rows[:count],hz,scene)),
                "prefix drift")
        pending.append((hz,visible,calls,frames,len(rows)))
    meta=load(feeds.BASE/(key+".json"))
    labels=pose.score_options.targets(meta)
    return dict(key=key,title=meta["title"],pose=bool(scene),
        modes={pose.app_id(hz,visible,0)[:-2]:trials(calls,labels,hz,bool(scene),frames,owners)
              for hz,visible,calls,frames,owners in pending})


def games():
    return [k for k in feeds.games()if feeds.source(k)=="skill"]


def version():
    return dict(revision=guard(TAG,[HERE/"pose_stream.py",HERE/"POSE_STREAM.md"]),
        pose=pose.version(),review=score.version(),
        labels=[file_hash(feeds.SKILL/(key+"_dynamic_events.csv"))for key in games()],
        ledgers=[file_hash(pose.path(key,*mode))for key in games()for mode in pose.APP_MODES])


def read():
    data=load(RESULT)
    require(data["version"]==version(),"stream provenance")
    return data["experiments"]


if __name__=="__main__":
    all_rows=[]
    for key in games():
        r=replay(key)
        all_rows.append(r)
        print(key,r["modes"]["10-seen"]["seen"],r["pose"],flush=True)
    require(len(all_rows)==20 and sum(r["pose"]for r in all_rows)==2,"game set")
    save(RESULT,dict(version=version(),experiments=all_rows))

