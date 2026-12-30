"""Event readers used only by the scorer. None are imported by the prediction jobs."""
from __future__ import annotations
import collections
import csv
import math

from common import file_hash,load
from feeds import DFL,METRICA,SKILL,index,iso,singleton,tree


def metrica(meta):
    path=METRICA/"Sample_Game_3_events.json"
    tags=index(meta["players"])
    passes,recoveries=[],[]
    for e in load(path)["data"]:
        typ=e["type"]["name"]
        if typ not in ("PASS","RECOVERY"):
            continue
        label=dict(id=e["index"],scene=e["period"],side=meta["sides"][e["team"]["id"]],track=tags[e["from"]["id"]])
        for end in ("start","end"):
            if abs(e[end]["frame"]/25-e[end]["time"])>0.001:
                raise ValueError("clock disagreement")
        if typ=="PASS":
            q=dict(label,other=tags[e["to"]["id"]],t=e["end"]["time"],**{"from":e["start"]["time"]})
            if all(e[k][d] is not None for k in ("start","end")for d in ("x","y")):
                q["metres"]=math.hypot((e["end"]["x"]-e["start"]["x"])*105,(e["end"]["y"]-e["start"]["y"])*68)
            passes.append(q)
        else:
            recoveries.append(dict(label,t=e["start"]["time"]))
    return dict(passes=passes,recoveries=recoveries,summary={"hash":file_hash(path)})


def dfl(meta):
    path=singleton(DFL,"*03_02*"+meta["key"]+".xml")
    tags=index(meta["players"])
    x=tree(path)
    zero=meta["clocks"][0]["utc"]
    second=meta["clocks"][1]["utc"]
    endFirst=zero+(meta["clocks"][0]["last"]-meta["clocks"][0]["first"])/25
    midway=(second+endFirst)/2
    passes=[]
    excluded=collections.Counter()
    for item in x.iter("Play"):
        outcome=item.get("Evaluation")
        if outcome!="successfullyCompleted":
            excluded[outcome]+=1
            continue
        if len(item)!=1 or item[0].tag not in ("Pass","Cross"):
            raise ValueError("unexpected event")
        root=next(item.iterancestors("Event"))
        moment=iso(root.get("EventTime"))
        side=meta["sides"][item.get("Team")]
        q=dict(id=root.get("EventId"),scene=1 if moment<midway else 2,side=side,
               track=tags[item.get("Player")],other=tags[item.get("Recipient")],kind=item[0].tag,
               height=item.get("Height"),distance=item.get("Distance"),openPlay=item.get("FromOpenPlay")=="true")
        q["from"]=round(moment-zero,4)
        passes.append(q)
    alignment=[]
    for item in x.iter("KickOff"):
        section=item.get("GameSection")
        if section not in ("firstHalf","secondHalf"):
            continue
        period=int(section=="secondHalf")
        left=meta["sides"][item.get("TeamLeft")]
        if meta["directions"][period]!=(1 if left=="H" else -1):
            raise ValueError("kickoff direction inconsistent")
        kickoff=iso(next(item.iterancestors("Event")).get("EventTime"))
        alignment.append(round(kickoff-meta["clocks"][period]["utc"],3))
    if len(alignment)!=2:
        raise ValueError("incomplete halves")
    return dict(passes=passes,summary=dict(excluded=dict(excluded),kickoffOffsets=alignment,hash=file_hash(path)))


def yes(value):
    if value not in ("True","False",""):
        raise ValueError(value)
    return None if not value else value=="True"


def skill(meta):
    path=SKILL/(meta["key"]+"_dynamic_events.csv")
    tags=index(meta["players"])
    # A provider ID changes between the roster/positions and events in one game.
    # Reconcile only in scoring, after checking two independent rosters. No model output is read.
    aliases={}
    if meta["key"]=="1953632":
        def verify(game,key):
            p,=[q for q in load(SKILL/(game+"_match.json"))["players"] if q["team_id"]==2380 and q["number"]==50]
            if str(p["id"])!=key or p["short_name"]!="M. Ghossaini":
                raise ValueError("roster version mismatch")
            return p
        p=verify(meta["key"],"972981")
        verify("2006229","973077")
        tags["973077"]=tags["972981"]
        aliases["973077"]="972981"
    passes,wings,hold=[],[],[]
    counts=collections.Counter()
    skipped=collections.Counter()
    with path.open(encoding="utf-8-sig",newline="")as f:
        for q in csv.DictReader(f):
            kind=q["event_type"]
            counts[kind]+=1
            wing=kind=="off_ball_run"and q["event_subtype"]in ("overlap","underlap")
            if not wing and kind!="player_possession":
                continue
            if not q["player_id"] or q["player_id"] not in tags:
                raise ValueError("unknown player")
            row=dict(id=q["event_id"],scene=int(q["period"]),side=meta["sides"][q["team_id"]],track=tags[q["player_id"]])
            start,end=(int(q["frame_"+k])/10 for k in ("start","end"))
            changed=any(q[a] in aliases for a in ("player_id","player_targeted_id","player_in_possession_id"))
            if changed:
                span=p["playing_time"]["total"]
                if q["team_id"]!="2380" or not span["start_frame"]<=int(q["frame_end"])<=span["end_frame"]:
                    raise ValueError("crosswalk outside appearance")
                row["alias"]=True
            if wing:
                wings.append(dict(row,kind=q["event_subtype"],start=start,end=end,other=tags.get(q["player_in_possession_id"])))
                continue
            hold.append(dict(row,start=start,end=end,phase=q["phase_index"],begin=q["start_type"],finish=q["end_type"]))
            if q["end_type"]!="pass":
                continue
            if q["pass_outcome"]!="successful" or not q["player_targeted_id"]:
                skipped[q["pass_outcome"]or "missing"]+=1
                continue
            known=[yes(q[key+"_line_break"])for key in ("first","second_last","last")]
            valid=[z for z in known if z is not None]
            h=yes(q["high_pass"])
            recipient=tags[q["player_targeted_id"]]
            row.update(other=recipient,**{"from":end},height="unknown" if h is None else ("high" if h else "flat"),
                       distance=q["pass_range"]or "unknown",metres=float(q["pass_distance"])if q["pass_distance"] else None,
                       bypass=int(q["n_opponents_bypassed"])if q["n_opponents_bypassed"]else None,
                       line=any(valid) if valid else None,lineType=q["furthest_line_break_type"] or None,
                       direction=q["pass_direction"],matched=yes(q["is_pass_reception_matched"]),
                       hand=yes(q["hand_pass"]),phase=q["team_in_possession_phase_type"])
            passes.append(row)
    return dict(passes=passes,wings=wings,possession=hold,
                summary=dict(counts=dict(counts),excluded=dict(skipped),hash=file_hash(path),
                             aliases=aliases,aliasPasses=sum(q.get("alias",False) for q in passes)))


def read(meta):
    data={"metrica":metrica,"dfl":dfl,"skill":skill}[meta["source"]](meta)
    for e in data["passes"]:
        if any(meta["players"][e[k]-1]["side"]!=e["side"]for k in ("track","other")):
            raise ValueError(("inconsistent teams",e["id"]))
    return data

