"""After-the-fact diagnostics. No replacement for a missing scorer or goal."""
from collections import Counter, defaultdict

from common import HERE, OUT, load, save, guard
import fixture_cup as cup
from fixture_profile import wyscout
from fixture_sources import ordered, SB
import fixture_run as runner
from score_fixture import Inputs, of_ref, wy_ref, winner, signature

TAG="wire-diagnostics"
LIMITS=(1,2,3,5,10,None)


def revision():
    return guard(TAG,[HERE/p for p in ("WIRE_DIAG.md","fixture_diag.py","score_fixture.py","fixture_cup.py",
                                     "fixture_profile.py","fixture_run.py","fixture_events.py","fixture_sources.py")])


def missed(been,shots,limit):
    """One touch credited at most once. Earlier of two unreachable candidates leaves first."""
    x,y=sorted(been),sorted(shots)
    if limit is None:return max(0,len(y)-len(x))
    i=j=pairs=0
    while i<len(x)and j<len(y):
        if x[i]+limit<y[j]:i+=1
        elif y[j]+limit<x[i]:j+=1
        else:
            pairs+=1
            i+=1
            j+=1
    return len(y)-pairs


def keeper(src,version):
    tables={str(m):Counter()for m in LIMITS}
    self_check=Counter()
    n=0
    for gid,series in wyscout():
        key=src.by_id[gid]
        q=src.wy[key]
        events=runner.load_row("wy",gid,version)
        sides={p["teamId"]:s for p,s in zip(ordered(q),"HA")}
        goals=defaultdict(list)
        saved=defaultdict(list)
        ref=of_ref(src.of[key])["expected"]
        official=wy_ref(q)
        winner_pair=official["expected"]if official["pk"]is None else official["pk"]
        self_check["contradiction"]+=int(winner(winner_pair)!=official["win"])
        self_check["sidesAgree"]+=int(ref==official["expected"])
        for event in events["special"]:
            name=event["type"]
            if name not in ("goal","own"):continue
            active=cup.flip(event["team"])if name=="own"else event["team"]
            goals[(active,event["period"])].append(event["sec"])
        for e in series:
            if e["matchPeriod"]=="P"or e["eventId"]!=9 or not any(t["id"]==101 for t in e["tags"]):continue
            period={"1H":1,"2H":2,"E1":3,"E2":4}[e["matchPeriod"]]
            saved[(cup.flip(sides[e["teamId"]]),period)].append(e["eventSec"])
        base=events["known"]
        assert [sum(len(v)for k,v in goals.items()if k[0]==s)for s in "HA"]==base
        assert sum(len(v)for v in saved.values())==events["diagnostic"].get("goalAgainst",0)
        for lag in LIMITS:
            d=tables[str(lag)]
            diff=[0,0]
            for k,instants in saved.items():
                diff["HA".index(k[0])]+=missed(goals[k],instants,lag)
            changed=[a+b for a,b in zip(base,diff)]
            d.update(games=1,flagged=int(bool(sum(diff))),add=sum(diff),old=int(base==ref),new=int(changed==ref),
                    recover=int(base!=ref and changed==ref),breaks=int(base==ref and changed!=ref))
        n+=1
    assert n==1941
    for q in tables.values():assert q["new"]==q["old"]+q["recover"]-q["breaks"]
    return dict(limits=tables,meta=self_check)


def at(t,a):
    return t[0]==a["period"] and abs(t[1]-a["m"])<=1


def wc(src,version):
    observed=Counter()
    book=Counter()
    for gid,ref in src.fj.items():
        if ref["year"]<1970:
            if ref["appear"]:raise ValueError("unexpected early appearance")
            observed["early"]+=1
            continue
        q=runner.load_row("sb",gid,version)
        sides=cup.fj_sides(ref)
        entries=list(cup.by_number(q))
        for case in ref["cards"]:
            if case["sending_off"]!="1":continue
            side=sides[case["team_name"]]
            num=case["shirt_number"]
            kind="second"if case["second_yellow_card"]=="1"else "direct"
            book[kind]+=1
            time=cup.fj_stamp(case)
            same=[r for r in entries if (r["team"],r["number"])==(side,num)]
            cautions=sorted([v for v in same if v["type"]=="yellow"],key=lambda v:(v["period"],v["sec"]))
            sending=[v for v in same if v["type"]=="red"]
            book[kind+"Identity"]+=int(bool(sending))
            book[kind+"First"]+=int(bool(cautions)and at(time,cautions[0]))
            book[kind+"Send"]+=int(any(at(time,v)for v in sending))
        observed["used"]+=1
        raw={(sides[p["team_name"]],p["shirt_number"])for p in ref["appear"]}
        added={(sides[p["team_name"]],p["shirt_number"])for p in ref["subs"]if p["coming_on"]=="1"}
        union=raw|added
        observed["additional"]+=len(union-raw)
        observed["union"]+=len(union)
        home=src.s[gid]["home_team"]["home_team_id"]
        actual={("H" if r["team"]["id"]==home else "A",str(p["jersey_number"]))
                for r in load(SB/f"events/{gid}.json")if r["type"]["name"]=="Starting XI" for p in r["tactics"]["lineup"]}
        actual.update((t["team"],t["number"])for t in entries if t["type"]=="in")
        observed["recovered"]+=len((union-raw)&actual)
        observed["overlap"]+=len(actual&union)
        observed["existing"]+=len(actual)
    return dict(appear=observed,booking=book)


def numbers(src):
    total=Counter()
    for gid in src.s:
        seen=set()
        for team in load(SB/f"lineups/{gid}.json"):
            rows=team["lineup"]
            c=Counter(p["jersey_number"]for p in rows)
            categories=set()
            for p in rows:
                k=p["jersey_number"]
                total["total"]+=1
                if not (1<=k<=999):
                    tag="range"
                elif c[k]!=1:
                    tag="dup"
                elif not 0<len(p["player_name"])<=80:
                    tag="name"
                else:continue
                total[tag]+=1
                categories.add(tag)
            if max(c.values(),default=0)>1:
                categories.add("collisions")
            for tag in categories:total[tag+"Teams"]+=1
            seen.update(categories)
        for tag in seen:total[tag+"Games"]+=1
    return total


def main():
    src=Inputs()
    sig=revision()
    ref=signature()
    version=runner.signature()
    facts=keeper(src,version)
    result=dict(revision=sig,scoring=ref,**facts,**wc(src,version),numbers=numbers(src))
    save(OUT/TAG/"results.json",result)
    print(result,flush=True)


if __name__=="__main__":main()

