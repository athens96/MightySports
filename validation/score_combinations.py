"""End-to-end recovery of overlapping windows, as distinct from individual passes."""
from __future__ import annotations

from collections import Counter, defaultdict
import csv
from itertools import pairwise
import math
from pathlib import Path
import statistics

from common import OUT, file_hash, load, save
from combinations import FOLDER, TAG, covered, signature, variants
from feeds import BASE, METRICA, SKILL, index, source
from matchers import pair
from playback import path, versions
import reference

GROUPS = ("two","three","four","return","clear")
STAGES = ("ref","first","last","matched","ordered","together","leading","named","live")
EPS = 1e-6


def point(a, b, w=1., h=1.):
    if a in (None,"") or b in (None,""):
        return None
    p = (float(a)*w, float(b)*h)
    if not all(map(math.isfinite,p)):
        raise ValueError("non-finite point")
    return p


def metrica(meta):
    docs = reference.metrica(meta)
    lookup = {r["id"]:r for r in docs["passes"]}
    actors = index(meta["players"])
    events = load(METRICA/"Sample_Game_3_events.json")["data"]
    output = []
    prev = None
    for row in events:
        typ = row["type"]["name"]
        if typ == "CARRY" and prev:
            if (prev["other"]==actors[row["from"]["id"]]
                    and prev["scene"]==row["period"] and prev["side"]==meta["sides"][row["team"]["id"]]):
                continue
        if typ != "PASS":
            prev = None
            continue
        a,b = row["start"],row["end"]
        item = dict(lookup[row["index"]], previous=prev["id"] if prev else None,
                    a=point(a["x"],a["y"],105,68), b=point(b["x"],b["y"],105,68))
        output.append(item)
        prev = item
    return output, len(lookup)


def skill(meta):
    doc = reference.skill(meta)
    lookup = {r["id"]:r for r in doc["passes"]}
    possessions = doc["possession"]
    def pos(q, suffix):
        return point(q["x_"+suffix], q["y_"+suffix])
    with (SKILL/(meta["key"]+"_dynamic_events.csv")).open(encoding="utf-8-sig",newline="") as f:
        starts = {q["event_id"]:(pos(q,"start"),pos(q,"end"))
                  for q in csv.DictReader(f) if q["event_type"]=="player_possession"}
    if list(starts)!=[q["id"] for q in possessions]:
        raise ValueError("different possession order")
    result = []
    for n,(a,b) in enumerate(pairwise(possessions)):
        if b["start"] < a["start"]:
            raise ValueError("out of order")
        q = lookup.get(a["id"])
        if (not q or not q["matched"] or q["other"]!=b["track"] or b["start"]<=a["end"]
                or b["side"]!=a["side"] or a["scene"]!=b["scene"] or b["begin"]!="pass_reception"):
            continue
        result.append(dict(q,t=b["start"], previous=possessions[n-1]["id"] if n else None,
                           a=starts[a["id"]][1], b=starts[b["id"]][0]))
    return result,len(lookup)


def links(first, second):
    return (second["previous"] == first["id"] and first["side"]==second["side"]
            and first["other"]==second["track"] and first["scene"]==second["scene"]
            and second["from"]>=first["t"]-EPS and second["t"]-first["t"]<=5+EPS)


def windows(refs):
    for start, a in enumerate(refs):
        for length, group in enumerate(GROUPS[:3],2):
            chunk = refs[start:start+length]
            if len(chunk)!=length or not links(chunk[-2],chunk[-1]) or chunk[-1]["t"]-a["from"]>10+EPS:
                break
            idx = tuple(range(start,start+length))
            yield group,idx,None
            b=chunk[-1]
            if (length!=2 or a["track"]!=b["other"] or a["track"]==a["other"]
                    or b["from"]-a["t"]>1.8+EPS or b["t"]-a["from"]>5+EPS or not a["a"] or not b["b"]):
                continue
            distance = math.dist(a["a"],b["b"])
            if distance>=2-EPS:
                yield "return",idx,distance
            if distance>=3-EPS:
                yield "clear",idx,distance


def classify(individual, events, cards, adj):
    hits=[individual.get(i) for i in adj]
    matched=all(x is not None for x in hits)
    ordered=matched and all(y==x+1 for x,y in pairwise(hits))
    first,last=hits[0] is not None,hits[-1] is not None
    seq = [events[x]["id"] for x in hits] if matched else []
    pos = cards.get(seq[0]) if ordered else None
    if pos:
        card,offset=pos
        same = card["passes"][offset:offset+len(seq)]==seq
    else:
        same = False
    leading=same and not offset
    named=leading and len(seq)==2 and card["kind"]=="oneTwo"
    return dict(ref=True, first=first, last=last, matched=matched, ordered=ordered, together=same,
                leading=leading, named=named, live=named and card["live"] is True)


def score(refs, n, frozen, cards):
    ordered = frozen["events"]
    pred = [q for q in ordered if q["type"]=="pass"]
    lookup = {q["id"]:i for i,q in enumerate(ordered)}
    match = {j:lookup[pred[i]["id"]] for i,j in pair(pred,refs,times=("from","t"))}
    index = {}
    one = 0
    now = 0
    for q in cards:
        if q["kind"]=="oneTwo":
            one+=1
            now+=int(q["live"])
        for i, key in enumerate(q["passes"]):
            if key in index or ordered[lookup[key]]["type"]!="pass":
                raise ValueError("card pass reused or invalid")
            index[key]=q,i
    bins={k:Counter(dict.fromkeys(STAGES,0)) for k in GROUPS}
    returned=[]
    for group,seq,dist in windows(refs):
        state=classify(match,ordered,index,seq)
        bins[group].update({k:int(v) for k,v in state.items()})
        if group!="return":
            continue
        a,b=refs[seq[0]],refs[seq[-1]]
        lag=None
        if state["named"]:
            final=ordered[match[seq[-1]]]
            lag=round(final["known"]-final["t"],4)
            if lag<0:
                raise ValueError("future action")
        returned.append(dict(id=a["id"],side=a["side"],scene=a["scene"],track=a["track"],other=a["other"],
                             start=a["from"],at=a["t"],release=b["from"],end=b["t"],gap=round(dist,4),
                             delay=lag,**state))
    if bins["return"]["named"]>one or bins["return"]["live"]>now or now>one:
        raise ValueError("one-to-one pairing")
    return dict(all=n,verified=len(refs),matches=len(match),pred=len(pred),inCards=len(index),
                labelled=one,realTime=now,bins=bins,returns=returned)


def main():
    expected=signature()
    app=versions()
    for key in covered():
        meta=load(BASE/(key+".json"))
        refs,n=(metrica if source(key)=="metrica" else skill)(meta)
        if len(set(q["id"] for q in refs))!=len(refs):
            raise ValueError("duplicate provider event")
        for tag,hz,visible in variants(key):
            dest=FOLDER/tag/(key+".json")
            payload=load(dest)
            saved=path(key,hz,visible)
            stamp=payload["stamp"]
            if (stamp["app"]!=app or stamp["runner"]!=expected or stamp["events"]!=file_hash(saved)
                    or stamp["xy"]!=file_hash(BASE/(key+".npz")) or (payload["tag"],payload["key"])!=(tag,key)):
                raise ValueError("incorrect replay")
            result=score(refs,n,load(saved),payload["cards"])
            save(OUT/TAG/tag/(key+".json"), dict(key=key,tag=tag,score=file_hash(Path(__file__)),
                 input=file_hash(dest),**result))
            print(key,tag,n,len(refs),list(result["bins"]["return"].values()),flush=True)


def totals(rows):
    numeric=("all","verified","matches","pred","inCards","labelled","realTime")
    agg={k:sum(v[k] for v in rows) for k in numeric}
    bins={g:{k:sum(v["bins"][g][k] for v in rows) for k in STAGES} for g in GROUPS}
    for key,b in bins.items():
        steps=[b[k] for k in ("ref","matched","ordered","together","leading","named","live")]
        if (steps!=sorted(steps,reverse=True) or b["matched"]>min(b["first"],b["last"])
                or max(b["first"],b["last"])>b["ref"]):
            raise ValueError((key,b))
    returns=[dict(key=row["key"],**e) for row in rows for e in row["returns"]]
    lag=[e["delay"] for e in returns if e["named"]]
    if len(lag)!=bins["return"]["named"] or len(returns)!=bins["return"]["ref"]:
        raise ValueError("return denominator")
    return dict(**agg,games=len(rows),bins=bins,lag=statistics.median(lag) if lag else None,returns=returns)


def collect():
    cases=defaultdict(list)
    for k in covered():
        for tag,_,_ in variants(k):
            row=load(OUT/TAG/tag/(k+".json"))
            if (row["score"]!=file_hash(Path(__file__)) or row["tag"]!=tag or row["key"]!=k
                    or row["input"]!=file_hash(FOLDER/tag/(k+".json"))):
                raise ValueError("inconsistent data")
            cases[tag].append(row)
    result = {tag:totals(rows) for tag,rows in cases.items()}
    if len(covered())!=21 or len(result)!=6:
        raise ValueError("unexpected match split")
    for prefix in ("skill","metrica"):
        subset=[q for k,q in result.items() if k.startswith(prefix)]
        for q in subset:
            stamp=lambda v: [(e["key"],e["id"],e["start"],e["end"]) for e in v["returns"]]
            if stamp(q)!=stamp(subset[0]) or any(q[g]!=subset[0][g] for g in ("all","verified")):
                raise ValueError("different reference set")
    return result


def csv_rows():
    for key in covered():
        for tag,_,_ in variants(key):
            q=load(OUT/TAG/tag/(key+".json"))
            head={k:v for k,v in q.items() if k not in ("bins","returns","score","input")}
            for group,values in q["bins"].items():
                yield dict(**head,window=group,**values)


if __name__=="__main__":
    main()
    for tag,q in collect().items():
        print(tag,q["bins"]["two"],q["bins"]["return"],q["labelled"],q["realTime"])

