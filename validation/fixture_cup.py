"""Official-style reports compared on independent competition, time and player labels."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import contextmanager
import json
import subprocess

from common import HERE, SOCCER, rates


@contextmanager
def comparator():
    args=["node",str(HERE/"fixture_sheet.mjs"),str(SOCCER/"web")]
    with subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf8")as p:
        def call(teams,record,targets):
            key=record["key"]
            subject=[]
            for a in sorted(record["special"],key=lambda s:(s["period"],s["sec"])):
                if a["type"]not in ("goal","own"):continue
                own=a["type"]=="own"
                team=flip(a["team"])if own else a["team"]
                # A rank on this goal-only list preserves chronological order.
                subject.append([len(subject),team,a["minute"],""if own else a["name"]])
            pkt=dict(key=key,teams=teams,subject=subject,targets=targets)
            p.stdin.write(json.dumps(pkt,ensure_ascii=False,allow_nan=False)+"\n")
            p.stdin.flush()
            out=json.loads(p.stdout.readline())
            if out["key"]!=key:raise ValueError("out of order")
            return out["sheets"]
        try:
            yield call
        finally:
            p.stdin.close()
            if p.wait(timeout=30)!=0:raise RuntimeError("comparison process failed")


def flip(side):
    return {"H":"A","A":"H"}[side]


def sheet_mart(m,home,away):
    team={home:"H",away:"A"}
    return dict(score=m["score"],goals=[
        dict(player=t["scorer"],side=team[t["team"]],minute=t["minute"])for t in m["goals"]])


def sheet_open(m):
    return dict(score=m["score"].get("et",m["score"]["ft"]),goals=[
        dict(player=t["name"],side=side,minute=t["minute"])
        for side,k in zip("HA",("goals1","goals2")) for t in m.get(k,[])])


def fj_stamp(item):
    timing=item["match_period"]
    period=(3 if timing.startswith("extra time")else 1)+int("second half"in timing)
    if "first half" not in timing and "second half"not in timing:raise ValueError("period")
    tick=int(item["minute_regulation"])
    plus=int(item["minute_stoppage"])
    return period,tick+plus,str(tick)+(f"+{plus}"if plus else"")


def fj_sides(cup):
    return dict(zip(cup["names"],"HA"))


def fj_score(cup,extra=""):
    row=cup["match"]
    pair=[int(row[s+"_team_score"+extra])for s in ("home","away")]
    return pair[::-1]if cup["reverse"]else pair


def sheet_fjel(cup):
    sides=fj_sides(cup)
    goals=[]
    for t in cup["goals"]:
        name=" ".join(v for v in [t["given_name"],t["family_name"]]if v!="not applicable")
        goals.append(dict(player=name,side=sides[t["team_name"]],minute=fj_stamp(t)[2]))
    return dict(score=fj_score(cup),goals=goals)


def reference(cup):
    sides=fj_sides(cup)
    def event(kind,row,team_key="team_name"):
        period,minute,_=fj_stamp(row)
        return dict(type=kind,team=sides[row[team_key]],number=row["shirt_number"],period=period,m=minute)
    for r in cup["goals"]:
        yield event("own"if r["own_goal"]=="1"else"goal",r,"player_team_name")
    for r in cup["cards"]:
        if r["yellow_card"]=="1" and r["second_yellow_card"]!="1":yield event("yellow",r)
        if r["sending_off"]=="1":yield event("red",r)
    for r in cup["subs"]:
        if r["going_off"]=="1":yield event("sub",r)
        if r["coming_on"]=="1":yield event("in",r)


def by_number(record):
    """Credit the numbers actually resolved by the app. Supporting non-scorer facts use source IDs."""
    lookup={(p["side"],p["pid"]):p["no"] for p in record["people"]if p["pid"]}
    for row in record["special"]:
        item=row.copy()
        if item["type"]not in ("in","own"):
            item["number"]=lookup.get((item["team"],item["player"]),"")
        item["m"]=sum(map(int,item["minute"].split("+")))
        yield item


def same_id(a):
    return a["team"],a["number"]


def scorer(items):
    return Counter(same_id(e)for e in items)


def by_time(a,b,margin):
    """Maximum cardinality on sorted instants per side/number/period with a constant margin."""
    def times(rows):
        grouped=defaultdict(list)
        for q in rows:
            grouped[(*same_id(q),q["period"])].append(q["m"])
        return {k:sorted(v)for k,v in grouped.items()}
    first,second=times(a),times(b)
    pairs=0
    for key in first.keys()&second.keys():
        x,y=first[key],second[key]
        i=j=0
        while i<len(x) and j<len(y):
            if x[i]<y[j]-margin:i+=1
            elif y[j]<x[i]-margin:j+=1
            else:
                pairs+=1
                i+=1
                j+=1
    return pairs


def number_test(record,cup):
    values={}
    truth=list(reference(cup))
    observed=list(by_number(record))
    for kind in ("goal","own","yellow","red","sub","in"):
        if cup["year"]<1970 and kind not in ("goal","own"):continue
        a=[r for r in observed if r["type"]==kind]
        b=[r for r in truth if r["type"]==kind]
        assert all(t["number"] and t["number"]!="0"for t in b)
        hit=(scorer(a)&scorer(b)).total()
        exact=by_time(a,b,0)
        near=by_time(a,b,1)
        assert 0<=exact<=near<=hit
        values[kind]=dict(pred=len(a),ref=len(b),tp=hit,exact=exact,near=near,blank=sum(not r["number"]for r in a))
    sides=fj_sides(cup)
    kicks=Counter((s,n,v) for s,n,v in record["shoot"])
    target=Counter((sides[t["team_name"]],t["shirt_number"],bool(int(t["converted"])))for t in cup["kicks"])
    if kicks or target:
        values["kicks"]=dict(pred=kicks.total(),ref=target.total(),tp=(kicks&target).total(),
                             blank=sum(not n for _,n,_ in record["shoot"]))
    return values


def starter_test(lineups,events,cup):
    """Use on-field records to compare two independent World Cup team sheets."""
    sides=fj_sides(cup)
    starters=set()
    all_players=set()
    for event in events:
        tag=event["type"]["name"]
        if tag not in ("Starting XI","Substitution"):continue
        side=lineups[event["team"]["id"]]
        if tag=="Starting XI":
            starters.update((side["side"],str(p["jersey_number"]))for p in event["tactics"]["lineup"])
        else:
            pid=event["substitution"]["replacement"]["id"]
            all_players.add((side["side"],side["lookup"].get(pid,"")))
    all_players.update(starters)
    roster={(sides[q["team_name"]],q["shirt_number"])for q in cup["appear"]}
    initial={(sides[q["team_name"]],q["shirt_number"])for q in cup["appear"]if q["starter"]=="1"}
    if len(roster)!=len(cup["appear"]):
        raise ValueError("duplicate appearance key")
    return dict(starters=rates(len(starters&initial),len(starters),len(initial)),
                appearances=rates(len(all_players&roster),len(all_players),len(roster)))

