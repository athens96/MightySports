"""Independent pass reconciliation per player, split by passer and receiver.

A hit is always the *whole* pair and time window. A passer only, a name match
across matches, or a switch of two recipients earns no credit on either side.
"""
from __future__ import annotations
from collections import Counter, defaultdict

from common import CACHE,load,ratio,rates,summarize
from feeds import BASE
from collect import soccer


def within_match(match):
    key=match["key"]
    tag=match["tag"]
    meta=load(BASE/(key+".json"))
    source=load(CACHE/"evidence"/tag/(key+".json"))
    if meta["key"]!=key or meta["source"]!=match["source"]:
        raise ValueError("source mismatch")
    players={i:p for i,p in enumerate(meta["players"],1)}
    fields={"sent":"track","received":"other"}
    predicted=source["predictions"]
    labels=source["labels"]
    matches=source["pairs"]
    result=match["primary"]
    if rates(len(matches),len(predicted),len(labels))!=result:
        raise ValueError("denominators")
    pi,ri=set(),set()
    for i,j in matches:
        p,r=predicted[i],labels[j]
        if i in pi or j in ri or any(p[u]!=r[u]for u in ("scene","side","track","other")):
            raise ValueError("nonunique or incorrect association")
        pi.add(i)
        ri.add(j)
        for u in (("from","t") if meta["source"]=="metrica"else ("from",)):
            if abs(p[u]-r[u])>.600001:
                raise ValueError("association time")
    def count(rows,field):
        c=Counter()
        for r in rows:
            k=r[field]
            if k not in players or players[k]["side"]!=r["side"]:
                raise ValueError((key,"player/side mismatch",k,r["side"]))
            c[k]+=1
        return c
    totals={}
    for keyname,field in fields.items():
        raw=count(labels,field)
        calls=count(predicted,field)
        hits=count([labels[j]for j in ri],field)
        totals[keyname]={k:rates(hits[k],calls[k],raw[k])for k in players}
        if summarize(list(totals[keyname].values()))!=result:
            raise ValueError("per-player sum")
    histories=defaultdict(Counter)
    if match["rate"]!=25:
        events=load(CACHE/"decisions"/tag/(key+".json"))
        if {r["id"] for r in events if r["outcome"]=="successful"}!={r["id"]for r in labels}:
            raise ValueError("application and event rows disagree")
        for r in events:
            if not r["target"]:
                continue
            c=histories[r["actor"]]
            c["targetKnown"]+=1
            c["available"]+=int(r["status"]=="available")
            c["included"]+=int(r["choice"]is not None)
            c["topThree"]+=int(r["rank"] is not None and r["rank"]<=3)
            c["completed"]+=int(r["outcome"]=="successful")
            c["first"]+=int(r["rank"]==1)
    data=[]
    for idx,profile in players.items():
        a,b=totals["sent"][idx],totals["received"][idx]
        if not (a["ref"]+a["pred"]+b["ref"]+b["pred"] or histories[idx]["targetKnown"]):
            continue
        role=histories[idx]
        if match["rate"]!=25 and role["completed"]!=a["ref"]:
            raise ValueError("passer counts")
        # A track number is local to a match, never a substitute for a persistent name.
        row=dict(key=key,tag=tag,track=idx,shirt=profile["number"],team=profile["side"],keeper=profile["keeper"],
                 sent=a,received=b)
        if match["rate"]!=25:
            row.update(decisions={k:role[k]for k in ("targetKnown","available","included","topThree","first")})
        data.append(row)
    return data


def player_report(games):
    rows=[]
    for m in games:
        rows.extend(within_match(m))
    return rows


def transitions(a,b):
    left=load(CACHE/"evidence"/a["tag"]/(a["key"]+".json"))
    right=load(CACHE/"evidence"/b["tag"]/(b["key"]+".json"))
    if a["key"]!=b["key"]or left["labels"]!=right["labels"]:
        raise ValueError("need same game with identical references")
    hit1={j for _,j in left["pairs"]}
    hit2={j for _,j in right["pairs"]}
    n=len(left["labels"])
    return dict(both=len(hit1&hit2),first=len(hit1-hit2),second=len(hit2-hit1),neither=n-len(hit1|hit2),
                refs=n,improves=int(len(hit2)>len(hit1)),worsens=int(len(hit2)<len(hit1)),unchanged=int(len(hit2)==len(hit1)))


def compare_variants(matches,first,second):
    base={m["key"]:m for m in matches if m["tag"]==first}
    comp={m["key"]:m for m in matches if m["tag"]==second}
    if not base or set(base)!=set(comp):
        raise ValueError("no shared games")
    counts=Counter()
    for key in base:
        counts.update(transitions(base[key],comp[key]))
    return dict(firstTag=first,secondTag=second,**counts)


if __name__=="__main__":
    q=soccer()["matches"]
    result=player_report(q)
    print("player-variants",len(result))
    for name in ("skill-10-observed","dfl-10-all","metrica-10-all"):
        print(name,len([r for r in result if r["tag"]==name]))
        print(compare_variants(q,name,name.replace("-10-","-5-")))
