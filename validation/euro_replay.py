"""Run the current board on SkillCorner's public 2019/20 broadcast-only positions.

This feed lacks the extrapolated players and event references of the newer
A-League feed. Preserve the original distinction between a known player, a
detection with a team only, a goalkeeper, a referee and a ball.
"""
from __future__ import annotations

import json
import subprocess
import tempfile
import time
from collections import Counter

from common import CACHE,HERE,OUT,RAW,SOCCER,guard,file_hash,load,save
from cover_points import RATES,SIDES,on_field,pack
from playback import contact_radius,identified,record,versions


HOME=RAW/"euro19"/"data"
TAG="euro-replay"
FOLDER=CACHE/TAG
GROUPS={"home team":"H","away team":"A","home goalkeeper":"H","away goalkeeper":"A"}
MODES=("id","team")


def games():
    matches=load(HOME/"matches.json")
    out={str(m["id"]):m for m in matches}
    if len(matches)!=len(out) or len(out)!=9:
        raise ValueError("2019/20 inventory")
    return out


def roster(key,detail):
    if str(detail["id"])!=key:
        raise ValueError("mismatched game")
    sides={detail[n+"_team"]["id"]:s for n,s in zip(("home","away"),SIDES,strict=True)}
    result={p["trackable_object"]:(i,sides[p["team_id"]],p["player_role"]["acronym"]=="GK")
            for i,p in enumerate(detail["players"],1)}
    if None in result or len(result)!=len(detail["players"]):
        raise ValueError("ambiguous roster")
    return result


def match_time(value):
    minute,second=value.split(":")
    return int(minute)*600+round(float(second)*10)


def clock(data,half):
    start=data[0]["frame"]
    for index,row in enumerate(data):
        if row["period"]!=half or row["frame"]-start!=index:
            raise ValueError("non-contiguous period")
        tick=match_time(row["time"])
        if tick-index!=(half-1)*27000:
            raise ValueError("frame and half clock disagree")
    return start


def parse_half(data,half,detail,people):
    """Return board inputs, separate source labels and per-half quality totals."""
    start=clock(data,half)
    length,width=detail["pitch_length"],detail["pitch_width"]
    ball_id=detail["ball"]["trackable_object"]
    officials={p["trackable_object"] for p in detail["referees"]}
    if ball_id in people or ball_id in officials or (people.keys() & officials):
        raise ValueError("object ambiguity")
    stats=Counter(firstFrame=start,frames=len(data))
    timeline={s:{} for s in SIDES}
    ball={}
    clean=[]
    refs={}
    for i,row in enumerate(data):
        base=[]
        extra=[]
        balls=[]
        used=set()
        for s in SIDES:
            timeline[s][i]={}
        if not row["data"]:
            stats["empty"]+=1
        for j,v in enumerate(row["data"]):
            raw=v.get("trackable_object")
            group=v.get("group_name")
            x=round(52.5+105*v["x"]/length,3)
            y=round(34-68*v["y"]/width,3)
            if raw==ball_id:
                balls.append([x,y])
                continue
            if raw is not None and raw in people:
                uid,team,keeper=people[raw]
                if uid in used:
                    raise ValueError("repeated field player")
                used.add(uid)
                target=base
            elif raw is None and group in GROUPS:
                if j>=100:
                    raise ValueError("frame-local identity bounds")
                uid=10_000_000+100*i+j
                team,keeper=GROUPS[group],group.endswith("goalkeeper")
                target=extra
            elif (raw is not None and raw in officials) or group=="referee":
                stats["official"]+=1
                continue
            elif group=="balls":
                stats["otherBall"]+=1
                continue
            else:
                raise ValueError("unexpected object type")
            if not on_field(x,y):
                stats["outside"]+=1
                continue
            if target is base and not keeper:
                timeline[team][i][uid]=(x,y)
            sx,sy=round(x*10),round(y*10)
            target.append([uid,team,"keeper" if keeper else "player",sx-4,sy-13,sx+4,sy,x,y])
        stats["known"]+=len(base)
        stats["anonymous"]+=len(extra)
        stats["unlinkedFrames"]+=int(bool(extra))
        stats["noPlayers"]+=int(not (base or extra))
        stats["multiBall"]+=int(len(balls)>1)
        point=balls[0] if len(balls)==1 and on_field(*balls[0]) else None
        stats["ball"]+=int(point is not None)
        ball[i]=point
        clean.append((base,extra,point))
        if i%10==0:
            label=row["possession"] or {}
            group=label.get("group")
            obj=label.get("trackable_object")
            if (group is not None and group not in GROUPS) or (obj is not None and obj not in people):
                raise ValueError("unexpected control label")
            refs[i//10]=(people[obj][0] if obj is not None else None,GROUPS.get(group))
    return clean,timeline,ball,refs,dict(stats)


def frames(clean,half,rate,mode):
    if mode not in MODES or rate not in RATES:
        raise ValueError("unknown board mode")
    for i in range(0,len(clean),10//rate):
        known,other,ball=clean[i]
        p=known if mode=="id" else known+other
        yield dict(t=i/10,period="전반" if half==1 else "후반",scene=half,map=True,calibrated=True,
              state="play",p=p,owner=identified(p,ball,contact_radius(rate),margin=.25),
              b=[round(ball[0]*10,1),round(ball[1]*10,1),1,"coordinates",*ball] if ball else [])


def replay(title,clean,half,rate,mode):
    # None of these four default checks depend on home orientation.
    entries=list(frames(clean,half,rate,mode))
    board=record(dict(title=title,directions=[1,-1]),rate,entries,[])
    with tempfile.TemporaryFile(dir=CACHE)as tmp:
        tmp.write(json.dumps(board,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
        tmp.seek(0)
        result=json.loads(subprocess.check_output(["node",str(HERE/"plan_check.mjs"),str(SOCCER/"web")],
                                                 stdin=tmp,timeout=300))
    if len(result)!=(len(clean)+9)//10:
        raise ValueError("wrong exposure")
    return result


def owner_side(people,decision):
    return next((p[1] for p in people if p[0]==decision),None)


def combine(half,clean,refs,snapshots):
    merged=[]
    for i,pair in enumerate(zip(*[snapshots[m] for m in MODES],strict=True)):
        known,other,ball=clean[10*i]
        r=dict(half=half,t=i,position=ball is not None,extra=len(other),ref=refs[i][0],side=refs[i][1])
        for mode,(scene,t,h,a) in zip(MODES,pair,strict=True):
            if h["owner"]!=a["owner"] or scene!=half or t!=i:
                raise ValueError("unaligned readings")
            side=owner_side(known+other,h["owner"])
            if (side is None)!=(h["owner"] is None):
                raise ValueError("unknown decision")
            row=h if side=="A" else a if side=="H" else None
            r[mode]=dict(owner=h["owner"],side=side,compact=row["compact"] if row else "wait",
                         n=row["n"] if row else None)
        merged.append(r)
    return merged


def signature(key,code,engine):
    game=HOME/"matches"/key
    return dict(code=code,engine=engine,index=file_hash(HOME/"matches.json"),details=file_hash(game/"match_data.json"),
                points=file_hash(game/"structured_data.json"))


def collect(key,match,identity,detail,data):
    teams=[detail[v+"_team"]["short_name"] for v in ("home","away")]
    if teams!=[match[v+"_team"]["short_name"]for v in ("home","away")] or match["date_time"]!=detail["date_time"]:
        raise ValueError("mismatched fixture")
    people=roster(key,detail)
    title=" – ".join(teams)
    output=dict(game=key,title=title,date=detail["date_time"][:10],
                area=detail["competition_edition"]["competition"]["area"],signature=identity,halves=[],
                frames=len(data),between=sum(bool(r["data"])for r in data if r["period"]not in(1,2)))
    payload={r:dict(decisions=[],visible=[],later=[])for r in RATES}
    for half in (1,2):
        rows=[r for r in data if r["period"]==half]
        clean,timeline,ball,refs,quality=parse_half(rows,half,detail,people)
        output["halves"].append(quality)
        for rate in RATES:
            predictions={m:replay(title,clean,half,rate,m)for m in MODES}
            chunk=payload[rate]
            visible,later=pack(timeline,ball,predictions["id"],rate)
            chunk["visible"].extend(visible)
            chunk["later"].extend(later)
            chunk["decisions"].extend(combine(half,clean,refs,predictions))
    return output,payload


def main():
    engine=versions()
    code=guard(TAG,[HERE/file for file in ("euro_replay.py","cover_points.py","COVER_CHECK.md","EURO_VISIBILITY.md",
                                           "playback.py","plan_check.mjs")])
    start=time.monotonic()
    for key,match in games().items():
        dest=OUT/TAG/(key+".json")
        identity=signature(key,code,engine)
        if dest.is_file():
            row=load(dest)
            if (row["signature"]!=identity or
                    any(file_hash(FOLDER/str(hz)/(key+".json"))!=row["files"][str(hz)] for hz in RATES)):
                raise ValueError("stale European replay")
            continue
        game=HOME/"matches"/key
        output,payload=collect(key,match,identity,load(game/"match_data.json"),load(game/"structured_data.json"))
        output["files"]={}
        for rate,data in payload.items():
            dest_cache=FOLDER/str(rate)/(key+".json")
            save(dest_cache,data)
            output["files"][str(rate)]=file_hash(dest_cache)
        save(dest,output)
        print(key,output["title"],output["area"],len(payload[10]["decisions"]),round(time.monotonic()-start,2),flush=True)


if __name__=="__main__":
    main()

