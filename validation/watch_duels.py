"""Predetermined spectator moments against SkillCorner dynamic event intervals.

The scoring side reads supplier event tags after watch_replay has completed.
Labels are other estimates from related inputs. A matching option is not a
proof that it was best, or that the ball would reach a particular player.
"""
import argparse
from collections import Counter, defaultdict
import csv
import json
import math
from pathlib import Path

from common import file_hash, load
from feeds import BASE, SKILL
import reference
import score_options

CONTROL = "player_possession"
OPTION = "passing_option"
ENGAGE = "on_ball_engagement"


def relations(meta):
    path = SKILL / (meta["key"] + "_dynamic_events.csv")
    truth = reference.skill(meta)
    players = reference.index(meta["players"])
    for old, main in truth["summary"]["aliases"].items():
        players[old] = players[main]
    possessions = {h["id"]: h for h in truth["possession"]}
    if len(possessions) != len(truth["possession"]):
        raise ValueError("duplicate possession")
    with path.open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            kind=row["event_type"]
            if kind not in (CONTROL, OPTION, ENGAGE):
                continue
            scene=int(row["period"])
            start,end=int(row["frame_start"]),int(row["frame_end"])
            principal=players[row["player_id"]]
            side=meta["sides"][row["team_id"]]
            if meta["players"][principal-1]["side"] != side:
                raise ValueError("different teams")
            key=row["event_id"] if kind==CONTROL else row["associated_player_possession_event_id"]
            holder=possessions[key]
            other=None if kind==CONTROL else principal
            owner=principal if kind==CONTROL else players[row["player_in_possession_id"]]
            if (holder["scene"],holder["track"])!=(scene,owner) or (side==holder["side"])!=(kind!=ENGAGE):
                raise ValueError((meta["key"],key,kind,"inconsistent owner"))
            yield scene,start,end,kind,owner,other,key,holder["side"],row["event_subtype"]


def timeline(rows):
    grid=defaultdict(list)
    for scene,a,b,kind,owner,other,key,side,tag in rows:
        if b<a or a<0 or scene not in (1,2):
            raise ValueError("invalid interval")
        # Touch intervals can consist of just one frame. Both endpoints count.
        for tick in range(a,b+1):
            grid[(scene,tick,side,owner)].append((kind,key,other,tag))
    return grid


def score(items,grid):
    result=defaultdict(Counter)
    matches=defaultdict(set)
    for q in items:
        p=q.get("play")
        if not p:
            continue
        start,shown=q["observed"],q["t"]
        if not (math.isfinite(start) and math.isfinite(shown) and 0<=start<=shown+.00001):
            raise ValueError("future evidence")
        tick=round(start*10)
        if abs(tick-start*10)>.002:
            raise ValueError("not on source clock")
        def observed(d):
            return grid.get((q["scene"],tick+d,p["attack"],p["owner"]),())
        events=observed(0)
        owners={x[1] for x in events if x[0]==CONTROL}
        available=[x for x in events if x[1] in owners]
        around=[x for d in range(-3,4) for x in observed(d)]
        # A tolerance check is still conditional on exact, current control.
        # It must not borrow an event from a second possession by the same player.
        loose=[x for x in around if x[1] in owners]
        if p.get("option") is not None:
            c=result["option"]
            c["shown"]+=1
            c["carrier"]+=bool(owners)
            choices=[x for x in available if x[0]==OPTION]
            selected=[x for x in choices if x[2]==p["option"]]
            c["available"]+=bool(choices)
            c["exact"]+=bool(selected)
            c["nearest"]+=any(x[2]==p.get("nearest") for x in choices)
            c["option_300ms"]+=any(x[0]==OPTION and x[2]==p["option"] for x in loose)
            matches["option"].update((x[1],x[2]) for x in selected)
        kind=p.get("phase")
        if kind in ("high","counterpress"):
            c=result[kind]
            c["shown"]+=1
            c["carrier"]+=bool(owners)
            involved=[x for x in available if x[0]==ENGAGE]
            defenders=set(p["near"])
            nearby=[x for x in involved if x[2] in defenders]
            c["engagement"]+=bool(involved)
            c["nearby"]+=bool(nearby)
            c["pressure"]+=any(x[3] in ("pressing","pressure","counter_press","recovery_press") for x in nearby)
            c["pressing"]+=any(x[3]=="pressing" for x in nearby)
            c["counter_press"]+=any(x[3]=="counter_press" for x in nearby)
            c["engagement_300ms"]+=any(x[0]==ENGAGE and x[2] in defenders for x in loose)
            matches[kind].update(x[1] for x in nearby)
    for k,v in matches.items():
        result[k]["unique"]=len(v)
    return result


def destinations(items, attempts):
    """Which teammate actually got targeted after a displayed suggestion?

    One decision per release. Require both the observation and display to
    precede the kick, and belong to that same player's control interval.
    Whether a different pass succeeded says nothing about an untried one.
    """
    choices=defaultdict(list)
    for q in items:
        p=q.get("play",{})
        if p.get("option") is None or q["side"]!=p["attack"]:
            continue
        choices[q["scene"],q["side"],p["owner"]].append(q)
    result=Counter()
    for row in attempts:
        result["all"]+=1
        if row["other"] is None:
            continue
        result["known"]+=1
        kick=row["from"]
        same=choices[row["scene"],row["side"],row["track"]]
        start=max(row["start"], kick-5.5)
        for prefix,gap in [("",.1),("early_",.4)]:
            q=max((v for v in same if start<=v["observed"]<=v["t"]<=kick-gap+.00001),
                  key=lambda v:v["t"],default=None)
            if q is None:
                continue
            result[prefix+"offered"]+=1
            play=q["play"]
            same_pass=row["other"]==play["option"]
            result[prefix+"nearest"]+=row["other"]==play.get("nearest")
            result[prefix+"taken"]+=same_pass
            if row["outcome"]=="successful":
                result[prefix+("completed" if same_pass else "other_success")]+=1
            elif same_pass:
                result[prefix+"attempted_"+(row["outcome"] or "unlabelled")]+=1
    return result


def paired(baseline, current, grid):
    """Control for timing changes when a new line displaces another."""
    def collect(items):
        results={}
        for item in items:
            p=item.get("play",{})
            if p.get("option") is None:
                continue
            key=(item["scene"],item["observed"],p["attack"],p["owner"])
            entry=(p["option"],score([item],grid)["option"]["exact"])
            if key in results and results[key] != entry:
                raise ValueError("conflicting recommendations")
            results[key]=entry
        return results
    a,b=collect(baseline),collect(current)
    checks=Counter(old_frames=len(a),new_frames=len(b))
    for k in a.keys() & b.keys():
        before,now=a[k],b[k]
        checks["same_frame"]+=1
        checks["different_choice"]+=before[0]!=now[0]
        checks["baseline"]+=before[1]
        checks["new"]+=now[1]
        checks["found"]+=now[1]>before[1]
        checks["lost"]+=now[1]<before[1]
    return checks


def review(folder, baseline=None):
    meta=load(folder/"summary.json")
    if meta["rate"]!=10:
        raise ValueError("only 10 Hz SkillCorner clocks are comparable here")
    selected=sorted({g["key"] for g in meta["games"] if load(BASE/(g["key"]+".json"))["source"]=="skill"})
    if not selected:
        raise ValueError("no matches")
    totals=defaultdict(lambda:defaultdict(Counter))
    games=[]
    old_meta=load(baseline/"summary.json") if baseline else None
    for key in selected:
        records=[g for g in meta["games"] if g["key"]==key]
        game=load(BASE/(key+".json"))
        grid=timeline(relations(game))
        attempts=score_options.targets(game)
        for rec in records:
            arm="observed" if rec["visible"] else "all"
            path=folder/f"{key}-10-{arm}.json"
            app=load(path)
            if app["stamp"]!=rec["stamp"] or app["stamp"]["engine"]!=meta["engine"] or app["summary"]["invalid"]:
                raise ValueError("prediction changed")
            old=load(baseline/path.name) if baseline else None
            if old:
                stamp={**app["stamp"],"engine":old_meta["engine"]}
                if old["stamp"]!=stamp or old["summary"]["invalid"]:
                    raise ValueError("different inputs")
            values={}
            for mode,source in [("detail","desk"),("banner","rows")]:
                values[mode]=score(app[source],grid)
                values[mode]["destinations"]=destinations(app[source],attempts)
                if old:
                    values[mode]["paired"]=paired(old[source],app[source],grid)
                for kind,c in values[mode].items():
                    totals[arm+"-"+mode][kind].update(c)
            games.append(dict(key=key,arm=arm,values=values,team=app["focus"],
                reference=file_hash(SKILL/(key+"_dynamic_events.csv")),input=file_hash(path)))
    return dict(games=games,engine=meta["engine"],baseline=old_meta and old_meta["engine"],totals=totals)


if __name__=="__main__":
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("input",type=Path)
    ap.add_argument("output",type=Path)
    ap.add_argument("--against",type=Path)
    args=ap.parse_args()
    report=review(args.input,args.against)
    with args.output.open("x",encoding="utf8") as f:
        json.dump(report,f,allow_nan=False)
    for arm,row in sorted(report["totals"].items()):
        print(arm,[(k,c["shown"],c["carrier"],c["exact"]+c["nearby"],c["unique"]) for k,c in row.items() if k not in ("paired","destinations")])
        if "paired" in row:
            print("paired",dict(row["paired"]))
        print("destinations",dict(row["destinations"]))
