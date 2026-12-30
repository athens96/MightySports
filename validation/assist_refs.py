"""Score and reconcile NBA 2015–16 event tables. Never imported by a coordinate reader."""
from __future__ import annotations

from collections import Counter, defaultdict
import re

import duckdb

from common import HERE, OUT, RAW, guard, load, save
from fetch import is_valid

TAG="assist-labels"
PBP="nba-plays/Historical/PBP Data/2015-16_pbp.csv"
SHOTS="nba-shots/raw_merged/merged_dataset.parquet"


def require(ok,reason):
    if not ok:
        raise ValueError("NBA reference: "+str(reason))


def version():
    return guard(TAG,[HERE/"assist_refs.py",HERE/"ASSIST_INPUT.md"])


def target(key):
    require(re.fullmatch(r"00215[0-9]{5}",key),"game id")
    return OUT/TAG/(key+".json")


def read(key,stamp):
    row=load(target(key))
    require(row["key"]==key and row["code"]==stamp,"event game/version")
    require(len(row["goals"])==row["counts"]["fga"] and len(row["frees"])==row["counts"]["fta"],"counts")
    return row


def remaining(s):
    m,t=s.split(":")
    require(0<=int(t)<60,"clock seconds")
    return (60*int(m)+int(t))*1000


def precise(s):
    m=re.fullmatch(r"PT([0-9]{2})M([0-9]{2})\.([0-9]{2})S",s)
    require(m,"unknown clock")
    return remaining(m[1]+":"+m[2])+int(m[3])*10


def scorer(records):
    # Rebuild the score without reading the SCORE column, then compare only at period ends.
    # A null case is ambiguous. Preserve the unknown instead of asserting it was a miss.
    sides={}
    totals=[0,0]
    periods=[]
    counts=Counter()
    known=set()
    unknown=[]
    ended={}
    contributions=defaultdict(lambda:[0,0])
    free=[]
    lastById=-1
    lastScore=None
    for gid,order,eid,p,c,t,person,team,home,away,score in records:
        require((gid,eid)not in known,"duplicate play id")
        known.add((gid,eid))
        counts["all"]+=1
        if score and eid>lastById:
            lastById=eid
            lastScore=score
        if c==13:
            require(p not in ended and score is not None and t=="0:00","period end")
            ended[p]=list(reversed(list(map(int,score.split(" - ")))))
            continue
        if c not in (1,2,3):
            continue
        if c==2:
            counts["fga"]+=1
            continue
        require(bool(home)!=bool(away),"scoring description")
        side=0 if home else 1
        name=home or away
        require(sides.setdefault(team,side)==side and team and person>0,"team role")
        if c==1:
            counts["fga"]+=1
            counts["fgm"]+=1
            size=3 if "3PT"in name else 2
            counts["threeMade"]+=int(size==3)
        else:
            counts["fta"]+=1
            if name.startswith("MISS"):
                size=0
            elif "PTS)"in name:
                size=1
            else:
                size=None
                unknown.append(eid)
            counts["ftm"]+=int(size==1)
            free.append(dict(id=eid,order=order,quarter=p,clock=remaining(t),side=side+1,
                             actor=person,success=size))
        contributions[p][side]+=size or 0
    require(len(sides)==2 and set(sides.values())=={0,1},"two teams")
    require(sorted(ended)==list(range(1,max(ended)+1)) and max(ended)>=4 and not set(contributions)-set(ended),
            "period series")
    for p in sorted(ended):
        for side in range(2):
            totals[side]+=contributions[p][side]
        periods.append(dict(q=p,reconstructed=totals.copy(),score=ended[p],equal=ended[p]==totals))
    counts["equal"]=sum(r["equal"]for r in periods)
    counts["unknownFT"]=len(unknown)
    counts["closed"]=len(ended)
    counts["extraStarts"]=max(row[3]for row in records)-max(ended)
    counts["lastByIdMismatch"]=int(lastScore!=" - ".join(str(z)for z in reversed(ended[max(ended)])))
    return dict(counts=counts,periods=periods,teams=sorted(sides,key=sides.get),unknown=unknown,frees=free)


def read_plays(db):
    db.read_csv(str(RAW/PBP),header=True,all_varchar=True).create_view("pbp")
    query="""
      select GAME_ID, column00::int,EVENTNUM::int,period::int,EVENTMSGTYPE::int,PCTIMESTRING,
             PLAYER1_ID::int,PLAYER1_TEAM_ID::bigint,homeDescription,visitorDescription,score
      from pbp order by GAME_ID, column00::int
    """
    last=None
    records=[]
    for row in db.execute(query).fetchall():
        if last!=row[0]:
            if last:
                yield last,scorer(records)
            records=[]
            last=row[0]
        require(len(records)==row[1],"season ordering")
        records.append(row)
    if last:
        yield last,scorer(records)


def merge(db):
    db.from_parquet(str(RAW/SHOTS)).create_view("allShots")
    db.execute("""create temp table selected as
        select gameId gid, actionNumber eid, actionId serial, personId, teamId, location,
               period q, clock, shotResult, isFieldGoal, xLegacy, yLegacy, subType, scoreHome, scoreAway,
               GAME_EVENT_ID chartId, LOC_X,LOC_Y, SHOT_TYPE, SHOT_MADE_FLAG ok, player_id actor,
               TEAM_ID club, PERIOD_x pq, MINUTES_REMAINING mm, SECONDS_REMAINING ss,
               PLAYER1_ID,PLAYER2_ID,EVENTNUM, EVENTMSGTYPE msg,PERIOD_y as qPbp, PCTIMESTRING t
        from allShots where gameId between 21500001 and 21501230""")
    finals={str(gid).zfill(10):[int(a),int(b)]for gid,a,b in db.execute("""
        select gid,arg_max(scoreHome,serial),arg_max(scoreAway,serial)
        from selected where scoreHome>0 or scoreAway>0 group by gid""").fetchall()}
    duplicates=Counter()
    for gid,delta in db.execute("""select gid,count(*)-count(distinct eid) from selected
                                  where isFieldGoal=1 group by gid""").fetchall():
        duplicates[str(gid).zfill(10)]=delta
    db.execute("""create temp table projected as select distinct
           gid,eid,personId,teamId,location,q,clock,shotResult,xLegacy,yLegacy,subType,
           chartId,LOC_X,LOC_Y,SHOT_TYPE,ok,actor,club,pq,mm,ss,
           PLAYER1_ID,PLAYER2_ID,EVENTNUM,msg,qPbp,t from selected where isFieldGoal=1""")
    db.execute("""create temp table plays as
        select game_id::bigint gid,eventnum::int eid,column00::int n,period::int p,
          pctimestring ts,EVENTMSGTYPE::int typ,PLAYER1_ID::int firstId,PLAYER2_ID::int secondId,
          PLAYER1_TEAM_ID::bigint team,PLAYER2_TEAM_ID::bigint team2,
          coalesce(homeDescription,'')||' '||coalesce(visitorDescription,'') descr
        from pbp where EVENTMSGTYPE in ('1','2')""")
    return finals,duplicates


def records(db,book):
    query="""select gid,eid,n,p,ts,typ,firstId,secondId,team,team2,descr,
              personId,teamId,location,q,clock,shotResult,xLegacy,yLegacy,subType,
              chartId,LOC_X,LOC_Y,SHOT_TYPE,ok,actor,club,pq,mm,ss,
              PLAYER1_ID,PLAYER2_ID,EVENTNUM,msg,qPbp,t
             from plays full outer join projected using(gid,eid) order by gid,n"""
    prior=None
    for row in db.execute(query).fetchall():
        (gid,eid,n,p,ts,typ,shooter,helper,team,team2,desc,
         person,club,place,q,clock,result,x,y,action,
         chart,cx,cy,kind,make,actor,squad,pq,mm,ss,
         a,b,no,msg,quarter,t)=row
        key=str(gid).zfill(10)
        require(shooter and person and (gid,eid)!=prior,(key,eid,"one-to-one field goal key"))
        prior=gid,eid
        record=book[key]
        counts=record["counts"]
        require(team in record["teams"],(key,eid,"club"))
        side=record["teams"].index(team)+1
        require(place==("h"if side==1 else"v"),(key,eid,"side"))
        made=int(typ==1)
        size=3 if "3PT"in desc else 2
        ms=remaining(ts)
        exact=precise(clock)
        require(p==q==quarter and typ==msg and eid==no and shooter==a==person and helper==b
                and team==club and ts==t and ms<=exact<ms+1000 and result==("Made"if made else"Missed"),
                (key,eid,"shot event fields"))
        if chart is None:
            require(all(z is None for z in (cx,cy,kind,make,actor,squad,pq,mm,ss)),(key,eid,"partial chart"))
        else:
            require((eid,x,y,str(size)+"PT Field Goal",made,shooter,team,p,ms)==
                    (chart,cx,cy,kind,make,actor,squad,pq,(60*mm+ss)*1000),(key,eid,"chart join"))
        require((helper>0)==("AST"in desc) and (helper==0 or (helper!=shooter and team==team2 and made)),
                (key,eid,"assister"))
        counts["assisted"]+=int(helper>0)
        counts["fractional"]+=int(ms!=exact)
        counts["chartMissing"]+=int(chart is None)
        counts["missingMade"]+=int(made and chart is None)
        counts["three"]+=int(size==3)
        record.setdefault("goals",[]).append(dict(id=eid,order=n,quarter=p,clock=ms,exact=exact,
            actor=shooter,helper=helper,side=side,success=made,size=size,chart=chart is not None,
            x=x,y=y,action=action))


def run():
    code=version()
    stamps={}
    for group in ("nba-plays","nba-shots"):
        for name,e in load(OUT/(group+"-inputs.json")).items():
            require(is_valid(RAW/name,e["size"],e["digest"]),name)
            stamps[name]=e["digest"]
    with duckdb.connect(config={"threads":1})as db:
        book=dict(read_plays(db))
        finals,duplicates=merge(db)
        require(len(book)==1230 and set(book)==set(finals)==set(duplicates),"regular season game sets")
        records(db,book)
    tracked=set(load(OUT/"nba-index.json")["games"])
    require(len(tracked)==631 and tracked<=set(book),"tracking games")
    total=Counter()
    observed=Counter()
    for key,d in book.items():
        c=d["counts"]
        require(c["fga"]==len(d["goals"]) and c["fgm"]==sum(r["success"]for r in d["goals"]),key)
        c["extra"]=duplicates[key]
        c["finalCheck"]=int(finals[key]==d["periods"][-1]["score"])
        c["finalRebuilt"]=int(d["periods"][-1]["equal"])
        total.update(c)
        if key in tracked:
            observed.update(c)
        save(target(key),dict(**d,code=code,key=key,tracked=key in tracked,pairedFinal=finals[key]))
    summary=dict(code=code,sources=stamps,games=len(book),tracked=len(tracked),all=total,overlap=observed)
    save(OUT/(TAG+".json"),summary)
    print(summary)


if __name__=="__main__":
    run()

