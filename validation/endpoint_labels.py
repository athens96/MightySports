"""Re-annotated receptions and synchronized sample games. Evaluation-side use only."""
from __future__ import annotations

import csv
from collections import Counter
from datetime import timezone
import math
import re

import numpy as np

from common import RAW, load
from feeds import BASE, DFL, METRICA, singleton
import dfl_retime as retime
import metrica12 as older
import reference
import score_combinations as combo

REREAD=("J03WMX","J03WN1","J03WPY")
SAMPLE=(*older.KEYS,"M3")
KEYS=(*REREAD,*SAMPLE)
TITLE={"reread":"ELASTIC","sample":"Metrica Sports"}
ROWS=dict(zip(KEYS,(1329,1030,1202,1745,1935,1121),strict=True))
PASSES=dict(zip(KEYS,(794,516,721,799,964,1121),strict=True))
METHODS=("utc","aligned","reviewed")
ISSUES=("failed","failedSame","unknown","out","opponent","include")
EXCLUSION=("absent","kind","status","recipient","noTime","common")
EVENTS=RAW/"reread"/"benchmark"


def group(key):
    if key not in KEYS:
        raise ValueError("unknown match")
    return "reread" if key in REREAD else "sample"


def inputs(key):
    if key in REREAD:
        return [EVENTS/p/(key+".parquet")for p in ("gt","unsynced")]+[
            RAW/"sportec"/(key+".parquet"),singleton(DFL,"*03_02*"+key+".xml")]
    if key in older.KEYS:
        return [older.location(key,"EventsData")]
    if key=="M3":
        return [METRICA/"Sample_Game_3_events.json"]
    raise ValueError("unknown match")


def observation(meta,track,other,scene,start,stop,identity,method="pass"):
    first,second=(meta["players"][i-1]for i in (track,other))
    if (min(track,other)<1 or track==other or first["side"]!=second["side"]
            or scene not in (1,2) or not math.isfinite(start+stop) or stop<start):
        raise ValueError("invalid pass pair")
    item=dict(scene=scene,id=identity,side=first["side"],track=track,other=other,t=stop,method=method)
    item["from"]=start
    return item


def metrica(meta):
    key=meta["key"]
    cases=[]
    if key=="M3":
        full,n=combo.metrica(meta)
        for q in full:
            event=observation(meta,q["track"],q["other"],q["scene"],q["from"],q["t"],q["id"])
            if q["side"]!=event["side"] or not q["a"]or not q["b"]:
                raise ValueError("inconsistent Metrica event")
            cases.append(dict(event,a=list(q["a"]),b=list(q["b"])))
    else:
        numbers={p["number"]:i for i,p in enumerate(meta["players"],1)}
        with older.location(key,"EventsData").open(encoding="utf8",newline="")as stream:
            raw=list(csv.DictReader(stream))
        n=len(raw)
        for ix,row in enumerate(raw,1):
            if row["Type"]!="PASS":
                continue
            a,b=(numbers[older.identifier(row[k])]for k in ("From","To"))
            scene=int(row["Period"])
            when,points=[],[]
            for stem in ("Start","End"):
                frame=int(row[stem+" Frame"])
                time=float(row[stem+" Time [s]"])
                if (not 1<=frame<=meta["frames"] or scene!=1+(frame>meta["halves"][0])
                        or abs(frame/25-time)>1.e-6):
                    raise ValueError("event is outside tracking clock")
                pt=[float(row[stem+" "+dim])*scale for dim,scale in (("X",105.),("Y",68.))]
                if not np.isfinite(pt).all():
                    raise ValueError("invalid position")
                points.append(pt)
                when.append(time)
            event=observation(meta,a,b,scene,*when,ix)
            if older.TEAMS[row["Team"]]!=event["side"]:
                raise ValueError("wrong Metrica team")
            cases.append(dict(event,a=points[0],b=points[1]))
    return cases,dict(scope="passes"if key=="M3"else "all",rows=n,selected=len(cases))


def absolute(meta,scene,tick,stamp):
    c=meta["clocks"][scene-1]
    if int(tick)!=tick or not c["first"]<=tick<=c["last"]:
        raise ValueError("outside annotated half")
    if not re.fullmatch(r"\d+:\d\d\.\d\d",stamp):
        raise ValueError("unknown clock")
    minute,sec=stamp.split(":")
    elapsed=(tick-c["first"])/25
    if abs(60*int(minute)+float(sec)-elapsed)>1.e-6:
        raise ValueError("annotation clock does not match frame")
    return round(c["utc"]-meta["clocks"][0]["utc"]+elapsed,3)


def shirt(person):
    return retime.SIDES[person["side"]]+"_"+str(person["number"])


def stamp(entry):
    return (entry["period_id"],entry["player_id"],
            int(round(entry["utc_timestamp"].replace(tzinfo=timezone.utc).timestamp()*1000)))


def join(meta,lookup,clock,player,receiver,reference_row,prior):
    if reference_row is None:
        return "absent"
    if reference_row["spadl_type"]!=prior["spadl_type"]:
        return "kind"
    if not reference_row["success"]:
        return "status"
    raw,sync=lookup[clock]
    if (player!=raw["track"] or raw["scene"]!=clock[0] or
            round(raw["from"]*1000)+round(meta["clocks"][0]["utc"]*1000)!=clock[2]):
        raise ValueError("mismatched original identity")
    if raw["other"]!=receiver:
        return "recipient"
    if sync is None:
        return "noTime"
    return "common"


def external_lookup(meta):
    key=meta["key"]
    raw=reference.dfl(meta)["passes"]
    external=retime.events(RAW/"sportec"/(key+".parquet"))
    checked,twice=retime.connect(meta,raw,external)
    if not checked:
        raise ValueError("UTC needed to compare time sources")
    mapping={a["id"]:b for a,b in twice}
    prior=[r for r in external if r["spadl_type"]in retime.KINDS]
    indexed={stamp(r):r for r in prior}
    if len(indexed)!=len(prior):
        raise ValueError("duplicate source event")
    matches={}
    for original,event in zip(sorted(raw,key=lambda r:(r["scene"],r["from"])),(x for x in prior if x["success"]),strict=True):
        matches[stamp(event)]=(original,mapping.get(original["id"]))
    return indexed,matches


def category(success,sender,receiver):
    team=sender.split("_")[0]
    same=bool(receiver and receiver.startswith(team+"_"))
    if not success:
        return "failedSame" if same else "failed"
    if not receiver:
        return "unknown"
    if receiver.startswith("out_"):
        return "out"
    return "include" if same else "opponent"


def annotated(meta):
    key=meta["key"]
    gt,raw=(retime.events(path)for path in inputs(key)[:2])
    teams={shirt(p):i for i,p in enumerate(meta["players"],1)}
    if len(teams)!=len(meta["players"]):
        raise ValueError("ambiguous participant")
    old_rows,by_key=external_lookup(meta)
    errors=Counter(dict.fromkeys(ISSUES,0))
    same=Counter(dict.fromkeys(EXCLUSION,0))
    seen=set()
    items=[]
    for i,(v,r)in enumerate(zip(gt,raw,strict=True)):
        if not all(r[k]==v[k]for k in ("period_id","player_id","spadl_type")):
            raise ValueError("annotated events not paired")
        scene=v["period_id"]
        begin=absolute(meta,scene,v["frame_id"],v["synced_ts"])
        stop=None
        if v["receive_frame_id"]is not None:
            stop=absolute(meta,scene,v["receive_frame_id"],v["receive_ts"])
        if v["spadl_type"]not in retime.KINDS:
            continue
        index=stamp(r)
        if index in seen:
            raise ValueError("ambiguous edited event")
        seen.add(index)
        sender,receiver=v["player_id"],v["receiver_id"]
        tag=category(r["success"],sender,receiver)
        errors[tag]+=1
        if tag!="include":
            continue
        if stop is None:
            raise ValueError("receiver lacks timing")
        a,b=teams[sender],teams[receiver]
        item=observation(meta,a,b,scene,begin,stop,i,v["spadl_type"])
        reason=join(meta,by_key,index,a,b,old_rows.get(index),r)
        same[reason]+=1
        item["join"]=reason
        if reason=="common":
            first,aligned=by_key[index]
            item.update(utc=first["from"],aligned=aligned["from"],reviewed=begin)
        items.append(item)
    if sum(errors.values())!=len(seen) or sum(same.values())!=errors["include"]:
        raise ValueError("mismatched denominator")
    return items,dict(scope="all",rows=len(gt),selected=len(seen),eligibility=dict(errors),bridge=dict(same))


def fetch(meta):
    k=meta["key"]
    items,quality=annotated(meta)if k in REREAD else metrica(meta)
    if len(items)!=PASSES[k]or len({item["id"]for item in items})!=len(items)or quality["rows"]!=ROWS[k]:
        raise ValueError("unexpected source counts")
    ordered=sorted(items,key=lambda row:(row["scene"],row["from"],row["id"]))
    quality.update(simultaneous=sum(x["from"]==x["t"]for x in items),passes=len(items))
    return ordered,quality


if __name__=="__main__":
    for k in KEYS:
        _,v=fetch(load(BASE/(k+".json")))
        print(k,v)

