"""Retrospective tests of live options. A rank is not a prediction of optimal play.

Known release times only define evaluation instants. No previously computed
decision is skipped to search for a more favourable owner, rank or observation.
"""
from __future__ import annotations

import argparse
import bisect
import collections
import csv
from pathlib import Path

from common import CACHE,OUT,load,rates,ratio,save
from feeds import BASE,SKILL,index,source
from options import TARGET
from reference import read


def targets(meta):
    refs=read(meta)
    if meta["source"]!="skill":
        return [dict(x,outcome="successful") for x in refs["passes"]]
    tags=index(meta["players"])
    for new,old in refs["summary"]["aliases"].items():
        tags[new]=tags[old]
    choices=collections.defaultdict(list)
    passes=[]
    with (SKILL/(meta["key"]+"_dynamic_events.csv")).open(encoding="utf-8-sig",newline="")as f:
        for q in csv.DictReader(f):
            if q["event_type"]=="passing_option" and q["passing_option_at_pass_moment"]=="True":
                origin=q["associated_player_possession_event_id"]
                choices[origin].append((tags[q["player_in_possession_id"]],tags[q["player_id"]],int(q["period"])))
            if q["event_type"]!="player_possession"or q["end_type"]!="pass":
                continue
            count=q["n_passing_options_at_end"]
            other=q["player_targeted_id"]
            passes.append(dict(id=q["event_id"],scene=int(q["period"]),side=meta["sides"][q["team_id"]],
                      track=tags[q["player_id"]],other=tags[other]if other else None,start=int(q["frame_start"])/10,
                      outcome=q["pass_outcome"],phase=q["team_in_possession_phase_type"]or "unknown",
                      high=q["high_pass"],expected=int(count) if count else None,**{"from":int(q["frame_end"])/10}))
    for p in passes:
        selected=choices[p["id"]]
        if any(actor!=p["track"] or period!=p["scene"]for actor,_,period in selected):
            raise ValueError("wrong owner or period")
        names={other for _,other,_ in selected}
        if any(meta["players"][tag-1]["side"]!=p["side"] for tag in names | {p["track"]} | ({p["other"]}if p["other"] else set())):
            raise ValueError((meta["key"],p["id"],"inconsistent team"))
        p["listState"]="missing"if p["expected"]is None else ("agrees"if p["expected"]==len(names)else "differs")
        p["alternatives"]=sorted(names)
    successful={p["id"]:(p["track"],p["other"],p["from"])for p in passes if p["outcome"]=="successful"}
    if successful!={p["id"]:(p["track"],p["other"],p["from"])for p in refs["passes"]}:
        raise ValueError("inconsistent reference")
    return passes


class Decisions:
    def __init__(self,data):
        self.rows=data
        self.keys=[(q[0],q[1])for q in data]
        if any(x>=y for x,y in zip(self.keys,self.keys[1:])):
            raise ValueError("duplicate or unordered decisions")

    def at(self,p,lead=0):
        t=round(p["from"]-lead,6)
        i=bisect.bisect_right(self.keys,(p["scene"],t))-1
        if i<0 or self.rows[i][0]!=p["scene"] or t-self.rows[i][1]>.4000001:
            return "noRecentOwner",None
        scene,stamp,actor,side,choices=self.rows[i]
        if stamp>t:
            raise AssertionError("future observation")
        if stamp+1e-6<p.get("start",0):
            return "beforePossession",None
        if actor!=p["track"] or side!=p["side"]:
            return "differentOwner",None
        if not choices:
            return "empty",None
        return "available",self.rows[i]


def rank(choices,other):
    return next((i for i,q in enumerate(choices,1) if q[0]==other),None)


def compare(indexed,p,lead):
    status,row=indexed.at(p,lead)
    items=row[-1]if row else []
    nearest=sorted(items,key=lambda q:(q[2],q[0]))
    furthest=sorted(items,key=lambda q:(-q[3],q[0]))
    hit=rank(items,p["other"])
    chosen=items[hit-1]if hit else None
    return dict(id=p["id"],scene=p["scene"],side=p["side"],release=p["from"],stamp=row[1]if row else None,
           actor=p["track"],target=p["other"],outcome=p["outcome"],status=status,count=len(items),rank=hit,
           nearest=rank(nearest,p["other"]),forward=rank(furthest,p["other"]),choice=chosen,
           first=items[0]if items else None,high=p.get("high"),phase=p.get("phase"),listState=p.get("listState"),
           named=p.get("alternatives",[]),options=items)


def ranks(rows):
    named=[r for r in rows if r["target"]is not None]
    ready=[r for r in named if r["status"]=="available"]
    out=dict(attempts=len(rows),targetKnown=len(named),available=len(ready),included=sum(bool(r["rank"])for r in ready),
             choices=sum(r["count"]for r in ready),coverage=ratio(len(ready),len(named)),
             states=dict(collections.Counter(r["status"]for r in named)))
    for field in ("rank","nearest","forward"):
        out[field]={}
        for n in (1,3):
            k=sum((r[field]or 99)<=n for r in ready)
            out[field][str(n)]=dict(hits=k,conditional=ratio(k,len(ready)),all=ratio(k,len(named)))
    return out


def stability(rows):
    # Compare raw geometric lanes to SkillCorner's model. It uses its own
    # 0.5-second horizon, so this is a concordance check, not a gold standard.
    labels=collections.Counter(q["listState"]for q in rows)
    agreed=[q for q in rows if q["listState"]=="agrees"]
    result=dict(lists=dict(labels),withChoices=sum(bool(q["options"])for q in agreed))
    for subset in ("space","top3","all"):
        tp=pred=ref=0
        for q in agreed:
            actual=set(q["named"])
            pick=q["options"][:3] if subset=="top3"else q["options"]
            suggested={x[0]for x in pick if subset!="space"or x[1]=="space"}
            tp+=len(suggested&actual)
            pred+=len(suggested)
            ref+=len(actual)
        result[subset]=rates(tp,pred,ref)
    return result


def score(doc,items,lead):
    choices=Decisions(doc["decisions"])
    rows=[compare(choices,q,lead)for q in items]
    named=[q for q in rows if q["target"]is not None]
    by=collections.defaultdict(collections.Counter)
    for q in named:
        if q["choice"]:
            by[q["choice"][1]][q["outcome"]]+=1
    group=dict(all=ranks(rows),successful=ranks([q for q in rows if q["outcome"]=="successful"]),
               outcomes=dict(collections.Counter(q["outcome"]for q in named)),byStatus=dict(by))
    if source(doc["key"])=="skill":
        group["supplier"]=stability(rows)
    return group,rows


def main(partial=False):
    for source_dir in sorted(TARGET.iterdir()):
        if not source_dir.is_dir():
            continue
        for name in sorted(source_dir.glob("*.json")):
            out=OUT/"choices"/source_dir.name/name.name
            if partial and out.exists():
                continue
            meta=load(BASE/name.name)
            doc=load(name)
            if doc["key"]!=meta["key"]:
                raise ValueError(name)
            items=targets(meta)
            live,rows=score(doc,items,0)
            earlier,_=score(doc,items,0.2)
            save(CACHE/"decisions"/source_dir.name/name.name,rows)
            save(out,dict(key=doc["key"],rate=doc["rate"],visible=doc["visible"],live=live,earlier=earlier))
            print(source_dir.name,doc["key"],live["all"]["available"],live["all"]["targetKnown"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--partial",action="store_true")
    main(parser.parse_args().partial)

