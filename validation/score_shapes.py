"""Tactical geometry and style comparisons. Separate observation effects from lineup metadata."""
from __future__ import annotations
import bisect
import collections
import csv
import math

import numpy as np
from common import CACHE,OUT,load,save,ratio,file_hash
from feeds import BASE,SKILL,games,inputs,source,tree
from matchers import describe
from shapes import TARGET
from playback import versions

BLOCKS={"high_block":"high","medium_block":"mid","low_block":"low"}


def difference(rows,k):
    return {kind:describe([q[k] for q in rows if q["bucket"]==kind]) for kind in ("2–5","6–7","8–9","10","all")}


def profile(doc):
    counts=collections.Counter()
    ties=collections.Counter()
    forms=collections.Counter()
    for r in doc["styles"]:
        if len(r["choices"])==1:
            counts[r["kind"]]+=1
        else:
            ties.update(r["choices"])
    for r in doc["formations"]:
        if r["names"] and not r["weak"] and not r["close"]:
            forms[r["names"][0]]+=1
    return dict(unique=dict(counts),tiedChoices=dict(ties),calls=len(doc["styles"]),shapes=dict(forms),
                shapeSamples=len(doc["formations"]),ten=sum(q["n"]==10 for q in doc["formations"]),
                close=sum(bool(q["close"])for q in doc["formations"]),weak=sum(bool(q["weak"])for q in doc["formations"]))


def compare_blocks(doc,phases):
    # The provider distinguishes *block height*. An observed high press is not a
    # synonym for high block. This table measures context alignment only.
    candidates=[q for q in doc["styles"]if q["kind"] in BLOCKS.values() and len(q["choices"])==1]
    table=collections.Counter()
    starts=[q["a"]for q in phases]
    seen=set()
    same=set()
    for q in candidates:
        tick=round(q["t"]*10)
        i=bisect.bisect_right(starts,tick)-1
        if i<0 or tick>=phases[i]["b"] or q["scene"]!=phases[i]["period"]:
            key="unlinked"
        elif phases[i]["side"]==q["side"]:
            key="attacking"
        else:
            key=BLOCKS.get(phases[i]["defending"],"differentPhase")
        table[(q["kind"],key)]+=1
        if key in BLOCKS.values():
            seen.add(i)
            if q["kind"]==key:
                same.add(i)
    eligible=sum(q["defending"]in BLOCKS for q in phases)
    return dict(matrix={a:{b:k for (c,b),k in table.items()if c==a}for a in BLOCKS.values()},
                calls=len(candidates),included=sum(k for (_,b),k in table.items()if b in BLOCKS.values()),
                agreed=sum(k for (a,b),k in table.items()if a==b),eligible=eligible,covered=len(seen),anyAgreement=len(same))


def shape_rows(meta,full,observed):
    k=meta["key"]
    path=SKILL/(k+"_phases_of_play.csv")
    with path.open(encoding="utf-8-sig",newline="")as src:
        phases=[]
        for r in csv.DictReader(src):
            a,b=int(r["frame_start"]),int(r["frame_end"])
            if b<=a or (phases and a<phases[-1]["b"]):
                raise ValueError((k,"phase order",a,b))
            phases.append(dict(a=a,b=b,period=int(r["period"]),side=meta["sides"][r["team_in_possession_id"]],defending=r["team_out_of_possession_phase_type"],data=r))
    f={round(q[0]*10):q for q in full["state"]}
    v={round(q[0]*10):q for q in observed["state"]}
    if set(f)!=set(v):
        raise ValueError("visibility timestamps differ")
    with np.load(BASE/(k+".npz"),allow_pickle=False) as raw:
        xy=raw["xy"]
        periods=raw["period"]
        frames={round(t*10):i for i,t in enumerate(raw["t"])}
    members={s:[i for i,p in enumerate(meta["players"],1) if p["side"]==s]for s in ["H","A"]}
    excluded=collections.Counter()
    diffs=[]
    extreme=[]
    memberships=set()
    pitch=meta["pitch"]
    for phase in phases:
        for when,tick in [("start",phase["a"]),("end",phase["b"]-1)]:
            for side,offset in (("H",1),("A",4)):
                team="in" if phase["side"]==side else "out_of"
                key=f"team_{team}_possession_"
                w,d=(phase["data"][key+i+"_"+when]for i in ("width","length"))
                if tick in frames and periods[frames[tick]]!=phase["period"]:
                    excluded["differentHalf"]+=1
                    continue
                if (tick,side) in memberships:
                    excluded["duplicateEndpoint"]+=1
                    continue
                memberships.add((tick,side))
                if not w or not d:
                    excluded["missingDimensions"]+=1
                    continue
                if tick not in f:
                    excluded["missingFrame"]+=1
                    continue
                w,d=float(w),float(d)
                # Diagnostic: published spans are usually reproduced using all
                # players (including the goalkeeper) and an exclusive end index.
                p=xy[frames[tick],members[side]]
                p=p[np.isfinite(p[:,0])]
                if len(p)>=2:
                    dx,dy=(p.max(axis=0)-p.min(axis=0))*np.array(pitch)/[105,68]
                    extreme.append((round(float(dy-w),3),round(float(dx-d),3),when))
                n,fw,fd=f[tick][offset:offset+3]
                u,vw,vd=v[tick][offset:offset+3]
                if n!=10 or fw is None or fd is None:
                    excluded["incompleteOutfield"]+=1
                    continue
                if u<2 or vw is None or vd is None:
                    excluded["lessThanTwo"]+=1
                    continue
                if u>n or vw>fw+.001 or vd>fd+.001:
                    raise ValueError("observed spread must be a subset")
                group="2–5"if u<=5 else "6–7"if u<=7 else "8–9"if u<=9 else "10"
                diffs.append(dict(t=tick/10,side=side,bucket=group,n=u,
                                  dw=round(vw-fw,3),dd=round(vd-fd,3),
                                  allWidth=fw,allDepth=fd))
    return dict(phases=len(phases),hash=file_hash(path),
                blocksFull=compare_blocks(full,phases),blocksObserved=compare_blocks(observed,phases),
                external=dict(n=len(extreme),width=describe([q[0]for q in extreme]),
                              depth=describe([q[1]for q in extreme]),
                              close=sum(max(abs(w),abs(d))<=.05 for w,d,_ in extreme)),
                endpoints=len(memberships),excluded=dict(excluded),tests=diffs)


def compare_registration(meta,doc):
    # A nominal formation is not a frame-level label. Show this as a difference,
    # never as tactical classification accuracy.
    tree0=tree(inputs(meta["key"])[0])
    rows=[]
    for team in tree0.iter("Team"):
        side=meta["sides"][team.get("TeamId")]
        published=team.get("LineUp")
        target=published.split(" ")[0]
        items=[q for q in doc["formations"]if q["scene"]==1 and q["t"]<=900 and q["side"]==side]
        decided=[q for q in items if q["names"] and not q["weak"] and not q["close"]]
        counts=collections.Counter(q["names"][0] for q in decided)
        rows.append(dict(side=side,named=published,base=target,n=len(items),decided=len(decided),modes=dict(counts),
                         same=counts[target],top3=sum(target in q["names"] for q in decided)))
    return rows


def run(names):
    version=versions()
    for name in names:
        meta=load(BASE/(name+".json"))
        full=load(TARGET/(name+"-all.json"))
        if full["version"]["impl"]!=version:
            raise ValueError("frozen build mismatch")
        result=dict(key=name,title=meta["title"],source=meta["source"],full=profile(full))
        if source(name)=="skill":
            observed=load(TARGET/(name+"-observed.json"))
            if observed["version"]["impl"]!=version:
                raise ValueError("frozen build mismatch")
            result.update(observed=profile(observed),**shape_rows(meta,full,observed))
        if source(name)=="dfl":
            result["registration"]=compare_registration(meta,full)
        save(OUT/"shapes"/(name+".json"),result)
        print(name,result["full"]["calls"],result.get("phases"),result.get("excluded"),flush=True)


if __name__=="__main__":
    import sys
    run(sys.argv[1:] or games())

