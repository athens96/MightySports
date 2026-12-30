"""Make per-team, per-player and pitch-third summaries without reading FIFA outcomes."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import math
import time
import statistics

from common import CACHE,HERE,file_hash,guard,load,save
from fifa_extract import require
from fifa_reference import EDITIONS, fixtures, sb_path
import fifa_frames as board
from snapshots import norm

TAG="fifa-features"
BANDS={"thin":(5,7), "eight":(8,8), "nine":(9,9), "full":(10,10), "main":(8,10)}
STATES=("attack","defence")
BLOCKS=("low","mid","high")
VALUE=("width","length","height")
SHAPE=VALUE+("count","opposition","area","viewX","viewY","ballX","edge","side","samples")
BASE=("passes","complete","forward","deep","forwardShort","forwardLong","back","middle",
      "high","cross","switch","direct","final","outlet","open","typed","receive","shot")
EXTRA=("known","six","eight","ten","bypass","group","beyond","outside","blockers",
       "goalward","straight","skip","unitPair","unitFar","cutClear")
PERSON=tuple(dict.fromkeys(BASE+EXTRA+("pressure","target","groundSwitch","across","crossDone",
                                       "under","passFailed","outcomeUnknown","goals")))


def version():
    return guard(TAG,[HERE/n for n in ("FIFA_STUDY.md","fifa_events.py","fifa_frames.py","fifa_reference.py","snapshots.py")])


def path(key):
    return CACHE/TAG/(key+".json")


def signature(key,code):
    return dict(engine=code,desk=file_hash(board.path(key)),**{
        source:file_hash(sb_path(key,source))for source in ("events","three-sixty","lineups")})


def third(x):
    return 0 if x<35 else 1 if x<70 else 2


def side(y):
    return -1 if y<68/3 else 1 if y>136/3 else 0


def moments(record):
    # Linear scaling of both coordinates, like the board input, no overlap correction.
    result=record["frames"]
    keys=[k for k,q in result]
    require(keys==sorted(set(keys)), "repeated observation")
    return dict(result)


def field(view):
    flat=view["visible_area"]
    polygon=[norm(flat[i:i+2])for i in range(0,len(flat),2)]
    require(len(flat)%2==0 and len(polygon)>=3,"visible area")
    a,b=zip(*polygon)
    area=abs(math.fsum(x*yy-xx*y for (x,y),(xx,yy)in zip(polygon,polygon[1:]+polygon[:1])))/2
    return dict(area=area/(105*68),viewX=max(a)-min(a),viewY=max(b)-min(b))


def near_units(xs,a,b):
    """Static support only. Neither player motion nor the ball's path is known."""
    if not 6<=len(xs)<=10:
        return {}
    result=Counter(six=1, eight=int(len(xs)>=8),ten=int(len(xs)==10))
    groups=[]
    for x in sorted(xs):
        if not groups or x-groups[-1][0]>6:
            groups.append([])
        groups[-1].append(x)
    groups=[g for g in groups if len(g)>=2]
    if b-a<5:
        return result
    bypassed=[x for x in xs if a+1.5<x<b-1.5]
    pair=[g for g in groups if sum(a+1.5<x<b-1.5 for x in g)>=2]
    far=[g for g in pair if b>g[-1]+1.5]
    result.update(bypass=int(len(bypassed)>=2),group=int(bool(pair)),beyond=int(bool(far)),
                  skip=len(bypassed),unitPair=len(pair),unitFar=len(far))
    return result


def clearance(points,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]
    l=dx*dx+dy*dy
    if not l:return []
    result=[]
    for x,y in points:
        t=((x-a[0])*dx+(y-a[1])*dy)/l
        if .06<=t<=1 and math.hypot(a[0]+t*dx-x,a[1]+t*dy-y)<=1.6:
            result.append(t)
    return result


def extra(context,shot,a,b,calc):
    if not context:
        return
    people=shot["freeze_frame"]
    positions=[norm(people[pid-1]["location"]) for pid in context["defend"]["players"]]
    for pid in context["defend"]["players"]:
        person=people[pid-1]
        require(not person["teammate"] and not person["keeper"], "opponent id")
    calc["known"]+=1
    if len(positions)>10 or len(positions)<6:
        return
    result=near_units([p[0]for p in positions],a[0],b[0])
    block=clearance(positions,a,b)
    calc.update(result)
    calc["blockers"]+=len(block)
    calc["straight"]+=int(b[0]-a[0]>=5 and not block)
    calc["goalward"]+=int(b[0]>max(p[0]for p in positions))
    if result["group"]:
        calc["cutClear"]+=int(not block)
        calc["outside"]+=int(b[1]<min(p[1]for p in positions)or b[1]>max(p[1]for p in positions))


def pass_tally(e,calc,context,shot):
    d=e["pass"]
    a=norm(e["location"])
    b=norm(d["end_location"])
    dx=b[0]-a[0]
    dy=abs(b[1]-a[1])
    distance=math.hypot(dx,dy)
    end=d.get("outcome",{}).get("name")
    ok=end is None
    long=distance>=25
    typed="type"in d
    across=side(a[1])*side(b[1])==-1
    calc.update(passes=1,complete=int(ok),forward=int(dx>=10),deep=int(dx>=20),
        middle=int(5<=dx<10),forwardShort=int(dx>=10 and not long),forwardLong=int(dx>=10 and long),
        back=int(dx<=-5),high=int(d.get("height",{}).get("name")=="High Pass"),
        cross=int(d.get("cross",False)),crossDone=int(d.get("cross",False)and ok),
        switch=int(d.get("switch",False)),groundSwitch=int(across and dy>=32 and ok),
        across=int(across and dy>=32),direct=int(dx>=20 and long),
        final=int(third(b[0])==2),outlet=int(third(a[0])==0),
        open=int(not typed),typed=int(typed),under=int(e.get("under_pressure",False)),
        passFailed=int(not ok),outcomeUnknown=int(end in ("Unknown","Injury Clearance")))
    require(not typed or not context, "separate pass populations")
    extra(context,shot,a,b,calc)


def sample(context,event,shot,stats,active,other,shapes):
    x,y=norm(event["location"])
    info=field(shot)
    zone=third(x)
    attack,defend=context["attack"],context["defend"]
    for role,code,p,q in (("attack",active,attack,defend),("defence",other,defend,attack)):
        size=len(p["players"])
        item=stats[code]
        item[role+"Sample"]+=1
        item[role+"Excess"]+=int(size>10)
        if not 5<=size<=10:
            item[role+"Outside"]+=1
            continue
        require(all(p[k]is not None and math.isfinite(p[k])for k in VALUE),"visible measurements")
        obs=dict(**{k:p[k]for k in VALUE},**info,count=size,
            opposition=len(q["players"]),ballX=x if role=="attack"else 105-x,
            edge=min(y,68-y),side=int(y>34))
        shapes[(code,role,zone)].append(obs)
        item[role+"Visible"]+=1
    n=len(defend["players"])
    data=stats[other]
    if context["press"] in ("met","adjust"):
        data["judged"]+=1
        data["met"]+=int(context["press"]=="met")
        data["near"]+=int(context["nearest"]is not None and context["nearest"]<=3)
        data["under"]+=int(event.get("under_pressure",False))
    if 8<=n<=10:
        k=BLOCKS[third(defend["center"])]
        data["block"]+=1
        data[k]+=1
        if defend["behind"]>=6 and defend["length"]<=32:
            data["tight"]+=1
            data["tight"+k]+=1
    if context["compact"] in ("met","adjust"):
        data["testedLength"]+=1
        data["compact"]+=int(context["compact"]=="met")


def summarize(records):
    result={}
    for band,(a,b)in BANDS.items():
        group=[q for q in records if a<=q["count"]<=b]
        item=dict(samples=len(group))
        if group:
            for name in SHAPE:
                if name!="samples":
                    item[name]=statistics.fmean(r[name]for r in group)
        result[band]=item
    require(result["main"]["samples"]==sum(result[k]["samples"]for k in ("eight","nine","full"))
            and len(records)==result["main"]["samples"]+result["thin"]["samples"],"band totals")
    return result


def make(key,game,seen):
    events=load(sb_path(key,"events"))
    roles=load(sb_path(key,"lineups"))
    snaps=load(sb_path(key,"three-sixty"))
    source={p["event_uuid"]:p for p in snaps}
    require(len(source)==len(snaps),"different freezes")
    roster={m["team_id"]:{p["player_id"]:p["jersey_number"] for p in m["lineup"]}for m in roles}
    counts={q:Counter()for q in game["codes"]}
    active={p:Counter()for club in roster.values()for p in club}
    shapes=defaultdict(list)
    buckets=moments(seen)
    h,a=game["codes"]
    pairs={h:a,a:h}
    for e in events:
        if e["period"]>4:continue
        k=e["team"]["id"]
        require(k in pairs, "different club")
        other=pairs[k]
        stat=counts[k]
        kind=e["type"]["name"]
        player=e.get("player",{}).get("id")
        if kind=="Own Goal For":
            stat["ownFor"]+=1
        if kind=="Own Goal Against":
            counts[other]["ownAgainst"]+=1
        if kind not in {"Pass","Pressure","Shot","Ball Recovery"}:
            continue
        require(player in roster[k],("outside squad",key,kind,player))
        record=active[player]
        if kind=="Pressure":
            record["pressure"]+=1
        elif kind=="Ball Recovery":
            stat["regain"]+=1
        elif kind=="Shot":
            record["shot"]+=1
            record["goals"]+=int(e["shot"]["outcome"]["name"]=="Goal")
        else:
            view=source.get(e["id"])
            data=buckets.pop(e["index"],None)
            pass_tally(e,record,data,view)
            recipient=e["pass"].get("recipient",{}).get("id")
            if recipient is not None:
                require(recipient in roster[k], ("outside recipient",key,recipient))
                active[recipient]["target"]+=1
                active[recipient]["receive"]+=int("outcome"not in e["pass"])
            if data:
                sample(data,e,view,counts,k,other,shapes)
    require(not buckets, "unmatched frames")
    result=[]
    for i,code in enumerate(game["codes"]):
        info=counts[code]
        by_player=[]
        for player,shirt in sorted(roster[code].items()):
            q=active[player]
            require(q["open"]+q["typed"]==q["passes"] and q["beyond"]<=q["group"]<=q["six"]
                    <=q["known"]<=q["open"]and q["target"]>=q["receive"],"person accounting")
            by_player.append(dict(id=player,shirt=shirt,**{n:q[n]for n in PERSON}))
        for fieldname in ("passes","complete","open","known","pressure","forward","group","shot",
                           "under","across","goals","receive"):
            info["total"+fieldname]=sum(p[fieldname]for p in by_player)
        require(info["totalknown"]==info["attackSample"],"observation count")
        require(info["totalgoals"]+info["ownFor"]==game["score"][i]and
                info["ownFor"]==info["ownAgainst"],("score",key,code))
        require(info["block"]==sum(info[z]for z in BLOCKS),"block count")
        values={kind:[summarize(shapes[code,kind,j])for j in range(3)]for kind in STATES}
        result.append(dict(code=code,people=by_player,counts=dict(info),distances=values))
    merged=Counter(counts[h])+Counter(counts[a])
    require((merged["totalpasses"],merged["totalopen"],merged["totalknown"])==
            tuple(seen["sample"][q]for q in ("passes","plain","assessed")),"same passes")
    return dict(game=key,sample=seen["sample"],teams=result)


def read(key,code):
    r=load(path(key))
    require(r["signature"]==signature(key,code) and r["game"]==key,"model inputs")
    return r


def run(years):
    code=version()
    prior=board.version()
    start=time.monotonic()
    for year in years:
        for j,g in enumerate(sorted(fixtures(year).values(),key=lambda r:r["id"]),1):
            key=g["id"]
            p=path(key)
            if not p.exists():
                rec=make(key,g,board.read(key,prior))
                save(p,dict(signature=signature(key,code),**rec))
            read(key,code)
            if j%8==0:print(year,j,round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--year",action="append",type=int,choices=EDITIONS)
    run(cli.parse_args().year or EDITIONS)

