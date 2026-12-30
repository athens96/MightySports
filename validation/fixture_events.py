"""Emit only event facts, on an artificial continuous clock with no final score field."""
from __future__ import annotations

from collections import Counter, defaultdict
from math import isfinite
import unicodedata

from common import load
from fixture_sources import WY, decoded, ordered

START=(0,0,45,90,105)
LENGTH=(0,45,45,15,15)
PERIODS=("","1H","2H","E1","E2","P")
TYPES=("goal","shot","pass","assist","corner","free","penalty","offside","foul","yellow","red","sub")


def normal(s):
    return " ".join(unicodedata.normalize("NFKC",s).split()).upper()


def stamp(period,sec):
    """Football minute and media time are different clocks."""
    if period not in (1,2,3,4) or not 0<=sec<6000 or not isfinite(sec):
        raise ValueError((period,sec))
    minutes=int(sec//60)+1
    base=START[period]
    end=base+LENGTH[period]
    return str(base+minutes) if minutes<=LENGTH[period] else f"{end}+{minutes-LENGTH[period]}"


def elapsed(timestamp):
    h,m,s=timestamp.split(":")
    return int(h)*3600+int(m)*60+float(s)


class Record:
    def __init__(self,team_ids,team_names):
        if len(set(team_names))!=2 or len(set(team_ids))!=2:raise ValueError("repeated team")
        self.teams=team_names
        self.side=dict(zip(team_ids,"HA",strict=True))
        self.data=[]
        self.shoot=[]
        self.actions=[]
        self.roster=[]
        self.numbers={}
        self.diagnostics=Counter()
        self.latest=defaultdict(float)
        self.current=None
        self.totals=Counter()
        self.affiliations=defaultdict(set)
        self.players=Counter()

    def lineup(self,teams):
        for team in teams:
            side=self.side[team["team_id"]]
            group=team["lineup"]
            count=Counter(q["jersey_number"]for q in group)
            for p in group:
                n=p["jersey_number"]
                self.diagnostics["lineupSize"]+=1
                if not (1<=n<=999 and count[n]==1 and 0<len(p["player_name"])<=80):
                    self.diagnostics["unusable"]+=1
                    continue
                self.numbers[(side,p["player_id"])]=str(n)
                self.roster.append([side,p["player_name"],str(n)])

    def set(self,period,t,team,pid,name):
        self.diagnostics["raw"]+=1
        self.latest[period]=max(self.latest[period],t)
        if period not in (1,2,3,4,5) or not 0<=t<6000:
            raise ValueError((period,t))
        self.current=(period,t,self.side[team],pid,name)

    def kick(self,success):
        period,_,side,pid,_=self.current
        if period!=5:raise ValueError("not a shootout")
        self.shoot.append([side,self.numbers.get((side,pid),""),bool(success)])

    def record(self,kind,*,pid_in=None,own=False,second=False):
        period,t,side,pid,name=self.current
        if period==5 or kind not in TYPES:
            raise ValueError("unexpected event")
        if own and kind!="goal" or second and kind!="red":raise ValueError("bad flag")
        actor=self.numbers.get((side,pid),"")
        team=("A" if side=="H" else "H")if own else side
        minute=stamp(period,t)
        label=""if own else name
        self.totals[(team,kind)]+=1
        if label:
            self.affiliations[(team,normal(label))].add(pid)
            self.players[(team,normal(label),kind)]+=1
        elif not own:
            self.diagnostics["nameless"]+=1
        if pid and not own:self.diagnostics["personEvents"]+=1
        # The wider set of counters stays outside the JS process.
        if kind in ("goal","sub","red","yellow"):
            self.actions.append(dict(type="own" if own else kind,team=side,player=pid,
                number=actor,name=name,period=period,second=second,sec=t,minute=minute))
        if pid_in is not None:
            self.actions.append(dict(type="in",team=side,player=pid_in,number=self.numbers.get((side,pid_in),""),
                period=period,sec=t,minute=minute))
        self.data.append((period,t,kind,team,label,minute,"" if own else actor))

    def packet(self,key):
        periods=sorted(k for k in self.latest if k<5)
        if periods not in ([1,2],[1,2,3,4]):raise ValueError("incomplete game periods")
        start,ends=0.,{}
        base={}
        for p in periods:
            base[p]=start
            ends[str(p)]=start+max(LENGTH[p]*60,self.latest[p])
            start=ends[str(p)]+1.
        events=[]
        checks=[]
        t0=0
        for p,t,kind,side,name,minute,number in sorted(self.data,key=lambda q:(q[0],q[1])):
            when=round(base[p]+t,6)
            if when<t0 or when>ends[str(p)]+1e-5:raise ValueError("time overlap")
            t0=when
            events.append([when,PERIODS[p],minute,side,kind,name])
            checks.append(number)
        self.diagnostics["mergedName"]=sum(len(s)>1 for s in self.affiliations.values())
        self.diagnostics["players"]=sum(len(s) for s in self.affiliations.values())
        self.diagnostics["events"]=len(events)
        self.diagnostics["shootout"]=len(self.shoot)
        self.diagnostics["playerLabels"]=len(self.affiliations)
        return dict(key=key,events=events,ends=ends,teams=self.teams,lineup=self.roster),checks


def wy_players():
    return {r["wyId"]:decoded(r["shortName"])for r in load(WY/"players.json")}


def read_wy(fixture,rows,teams,players):
    ids=[t["teamId"] for t in ordered(fixture)]
    r=Record(ids,[teams[k]for k in ids])
    for e in rows:
        tags={x["id"]for x in e["tags"]}
        p=PERIODS.index(e["matchPeriod"])
        pid=e["playerId"]
        r.set(p,e["eventSec"],e["teamId"],pid,players.get(pid,""))
        cat=e["eventId"]
        sub=e["subEventId"]
        if p==5:
            if sub==35:r.kick(101 in tags)
            continue
        if cat==9 and 101 in tags:r.diagnostics["goalAgainst"]+=1
        if cat==10 or sub in (33,35):r.record("shot")
        if cat==8:r.record("pass")
        if sub==30:r.record("corner")
        if sub in (31,32,33):r.record("free")
        if sub==35:r.record("penalty")
        if cat==6:r.record("offside")
        if cat==2:r.record("foul")
        if 301 in tags:r.record("assist")
        if 1702 in tags:r.record("yellow")
        if tags&{1701,1703}:r.record("red",second=1703 in tags)
        if 102 in tags:r.record("goal",own=True)
        elif 101 in tags and cat!=9:r.record("goal")
    return r


def read_sb(fixture,rows,lineups):
    ids=[fixture[s+"_team"][s+"_team_id"]for s in ("home","away")]
    names=[fixture[s+"_team"][s+"_team_name"]for s in ("home","away")]
    r=Record(ids,names)
    r.lineup(lineups)
    against=Counter()
    positive=Counter()
    for e in rows:
        pid=e.get("player",{}).get("id")
        tid=e["team"]["id"]
        p=e["period"]
        sec=elapsed(e["timestamp"])
        r.set(p,sec,tid,pid,e.get("player",{}).get("name",""))
        name=e["type"]["name"]
        if p==5:
            if name=="Shot":r.kick(e["shot"]["outcome"]["name"]=="Goal")
            continue
        if name=="Shot":
            shot=e["shot"]
            r.record("shot")
            if shot["type"]["name"]=="Penalty":r.record("penalty")
            if shot["type"]["name"]=="Free Kick":r.record("free")
            if shot["outcome"]["name"]=="Goal":r.record("goal")
        elif name=="Own Goal Against":
            r.record("goal",own=True)
            against[(p,ids[1-ids.index(tid)])]+=1
        elif name=="Own Goal For":
            positive[(p,tid)]+=1
        elif name=="Pass":
            ball=e["pass"]
            subtype=ball.get("type",{}).get("name")
            r.record("pass")
            if subtype=="Corner":r.record("corner")
            if subtype=="Free Kick":r.record("free")
            if ball.get("goal_assist"):r.record("assist")
            if ball.get("outcome",{}).get("name")=="Pass Offside":r.record("offside")
        elif name=="Substitution":r.record("sub",pid_in=e["substitution"]["replacement"]["id"])
        elif name=="Foul Committed":r.record("foul")
        elif name=="Offside":r.record("offside")
        card=e.get("bad_behaviour",{}).get("card") or e.get("foul_committed",{}).get("card")
        if card:
            if card["name"]=="Yellow Card":r.record("yellow")
            elif card["name"]in ("Red Card","Second Yellow"):r.record("red",second=card["name"]=="Second Yellow")
            else:raise ValueError("card")
    r.diagnostics["ownMismatch"]=int(against!=positive)
    r.diagnostics["goalAgainst"]=sum(positive.values())
    return r

