"""Paired observations for each appearance. Match the supplied appearance schedule first."""
from __future__ import annotations

from collections import Counter, defaultdict
import csv

import numpy as np
from common import HERE, CACHE, OUT, RAW, load, save, guard, file_hash
import feeds
import player_half as engine
from player_half import require
from player_scope import tracking
from reference import skill

TAG="player-table"
FILE=OUT/TAG/"table.json"
GROUPS={"Midfield":"mid","Central Defender":"cb","Full Back":"fb",
        "Wide Attacker":"wing","Center Forward":"cf","Goalkeeper":"gk","Other":"sub"}
TABLES={"physics":("physical","total_metersperminute_full_all"),
        "passes":("passing","pass_count_completed_p30tip"),"runs":("obr","offballrun_count_p30tip")}
MEASURES=("visible","points","tracked","under","connections")
ACTIONS=("held","marked","passes","received","short","shots","recoveries","losses")


def season_path(name):
    return RAW/"skextra/data/aggregates"/f"aus1league_{name}aggregates_20242025.csv"


def catalogue():
    result=defaultdict(dict)
    inventory={}
    for topic,(name,field) in TABLES.items():
        with season_path(name).open(encoding="utf-8-sig",newline="")as f:
            source=list(csv.DictReader(f))
        empty=failed=0
        for r in source:
            identifier=(int(r["player_id"]),int(r["team_id"]),GROUPS[r["position_group"]])
            require(topic not in result[identifier],"season duplicate")
            require(r["season_name"]=="2024/2025" and r["competition_id"]=="61","unexpected competition")
            if topic=="physics":
                count=int(r["count_match"])
                excluded=int(r["count_match_failed"])
                qualified=max(0,count-excluded)
            else:
                count=int(r["performance_count"])
                excluded=int(r["performance_failed_count"])
                qualified=int(r["performance_included_count"])
                require(qualified+excluded==count,"excluded performances")
            rate=float(r[field]) if r[field] else None
            require(rate is None or np.isfinite(rate) and rate>=0,"season value")
            result[identifier][topic]=dict(listed=count,excluded=excluded,included=qualified,value=rate)
            empty+=int(rate is None)
            failed+=excluded
        inventory[topic]=dict(rows=len(source),unique=len({r["player_id"] for r in source}),
                        keys=len({(r["player_id"],r["team_id"]) for r in source}),empty=empty,failed=failed)
    return result,inventory


def units(x,base,scale=1):
    return None if x is None or base<=0 else round(float(x)*scale/base,7)


def leader(zone):
    if not sum(zone) or zone.count(max(zone))>1:
        return None
    return zone.index(max(zone))


def summary(records,flip,short=False):
    totals=Counter(dict.fromkeys((*MEASURES,*(ACTIONS if not short else ())),0))
    area=[0,0,0]
    length=0
    for row,mirror in zip(records,flip,strict=True):
        if row is None:
            continue
        totals.update({k:row[k] for k in totals})
        zone=row["zones"][::-1] if mirror else row["zones"]
        for k,z in enumerate(zone):
            area[k]+=z
        if short:
            if row["tracked"]>=1:
                length+=row["metres"]
        elif row["distance"] is not None:
            length+=row["distance"]
    require(sum(area)==totals["visible"]<=totals["points"],"zone count")
    first,second,_=sorted(area,reverse=True)
    distance=round(length,4) if totals["tracked"]>=1 else None
    return dict(**{k:round(v,4) for k,v in totals.items()},area=area,lead=leader(area),
        flank=units(area[0]+area[2],sum(area)),gap=units(first-second,sum(area)),
        distance=distance,pace=units(distance,totals["tracked"],60) if not short and totals["tracked"]>=300 else None)


def collect_half(periods):
    return [{q["id"]:q for q in half["players"]}for half in periods]


def observed(clip,i,slot):
    if i not in clip:
        return None
    return clip[i]["windows"][slot]


def compare(key,rate,rev,files,shared):
    raw,meta,ticks,p,member,xy,measured=shared
    keep=np.r_[True,np.diff((ticks*rate)//10)>0]
    views={}
    for visible in (False,True):
        name="seen" if visible else "whole"
        parts=engine.read(rev,files,key,rate,visible)
        data=collect_half(parts)
        views[name]=(parts,data)
    out={}
    show=views["seen"][1]
    full=views["whole"][1]
    for ident,player in enumerate(raw["players"],1):
        active=keep & member[:,ident]
        if not np.any(active):
            require(not player["playing_time"]["total"],"untracked appearance")
            continue
        sign=1 if meta["players"][ident-1]["side"]=="H" else -1
        flip=[v*sign<0 for v in meta["directions"]]
        who=summary([d.get(ident)for d in full],flip)
        seen=summary([d.get(ident)for d in show],flip)
        tracked=int(np.count_nonzero(np.isfinite(xy[active,ident,0])))
        flagged=int(measured[active,ident].sum())
        require(who["points"]==tracked and seen["points"]==flagged and flagged<=tracked,"input membership")
        item=dict(hz=rate,roster=int(active.sum()),whole=who,seen=seen)
        cuts=[]
        for k,piece in enumerate(views["whole"][0]):
            h=k+1
            start=round(piece["start"]*10)
            begin=active & (p==h)
            spans=(ticks[begin]-start)//3000
            counts=np.bincount(spans,minlength=piece["cuts"])
            require(len(counts)==piece["cuts"] and piece["start"]==views["seen"][0][k]["start"],"slot alignment")
            for j in np.flatnonzero(counts):
                a=summary([observed(full[k],ident,j)],[flip[k]],True)
                b=summary([observed(show[k],ident,j)],[flip[k]],True)
                require(0<=b["visible"]<=a["visible"]<=counts[j],"available sample count")
                cuts.append(dict(half=h,slot=int(j),roster=int(counts[j]),whole=a,seen=b))
        for label in views:
            for field in ("visible","points"):
                require(sum(q[label][field]for q in cuts)==item[label][field],"period accounting")
        out[ident]=dict(**item,windows=cuts)
    return out


def events(key,meta):
    data=skill(meta)
    tags=feeds.index(meta["players"])
    tally=defaultdict(Counter)
    for r in data["passes"]:
        tally[r["track"]]["passes"]+=1
        tally[r["other"]]["received"]+=1
    skips=0
    with (feeds.SKILL/f"{key}_dynamic_events.csv").open(encoding="utf-8-sig",newline="") as f:
        for r in csv.DictReader(f):
            if r["event_type"]!="off_ball_run":
                continue
            code=data["summary"]["aliases"].get(r["player_id"],r["player_id"])
            if code not in tags:
                skips+=1
                continue
            tag=tags[code]
            require(meta["players"][tag-1]["side"]==meta["sides"][r["team_id"]],"run team")
            tally[tag]["runs"]+=1
    require(not skips,"unidentified runner")
    return tally,data["summary"]


def assemble():
    manifest=load(engine.INDEX)
    rev=engine.version()
    require(manifest["source"]==rev and len(manifest["files"])==80,"player feature index")
    season,inventory=catalogue()
    tokens={}
    people={}
    games=[]
    for k in engine.FIXTURES:
        data=tracking(k)
        raw,meta=data[:2]
        v={hz:compare(k,hz,rev,manifest["files"],data)for hz in (5,10)}
        require(set(v[5])==set(v[10]),"appearance membership")
        ref,summary_ref=events(k,meta)
        rows=[]
        require(set(ref)<=set(v[10]),"unexpected event participant")
        for i in v[10]:
            p=raw["players"][i-1]
            minutes=p["playing_time"]["total"]
            role="gk" if p["player_role"]["acronym"]=="GK" else GROUPS[p["player_role"]["position_group"]]
            who=(p["id"],p["team_id"],role)
            unit=tokens.setdefault(who,len(tokens)+1)
            code=people.setdefault(p["id"],len(people)+1)
            facts={key:ref[i][key] for key in ("passes","received","runs")}
            item=dict(match=k,date=raw["date_time"][:10],team=meta["players"][i-1]["side"],
                      role=role,track=i,number=p["number"],identity=unit,person=code,
                      minutes=minutes["minutes_played"],tip=minutes["minutes_tip"],otip=minutes["minutes_otip"],
                      reference=facts,season=season.get(who,{}),series={str(h):v[h][i] for h in v})
            rows.append(item)
        require(len(rows)==len({r["person"] for r in rows}),"duplicate appearance")
        require(sum(r["reference"]["passes"]for r in rows)==sum(r["reference"]["received"]for r in rows),"pass total")
        games.append(dict(key=k,date=raw["date_time"][:10],title=meta["title"],rows=rows,
                          aliases=len(summary_ref["aliases"]),frames=meta["frames"]))
        print(k,len(rows),len(tokens),flush=True)
    return dict(inventory=inventory,identities=len(tokens),people=len(people),games=games)


def version():
    return dict(code=guard(TAG,[HERE/x for x in ("player_scope.py","player_table.py","reference.py",
                                       "PLAYER_REVIEW.md")]),source=engine.version(),
           runs=file_hash(engine.INDEX),season={k:file_hash(season_path(t))for k,(t,_)in TABLES.items()},
           labels={key:file_hash(feeds.SKILL/(key+"_dynamic_events.csv")) for key in engine.FIXTURES})


def read():
    data=load(FILE)
    require(data["source"]==version(),"player table signature")
    return data["rows"]


if __name__=="__main__":
    stamp=version()
    save(FILE,dict(source=stamp,rows=assemble()))

