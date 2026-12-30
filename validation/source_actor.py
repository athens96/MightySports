"""Independent roster evidence and prior halves as controls on pass linkage."""
from __future__ import annotations

from collections import Counter,defaultdict
import math
import time
import unicodedata

from common import HERE,OUT,guard,save,load
from fixture_sources import WY,SB,wy_map,sb_pair,ordered,decoded
from fixture_profile import wyscout
import source_pass as src

TAG="source-actors"
ARMS=("main","prefix")
SLICES=("full","names","prior","both","end")


def revision():
    return guard(TAG,[HERE/p for p in ("source_actor.py","PASS_ACTORS.md","source_pass.py",
          "fixture_sources.py","fixture_events.py","fixture_profile.py","PASS_SOURCES.md")])


def unaccent(s):
    return "".join(v for v in unicodedata.normalize("NFKD",s or "").casefold()if v.isalnum())


def wy_aliases(rows):
    result={}
    for q in rows:
        first,middle,last,short=(decoded(q[k])for k in ("firstName","middleName","lastName","shortName"))
        result[q["wyId"]]=[first+" "+last,first+" "+middle+" "+last,last+" "+first,short]
    return result


def keymap(left,right):
    def invert(names):
        index=defaultdict(set)
        for subject,v in names.items():
            for entry in v:
                label=unaccent(entry)
                if len(label)>=4:index[label].add(subject)
        return index
    a,b=invert(left),invert(right)
    x,y=defaultdict(set),defaultdict(set)
    for k in a.keys()&b.keys():
        for i in a[k]:
            for j in b[k]:
                x[i].add(j)
                y[j].add(i)
    return {i:j for i in x for j in x[i]if len(x[i])==len(y[j])==1}


def name_pairs(aliases,fixture,teams,pair):
    keys={}
    for side,field,team in zip("HA",("home","away"),ordered(fixture)):
        lineup=team["formation"]
        pids=[p["playerId"]for t in ("lineup","bench")for p in lineup[t]]
        a={pid:aliases.get(pid,[])for pid in pids}
        roster=next(t["lineup"]for t in teams if t["team_id"]==pair[field+"_team"][field+"_team_id"])
        b={t["player_id"]:[t["player_name"],t.get("player_nickname")] for t in roster}
        for i,j in keymap(a,b).items():keys[side,i]=(side,j)
    return keys


def prior_pairs(combined):
    a,b=Counter(),Counter()
    for (i,j),n in combined.items():
        a[i]+=n
        b[j]+=n
    return {i:j for (i,j),n in combined.items() if min(a[i],b[j])>=4 and n*10>=9*max(a[i],b[j])}


def actors(mapping):
    rev=set(mapping.values())
    if len(rev)!=len(mapping):raise ValueError("not bijective")
    def test(i,j):
        return mapping[i]==j if i in mapping and j in rev else None
    return test


def event_test(a,b,c):
    if a.counter is None:
        c["unlabelled"]+=1
        return
    c["n"]+=1
    c["outcome"]+=int(a.success==b.success)
    c["wy"]+=int(a.counter)
    c["sb"]+=int(b.counter)
    c["both"]+=int(a.counter and b.counter)


def near(q,opposite):
    if not q.counter:return (0,0,0)
    return (1,int(any(abs(t-q.t)<=5. for t in opposite)),
            int(any(abs(t-q.t-60)<=5. for t in opposite)))


def measure(name_lookup,wy,sb,rows,pairs):
    previous=Counter()
    names=actors(name_lookup)
    base=Counter(links=len(name_lookup))
    totals={arm:dict(meta=Counter(),**{k:Counter()for k in SLICES})for arm in ARMS}
    for period in rows:
        p=period["period"]
        left={t.key:t for t in pairs["wy"][p]}
        right={t.key:t for t in pairs["sb"][p]}
        hist=actors(prior_pairs(previous))
        for arm in ARMS:
            stats=totals[arm]
            info=stats["meta"]
            s=period["scores"][arm]
            shift=period["lag"]if arm=="prefix"else 0.
            start=300 if arm=="prefix"else 0.
            nearbyA,nearbyB=defaultdict(list),defaultdict(list)
            for v in left.values():
                if v.counter and v.t>=start:nearbyA[v.team].append(v.t-shift)
            for v in right.values():
                if v.counter and v.t>=start:nearbyB[v.team].append(v.t+shift)
            for x,y in s["ids"]:
                u,v=left[x],right[y]
                assert u.team==v.team and min(u.t,v.t)>=start
                i,j=(u.team,wy[x]["playerId"]),(v.team,sb[y].get("player",{}).get("id"))
                same,old=names(i,j),hist(i,j)
                info["total"]+=1
                info["possible"]+=int(same is not None)
                info["same"]+=int(same is True)
                if p>1:
                    info["later"]+=1
                    info["hist"]+=int(old is not None)
                    info["past"]+=int(old is True)
                if same is not None and old is not None:
                    info["two"]+=1
                    info["conflict"]+=int(old!=same)
                if arm=="main" and i[1]and j[1]:previous[i,j]+=1
                event_test(u,v,stats["full"])
                if old:event_test(u,v,stats["prior"])
                if not same:continue
                if u.counter is not None:
                    for key,z,other in (("wy",u,nearbyB),("sb",v,nearbyA)):
                        for suffix,num in zip(("Eligible","Around","Shift"),near(z,other[z.team])):
                            info[key+suffix]+=num
                event_test(u,v,stats["names"])
                if old:event_test(u,v,stats["both"])
                if u.success and v.success and math.dist(u.end,v.end)<=5:event_test(u,v,stats["end"])
            assert len(s["ids"])==s["counts"]["pairs"]
    return dict(base=base,arms=totals)


def main():
    version=revision()
    join=src.version()
    aliases=wy_aliases(load(WY/"players.json"))
    shared=sb_pair()
    matches={q["wyId"]:(k,q)for k,q in wy_map().items()if k in shared}
    count=0
    start=time.monotonic()
    for ident,a in wyscout():
        if ident not in matches:continue
        key,meta=matches[ident]
        right=shared[key]
        gid=right["match_id"]
        b=load(SB/f"events/{gid}.json")
        cards=load(SB/f"lineups/{gid}.json")
        names=name_pairs(aliases,meta,cards,right)
        r=src.read(ident,join)
        assert gid==r["other"]
        data=measure(names,a,b,r["phases"],dict(wy=src.read_wy(a,meta),sb=src.read_sb(b,right)))
        count+=1
        save(OUT/TAG/f"{ident}.json",dict(key=ident,revision=version,competition=key[0],**data))
        if not count%20:print(count,round(time.monotonic()-start,1),flush=True)
    if count!=100:raise ValueError("paired fixture list")


if __name__=="__main__":main()

