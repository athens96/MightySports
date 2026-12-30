"""Match the already frozen SportVU replay to credited scorer and assist pairs."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import time

from common import HERE, OUT, file_hash, guard, load, save
from nba_source import TARGET as PLOS
import assist_refs as refs
import assist_play as play
import assist_tracks as tracks
from assist_tracks import require
from assist_clock import Clock, LastBall, packet_index

TAG="assist-score"
RULES={
    "base":("clock",0,5000),
    "short":("clock",0,2000),
    "long":("clock",0,8000),
    "before2":("clock",2000,5000),
    "before1":("clock",1000,5000),
    "after1":("clock",-1000,5000),
    "after2":("clock",-2000,5000),
    "precise":("exact",0,5000)
}


def version():
    return guard(TAG,[HERE/z for z in ("ASSIST.md","assist_score.py","assist_clock.py")])


def target(key,hz):
    play.target(key,hz)
    return OUT/TAG/str(hz)/(key+".json")


def option(choice,who):
    if choice is None:
        return None
    require(who in choice[1:5],"scorer not on observed floor")
    rank=choice[1:5].index(who)+1
    return dict(rank=rank,first=int(rank==1),two=int(rank<=2),near=int(choice[5]==who),
                open=int(choice[6]==who),forward=int(choice[7]==who),flip=int(choice[8]==who))


def inspect_pass(goal,item,anchor,previous):
    helper,actor=goal["helper"],goal["actor"]
    if item is None:
        return {}
    require(item["known"]<=anchor["time"] and item["scene"]==anchor["scene"],"using future or wrong scene")
    pair=bool(helper and helper==item["from"] and actor==item["to"] and goal["side"]==item["side"])
    if pair:
        require(helper!=actor,"self assist")
    def rank(z):
        # A player may enter the field after the comparison instant.
        a=item[z] if pair else None
        return option(a,actor) if a and actor in a[1:5] else None
    return dict(sender=item["from"],receiver=item["to"],lag=anchor["time"]-item["arrival"],
                span=item["span"],pressure=item["pressure"],knownBy=anchor["time"]-item["known"],
                same=int(goal["side"]==item["side"]),target=int(actor==item["to"]),
                senderRight=int(helper and helper==item["from"]),pair=int(pair),
                decision=rank("choice"),early=rank("early"),control=bool(item["tracked"]),
                placebo=int((item["from"],item["to"])==previous) if previous else None)


def tally(rows):
    c=Counter()
    for d in rows:
        c["goals"]+=1
        if d.get("anchor")is not None:
            c["timed"]+=1
            a=d["anchor"]
            c["held"]+=int(a["stopped"])
            c["tied"]+=int(a["tied"]>1)
            c["spread"]+=int(a["spread"]>=250)
            c["edge"]+=int(a["edge"])
            c["both"]+=int(a["spread"]<250 and not a["edge"]and not a["stopped"])
        c["reason_"+d["reason"]]+=1
        if d["reason"]!="pass":
            continue
        c["linked"]+=1
        for n in ("senderRight","target","pair","same"):
            c[n]+=d[n]
        if d["placebo"]is not None:
            c["placeboBase"]+=1
            c["placeboHits"]+=d["placebo"]
            c["trueCommon"]+=d["pair"]
        for z in ("decision","early"):
            r=d[z]
            if r is None:
                continue
            c[z]+=1
            for n,v in r.items():
                c[z+"_"+n]+=v
            if z=="early":
                c["observedControl"]+=int(d["control"])
                c["controlledHit"]+=r["first"]*int(d["control"])
                if d["decision"]:
                    c["common"]+=1
                    c["lateHit"]+=d["decision"]["first"]
                    c["earlyHit"]+=r["first"]
    require(c["linked"]==c["reason_pass"] and 0<=c["early"]<=c["pair"]<=c["target"]<=c["linked"]
            <=c["timed"]<=c["goals"] and c["decision"]<=c["pair"]<=c["senderRight"]<=c["linked"],
            "assist count nesting")
    return dict(c)


def audit(history,goals,clock,packets,rule):
    name,offset,window=RULES[rule]
    prior={}
    latest=LastBall(history)
    records=[]
    for g in goals:
        if not g["success"]:
            continue
        anchor=clock.nearest(g["quarter"],g[name]+offset)
        item,reason=latest.most_recent(anchor,window)
        extra=inspect_pass(g,item,anchor,prior.get(g["side"]))
        if g["helper"]:
            prior[g["side"]]=(g["helper"],g["actor"])
        fields={k:g[k]for k in ("side","id","clock","quarter","actor","helper","size","action")}
        records.append(dict(**fields,anchor=anchor,reason=reason,
                            packet=clock.packet(packets.get(str(g["id"])),anchor,g),**extra))
    return records


def score(key,metadata,data,labels,replay):
    require(metadata["teams"]==labels["teams"] and metadata["key"]==key==labels["key"]==replay["key"],
            (key,"team or game identity"))
    require(labels["tracked"] and replay["origin"]==metadata["details"]["begin"],"replay coverage")
    clock=Clock(data)
    packets=packet_index(metadata)
    rules={}
    base=None
    for rule in RULES:
        rows=audit(replay["rows"],labels["goals"],clock,packets,rule)
        if rule=="base":
            base=rows
        yes=[r for r in rows if r["helper"]]
        no=[r for r in rows if not r["helper"]]
        require(len(yes)==labels["counts"]["assisted"] and len(rows)==labels["counts"]["fgm"],"label coverage")
        rules[rule]=dict(named=tally(yes),solo=tally(no))
    return dict(key=key,day=metadata["day"],teams=metadata["teams"],plos=(PLOS/(key+".json")).is_file(),
                hz=replay["hz"],tracking=metadata["details"],input=metadata["counts"],labels=labels["counts"],
                frames=replay["frames"],contacts=replay["contacts"],controls=replay["controls"],
                events=replay["counts"],periods=replay["periods"],base=base,rules=rules)


def stamps(key,hz,code,in_version,label_version,replay_version,meta):
    return dict(code=code,input=in_version,label=label_version,engine=replay_version,ticks=meta["payload"],
                references=file_hash(refs.target(key)),predictions=file_hash(play.target(key,hz)))


def run(only):
    code=version()
    vt,vl,vr=tracks.version(),refs.version(),play.version()
    start=time.monotonic()
    for i,key in enumerate(only or tracks.games(),1):
        meta=tracks.read(key,vt,False)
        labels=refs.read(key,vl)
        ticks=None
        for hz in play.RATES:
            path=target(key,hz)
            tag=stamps(key,hz,code,vt,vl,vr,meta)
            if path.is_file():
                prev=load(path)
                require(prev["source"]==tag and prev["plos"]==(PLOS/(key+".json")).exists(),"stale score")
                continue
            if ticks is None:
                meta,ticks=tracks.read(key,vt)
            replay=play.read(key,hz,meta["payload"],vr)
            row=score(key,meta,ticks,labels,replay)
            save(path,dict(source=tag,**row))
            if i%50==0 or i<=4:
                c=Counter(row["rules"]["base"]["named"])
                print(i,key,hz,c["pair"],c["linked"],c["goals"],round(time.monotonic()-start,2),flush=True)
    print("done",flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("games",nargs="*")
    run(cli.parse_args().games)

