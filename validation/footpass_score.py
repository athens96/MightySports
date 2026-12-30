"""One-to-one event and continuous sequence comparisons for released FOOTPASS outputs."""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import groupby
import math

from common import HERE, OUT, guard, load, save
import footpass_clock as data
from footpass_clock import FPS, KINDS, MODELS, need

TAG="footpass-scores"
CLOCKS=(5,12,25)
SEQUENCES=("carry","send","shoot","return","third")
PLAYERS=("passes","takes","links")
PRIMARY="actor"
CHANNELS=("box","without","blank")
GROUPS=("act","side",PRIMARY)


def revision():
    return guard(TAG,[HERE/name for name in ("footpass_score.py","FOOTPASS_SCORE.md","footpass_clock.py",
                                             "FOOTPASS_CLOCK.md","SUCCESSOR.md")])


@dataclass(frozen=True)
class Bound:
    identity: str=PRIMARY
    delta: int=12
    threshold: float=.15
    offset: int=0


SETTINGS={
    "actor":Bound(),"act":Bound("act"),"side":Bound("side"),
    "strict":Bound(delta=5),"wide":Bound(delta=25),
    "half":Bound(threshold=.5),"upper":Bound(threshold=.75),"late":Bound(offset=FPS*30),
}


def group(row, how):
    if how=="act":
        return row[3]
    if how=="side":
        return row[1],row[3]
    need(how==PRIMARY,"group")
    return tuple(row[1:4])


def visible(row):
    return "box" if row[4] else "blank" if row[5] else "without"


def candidates(preds,rule):
    return [i for i,p in enumerate(preds) if p[4]>=rule.threshold]


def link(ref,preds,rule):
    """Map original prediction position to original label position, once, by decreasing confidence."""
    label=defaultdict(list)
    for j,r in enumerate(ref):
        label[group(r,rule.identity)].append((r[0],j))
    for counts in label.values():
        counts.sort()
    prior={}
    used=set()
    for i in sorted(candidates(preds,rule),key=lambda ix:-preds[ix][4]):
        p=preds[i]
        now=p[0]+rule.offset
        available=label.get(group(p,rule.identity),())
        best=min(((abs(now-t),t,j) for t,j in available if j not in used and abs(now-t)<=rule.delta),
                 default=None)
        if best is not None:
            j=best[-1]
            prior[i]=j
            used.add(j)
    return prior


def maximum(ref,preds,rule):
    def timeline(rows,js,shift):
        rows_by_key=defaultdict(list)
        for j in js:
            v=rows[j]
            rows_by_key[group(v,rule.identity)].append(v[0]+shift)
        return rows_by_key
    calls=timeline(preds,candidates(preds,rule),rule.offset)
    actual=timeline(ref,range(len(ref)),0)
    hits=Counter(dict.fromkeys(KINDS,0))
    for key,lst in actual.items():
        label=key if isinstance(key,int) else key[-1]
        times=sorted(calls.get(key,()))
        index=0
        for t in sorted(lst):
            while index<len(times) and times[index]<t-rule.delta:
                index+=1
            if index<len(times) and times[index]<=t+rule.delta:
                hits[KINDS[label-1]]+=1
                index+=1
    return hits


def match_scores(ref,preds,rule):
    result=link(ref,preds,rule)
    optimum=maximum(ref,preds,rule)
    labels=set(result.values())
    need(len(labels)==len(result),"label reuse")
    kinds={k:Counter(ref=0,pred=0,tp=0,max=optimum[k],box=0,blank=0,without=0,
                     boxHits=0,blankHits=0,withoutHits=0,early=0,late=0,exact=0,absFrames=0)
           for k in KINDS}
    for i in candidates(preds,rule):
        p=preds[i]
        d=kinds[KINDS[p[3]-1]]
        d["pred"]+=1
        if i in result:
            delay=p[0]+rule.offset-ref[result[i]][0]
            d["early" if delay<0 else "late" if delay>0 else "exact"]+=1
            d["absFrames"]+=abs(delay)
    for j,r in enumerate(ref):
        d=kinds[KINDS[r[3]-1]]
        tag=visible(r)
        d["ref"]+=1
        d[tag]+=1
        if j in labels:
            d["tp"]+=1
            d[tag+"Hits"]+=1
    for item in kinds.values():
        need(item["tp"]<=item["max"]<=min(item["ref"],item["pred"]) and
             item["tp"]==sum(item[k+"Hits"]for k in CHANNELS)==sum(item[k]for k in ("early","late","exact")),
             "cardinality")
    return result,kinds


def chains(rows,include=None):
    """A tie or any intervening event interrupts the sequence, including competing detections."""
    js=sorted(include if include is not None else range(len(rows)),key=lambda i:rows[i][0])
    marks=Counter(rows[i][0] for i in js)
    out={k:set()for k in SEQUENCES}
    for at in range(len(js)-1):
        seq=js[at:at+4]
        a,b,*more=[rows[i]for i in seq]
        def clean(e):
            return marks[e[0]]==1
        if not(a[3]==2 and b[3]==1 and a[1]==b[1] and a[2]!=b[2] and
               clean(a) and clean(b) and b[0]-a[0]<=3*FPS):
            continue
        out["carry"].add(tuple(seq[:2]))
        if not more:
            continue
        c=more[0]
        if not(clean(c) and c[1:3]==b[1:3] and c[0]-b[0]<=6*FPS and c[3] in (2,5)):
            continue
        out["send" if c[3]==2 else "shoot"].add(tuple(seq[:3]))
        if c[3]!=2 or len(more)<2:
            continue
        d=more[1]
        if clean(d) and d[3]==1 and d[1]==c[1] and d[2]!=c[2] and d[0]-c[0]<=3*FPS:
            out["return" if d[2]==a[2] else "third"].add(tuple(seq))
    return out


def sequence_scores(ref,preds,pairs,expected,called):
    invert={j:i for i,j in pairs.items()}
    result={}
    keys={}
    for kind in SEQUENCES:
        q=Counter(ref=len(expected[kind]),pred=len(called[kind]),tp=0,complete=0,missing=0,interrupted=0,
                  box=0,other=0,boxHits=0,otherHits=0)
        keys[kind]=set()
        for event in expected[kind]:
            r="box"if all(ref[j][4] for j in event) else "other"
            q[r]+=1
            if any(j not in invert for j in event):
                q["missing"]+=1
                continue
            q["complete"]+=1
            guessed=tuple(invert[j]for j in event)
            if guessed not in called[kind]:
                q["interrupted"]+=1
                continue
            q["tp"]+=1
            q[r+"Hits"]+=1
            keys[kind].add(event)
        need(q["tp"]+q["interrupted"]==q["complete"]==q["ref"]-q["missing"]
             and q["tp"]<=min(q["pred"],q["ref"]),"sequence counts")
        result[kind]=q
    return result,keys


def actors(key,events,assigned,linked):
    passes=[(i,) for i in assigned if events[i][3]==2]
    flow=chains(events,assigned)["carry"]
    for kind,parts in (("passes",passes),("takes",flow),("links",flow)):
        seen=Counter()
        for seq in parts:
            at=[data.actor(key,events[i]) for i in seq]
            team,shirt=at[-1]
            pair=(team,at[0][1],shirt) if kind=="links" else (team,shirt,0)
            seen[pair]+=int(linked is None or seq in linked[kind])
        yield kind,seen


def row_counts(key,ref,preds,pairs,paired):
    def bundle(rows,ids,ok=None):
        return dict(actors(key,rows,ids,ok))
    actual=bundle(ref,range(len(ref)))
    called=bundle(preds,candidates(preds,SETTINGS[PRIMARY]))
    matched={kind:paired["carry"]for kind in ("takes","links")}
    matched["passes"]={(j,)for j in pairs.values()}
    agreed=bundle(ref,range(len(ref)),matched)
    by_type={}
    for kind in PLAYERS:
        counts={}
        a,b,c=actual[kind],called[kind],agreed[kind]
        for person in sorted(set(a)|set(b)):
            need(c[person]<=min(a[person],b[person]),"linked participant")
            counts[person]=dict(ref=a[person],pred=b[person],tp=c[person])
        by_type[kind]=counts
    return by_type



def participants(splits):
    result={kind:[] for kind in PLAYERS}
    for kind,rows in result.items():
        identities=set().union(*(s[kind] for s in splits))
        for k in sorted(identities):
            d=data.add(s[kind].get(k,{}) for s in splits)
            a,b=d["ref"],d["pred"]
            rows.append(dict(team=k[0],shirt=k[1],other=k[2],**d,shared=min(a,b),miss=max(0,a-b),
                             extra=max(0,b-a),absError=abs(b-a)))
    return result


def intersections(a,b,total):
    result=dict(both=len(a&b),first=len(a-b),second=len(b-a),neither=total-len(a|b))
    need(min(result.values())>=0,"paired population")
    return result


def evaluate(key,doc):
    actual=doc["val"]["events"][key]
    expected=chains(actual)
    values,details={},{}
    by_model={}
    for mode in MODELS:
        pred=doc[mode]["events"][key]
        scores={}
        for setting,rule in SETTINGS.items():
            pairing,metrics=match_scores(actual,pred,rule)
            if setting==PRIMARY:
                chosen=pairing
            scores[setting]=metrics
        for k in KINDS:
            x,y,z=[scores[rule][k]["max"] for rule in GROUPS]
            need(x>=y>=z,"maximum constraints")
        calls=chains(pred,candidates(pred,SETTINGS[PRIMARY]))
        summary,pairs=sequence_scores(actual,pred,chosen,expected,calls)
        details[mode]=row_counts(key,actual,pred,chosen,pairs)
        by_model[mode]=dict(**pairs,**{k:{j for j in chosen.values() if actual[j][3]==i}
                                       for i,k in enumerate(KINDS,1)})
        values[mode]=dict(events=scores,chains=summary)
    counts=Counter(KINDS[r[3]-1]for r in actual)
    counts.update({k:len(v) for k,v in expected.items()})
    overlap={k:intersections(*(by_model[m][k]for m in MODELS),counts[k])for k in (*KINDS,*SEQUENCES)}
    return dict(period=data.half(key)[1],models=values,paired=overlap),details


def run():
    split=data.read()
    doc=data.originals()
    out=[]
    for meta in split:
        if meta["split"]!="val":
            continue
        halves,counts=zip(*(evaluate(k,doc)for k in meta["halves"]),strict=True)
        totals={m:participants([d[m] for d in counts])for m in MODELS}
        for mode in MODELS:
            blocks=[v["models"][mode] for v in halves]
            for kind in PLAYERS:
                chart=data.add(b["events"][PRIMARY]["pass"] if kind=="passes" else b["chains"]["carry"]
                               for b in blocks)
                persons=data.add(totals[mode][kind])
                need(all(persons[k]==chart[k]for k in ("tp","ref","pred")),"game people tally")
        out.append(dict(game=meta["game"],halves=halves,players=totals))
    save(OUT/TAG/"scores.json",dict(revision=revision(),clock=data.revision(),games=out))


def read():
    d=load(OUT/TAG/"scores.json")
    need(d["revision"]==revision() and d["clock"]==data.revision(), "engine changed")
    return d["games"]


if __name__=="__main__":
    run()
    for mode in MODELS:
        keys=[q["models"][mode]for row in read()for q in row["halves"]]
        print(mode,data.add(v for q in keys for v in q["events"][PRIMARY].values()))
        print(mode,{k:data.add(q["chains"][k]for q in keys) for k in SEQUENCES})
