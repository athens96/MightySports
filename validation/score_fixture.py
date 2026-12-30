"""Only now join reporting outputs to reference scores. Raw rows stay in the research workspace."""
from __future__ import annotations
import argparse
from collections import Counter
import time

from common import HERE, OUT, SOCCER, guard, load, save
import fixture_cup as cup
import fixture_run as runner
from fixture_sources import (GROUPS, SB, fd_map, fjel_map, mart_map, of_map, ordered,
                            sb_map, sb_pair, wy_map, wy_names)

TAG="wire-score"
VARIABLES={"shot":"shot","corner":"corner","red":"red","yellow":"yellow","foul":"foul"}


def signature():
    return guard(TAG,[HERE/n for n in ("WIRE.md","WIRE_SCORE.md","fixture_sources.py","fixture_events.py",
            "fixture_profile.py","fixture_run.py","fixture_app.mjs","fixture_sheet.mjs","fixture_cup.py",
            "score_fixture.py")]+list((SOCCER/"web").glob("*.mjs")))


def winner(pair):
    a,b=pair
    return "D"if a==b else ("H"if a>b else "A")


def shoot_score(wire):
    return [sum(side==k and accepted for side,_,accepted in wire["shoot"])for k in "HA"]


def state(pred,ref):
    if ref is None:return None
    return "absent"if pred is None else ("ok" if pred==ref else "different")


def rest(wire,expected,win,reg=None,half=None,pk=None):
    end=wire["known"]
    shots=shoot_score(wire)
    plays=bool(wire["shoot"])
    extra=bool(pk is not None)
    if winner(end)!=wire["winner"]:raise ValueError("confirmed score state")
    finished=winner(shots) if plays and winner(end)=="D" and winner(shots)!="D"else None if plays else wire["winner"]
    stage=wire["periods"]
    return {k:v for k,v in dict(half=state(stage["1"],half),reg=state(stage["2"],reg),end=state(end,expected),
                empty=state(wire["raw"],expected),pk=state(shots if plays else None,pk),
                confirm=state(wire["winner"],win)if not (extra or plays) else None,
                resolver=state(finished,win),resolverPK=state(finished,win)if extra or plays else None).items()if v is not None}


def wy_ref(fixture):
    pair=ordered(fixture)
    def field(k):
        return [v[k]for v in pair]
    ht=field("scoreHT")
    reg=field("score")
    end=reg if fixture["duration"]=="Regular"else field("scoreET")
    pk=field("scoreP")if fixture["duration"]=="Penalties"else None
    outcome={0:"D",pair[0]["teamId"]:"H",pair[1]["teamId"]:"A"}[fixture["winner"]]
    return dict(expected=end,win=outcome,half=ht,reg=reg,pk=pk)


def of_ref(op):
    v=op["score"]
    pair=v.get("et",v["ft"])
    return dict(expected=pair,win=winner(v.get("p",pair)),half=v.get("ht"),reg=v["ft"],pk=v.get("p"))


def fd_ref(row):
    if winner(row["ft"])!=row["result"]:raise ValueError("FT and FTR differ")
    return dict(expected=row["ft"],win=row["result"],half=row["ht"],reg=row["ft"])


def ma_ref(row,key):
    side={key[1]:"H",key[2]:"A"}
    return dict(expected=row["score"],win=side.get(row["shoot"],winner(row["score"])))


def sb_ref(game,wire):
    pair=[game[s+"_score"]for s in ("home","away")]
    return dict(expected=pair,win=None if wire["shoot"]else winner(pair))


def fj_ref(c):
    pair=cup.fj_score(c)
    pk=cup.fj_score(c,"_penalties") if c["match"]["penalty_shootout"]=="1" else None
    return dict(expected=pair,pk=pk,win=winner(pk if pk else pair))


def wy_people(item,fixture):
    result={}
    stats={}
    for side,detail in zip("HA",ordered(fixture)):
        f=detail["formation"]
        for player in f["lineup"]+f["bench"]:
            stats[(side,player["playerId"])]=player
    for name,field in (("goal","goals"),("own","ownGoals"),("assist","assists"),
                       ("yellow","yellowCards"),("red","redCards")):
        if name=="assist" and fixture["competitionId"]not in (102,28):continue
        if name=="own":
            seen=Counter((e["team"],e["player"])for e in item["special"]if e["type"]=="own")
        else:
            seen=Counter()
            for person in item["people"]:
                if person.get(name):
                    seen[(person["side"],person["pid"])]+=person[name]
        if name in ("yellow","red"):
            seen=Counter({k:1 for k in seen})
        reference={}
        for k,p in stats.items():
            v=p.get(field)
            if not str(v).isdigit()or (name=="own"and v not in ("0","1")):continue
            reference[k]=int(int(v)>0)if name in ("yellow","red")else int(v)
        tp=sum(min(seen[k],v)for k,v in reference.items())
        usable=sum(seen[k] for k in reference)
        ref=sum(reference.values())
        result[name]=dict(tp=tp,pred=usable,ref=ref,unknown=len(stats)-len(reference),outside=sum(seen.values())-usable,
                          players=len(reference),mismatch=sum(seen[k]!=n for k,n in reference.items()))
    return result


def team_diff(a,b):
    count=Counter()
    for p,q in zip(a,b,strict=True):
        if q is None:continue
        count.update(n=1,correct=int(p==q),over=int(p>q),under=int(p<q),abs=abs(p-q),bias=p-q)
    return dict(count)


def fd_differences(item,fd,is_england):
    rates={k:team_diff(item["totals"][k],fd[field])for k,field in VARIABLES.items()}
    yellow=item["totals"]["yellow"]
    # Remove the first recorded caution for an England player who got a second.
    second={(r["team"],r["player"]) for r in item["special"] if r["type"]=="red"and r["second"] and r["player"]}
    first={(r["team"],r["player"]) for r in item["special"] if r["type"]=="yellow"}
    sub=[sum(k==s for k,_ in first&second)if is_england else 0 for s in "HA"]
    adjusted=[n-r for n,r in zip(yellow,sub)]
    rates["cautions"]=dict(team_diff(adjusted,fd["yellow"]),removed=sum(sub))
    return rates


def status(item):
    return dict(checks=item["checks"],diagnostic=item["diagnostic"],
                own=sum(t["type"]=="own"for t in item["special"]),zero=item["raw"]is None,
                extra=len(item["periods"])==4,pk=bool(item["shoot"]))


def start(c,fixture):
    by_team={fixture[s+"_team"][s+"_team_id"]:d for s,d in zip(("home","away"),"HA")}
    key=fixture["match_id"]
    teams=load(SB/f"lineups/{key}.json")
    lookup={r["team_id"]:dict(side=by_team[r["team_id"]],
         lookup={p["player_id"]:str(p["jersey_number"])for p in r["lineup"]})for r in teams}
    return cup.starter_test(lookup,load(SB/f"events/{key}.json"),c)


def crossed(x,y):
    """Provider comparison on the exact two teams in a common match, independent of score."""
    groups={k:team_diff(x["totals"][k],y["totals"][k])for k in
            ("shot","foul","corner","yellow","red","offside","assist","pass","penalty")}
    clocks={k:state(x["periods"][k],v)for k,v in y["periods"].items()if k in x["periods"]}
    return dict(totals=groups,clocks=clocks,end=state(x["known"],y["known"]))


class Inputs:
    def __init__(self):
        self.wy=wy_map()
        self.by_id={r["wyId"]:k for k,r in self.wy.items()}
        self.names=wy_names()
        self.s=sb_map()
        self.cross=sb_pair()
        self.back={r["match_id"]:k for k,r in self.cross.items()}
        self.of=of_map()
        self.fd=fd_map()
        self.ma=mart_map()
        self.fj=fjel_map()
        if not (len(self.wy)==len(self.by_id)==1941 and len(self.s)==3961 and len(self.back)==100):
            raise ValueError("unexpected reference count")
        if set(self.of)!=set(self.wy)or set(self.fd)|set(self.ma)!=set(self.wy):
            raise ValueError("incorrect coverage")
        self.fj18={k:self.fj[g["match_id"]]for k,g in self.cross.items()if k[0]==28}

    def comparisons(self,item,k,compare,teams):
        ref=self.wy[k]
        op=self.of[k]
        home,away=k[1:]
        v={"wy":wy_ref(ref),"open":of_ref(op)}
        fields=dict(day=op["date"]==ref["dateutc"][:10])
        if k in self.fd:
            fd=self.fd[k]
            if fd["date"]!=ref["dateutc"][:10]:raise ValueError("Football-Data date")
            v["fd"]=fd_ref(fd)
            fields["team"]=fd_differences(item,fd,k[0]==364)
        if k in self.cross:
            if self.cross[k]["match_date"]!=ref["dateutc"][:10]:raise ValueError("StatsBomb date")
            v["sb"]=sb_ref(self.cross[k],item)
        if k in self.ma:
            ma=self.ma[k]
            v["mart"]=ma_ref(ma,k)
            fields["reverse"]=ma["reverse"]
            targets=dict(mart=cup.sheet_mart(ma,home,away))
            if k in self.fj18:
                refcup=self.fj18[k]
                v["fjel"]=fj_ref(refcup)
                targets.update(fjel=cup.sheet_fjel(refcup),open=cup.sheet_open(op))
            fields["sheets"]=compare(teams,item,targets)
        fields["ref"]={source:rest(item,**args)for source,args in v.items()}
        return fields

    def process(self,item,compare,version):
        key=item["key"]
        result=status(item)
        if item["kind"]=="wy":
            k=self.by_id[key]
            fixture=self.wy[k]
            result["comp"]=k[0]
            result["people"]=wy_people(item,fixture)
            result.update(self.comparisons(item,k,compare,[self.names[n]for n in k[1:]]))
        else:
            fixture=self.s[key]
            result["comp"]=fixture["competition"]["competition_id"]
            result["season"]=fixture["season"]["season_id"]
            result["ref"]={"sb":rest(item,**sb_ref(fixture,item))}
            teams=[fixture[s+"_team"][s+"_team_name"]for s in ("home","away")]
            if key in self.back:
                k=self.back[key]
                result.update(self.comparisons(item,k,compare,teams))
                result["crossed"]=crossed(item,runner.load_row("wy",self.wy[k]["wyId"],version))
            if key in self.fj:
                f=self.fj[key]
                result["year"]=f["year"]
                result["ref"]["fjel"]=rest(item,**fj_ref(f))
                result["shirt"]=cup.number_test(item,f)
                result["roster"]=start(f,fixture)
                if "sheets"not in result:
                    result["sheets"]=compare(teams,item,dict(fjel=cup.sheet_fjel(f)))
        return result


def run(kinds):
    revision=signature()
    version=runner.signature()
    src=Inputs()
    t=time.monotonic()
    with cup.comparator()as compare:
        for kind in kinds:
            for i,key in enumerate(sorted(src.by_id if kind=="wy"else src.s),1):
                row=runner.load_row(kind,key,version)
                out=src.process(row,compare,version)
                save(OUT/TAG/kind/(str(key)+".json"),dict(key=key,kind=kind,revision=revision,**out))
                if i%500==0 or i==runner.SIZES[kind]:
                    print(kind,i,round(time.monotonic()-t,1),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--kind",choices=runner.KINDS,nargs="+",default=runner.KINDS)
    run(cli.parse_args().kind)

