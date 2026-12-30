"""Descriptive, one-to-one overlap between live style leads and the supplier's phases."""
from __future__ import annotations
from bisect import bisect_right
from collections import Counter
import csv
from itertools import groupby
import math

from common import HERE,OUT,CACHE,load,save,file_hash,guard
from feeds import SKILL,BASE,games,source
from playback import path
from matchers import grouped,rate
import score_style

TAG="phase-overlap"
ARMS=("seen","all")
KINDS=("counter","direct","low","mid","high")
TIMINGS=("inside","plus3","plus6","sustained","ties","opposite","late")
EXPECT={"create":"medium_block","build_up":"high_block","finish":"low_block","set_play":"defending_set_play",
        "chaotic":"chaotic","quick_break":"defending_quick_break","transition":"defending_transition","direct":"defending_direct"}
LINK={"quick_break":"counter","transition":"counter","direct":"direct","low_block":"low","medium_block":"mid","high_block":"high"}
OTHER={"H":"A","A":"H"}


def labels(key,meta):
    rows=[]
    name=SKILL/f"{key}_phases_of_play.csv"
    assert file_hash(name)==load(OUT/f"shapes/{key}.json")["hash"]
    with name.open(encoding="utf-8-sig",newline="")as reader:
        for r in csv.DictReader(reader):
            i=int(r["index"]);period=int(r["period"])
            a=int(r["frame_start"]);b=int(r["frame_end"])
            assert r["match_id"]==key and a<b and period in (1,2)
            assert not rows or(a>=rows[-1]["end"]and period>=rows[-1]["scene"])
            side=meta["sides"][r["team_in_possession_id"]]
            phase=r["team_in_possession_phase_type"]
            defense=r["team_out_of_possession_phase_type"]
            assert EXPECT[phase]==defense
            region=phase if phase in LINK else defense
            kind=LINK.get(region)
            team=side if region==phase else OTHER[side]
            rows.append(dict(index=i,scene=period,start=a,end=b,side=team,owner=side,phase=phase,kind=kind))
    assert len(rows)==len({v["index"]for v in rows})
    return rows


def trace(key,arm):
    doc=load(CACHE/score_style.TAG/f"{key}-{arm}.json")
    assert doc["observed"]==(arm=="seen")and doc["key"]==key
    score_style.validate(doc)
    assert doc["version"]==dict(engine=file_hash(OUT/"coordinate-implementation.json"),
              runner=file_hash(HERE/"style_clock.mjs"),events=file_hash(path(key,10,arm=="seen")),
              playback=file_hash(HERE/"playback.py"),adapter=file_hash(HERE/"style_clock.py"),
              source=file_hash(BASE/f"{key}.npz"))
    return doc


def episodes(grid,*,ties=False):
    out=[];active={}
    for scene,t,home,away in grid:
        stamp=t*10
        for side,entry in (("H",home),("A",away)):
            if not ties and len(entry[3])!=1:
                continue
            for kind in entry[3]:
                k=side,kind
                current=active.get(k)
                if current is None or(current["scene"],current["last"]+10)!=(scene,stamp):
                    current=dict(kind=kind,side=side,scene=scene,t=stamp,last=stamp,score=entry[2],tied=len(entry[3])>1)
                    active[k]=current
                    out.append(current)
                else:
                    current["last"]=stamp
    return out


def pairing(shown,refs,slack=0):
    def delay(p,r):
        tick=p["t"]
        if (tick<r["start"]or tick>=r["end"]and (not slack or tick>r["end"]+slack)):
            return math.inf
        return max(0,tick-r["end"]+1)*1_000_000+tick-r["start"]
    return grouped(shown,refs,("scene","side","kind"),delay)


def context(displays,phases,menu):
    left=[r["start"]for r in phases]
    table={k:Counter()for k in menu}
    for e in displays:
        i=bisect_right(left,e["t"])-1
        role="gap"
        if i>=0 and phases[i]["scene"]==e["scene"]and e["t"]<phases[i]["end"]:
            r=phases[i]
            role="attack."+r["phase"]if r["owner"]==e["side"]else"defend."+EXPECT[r["phase"]]
        table[e["kind"]][role]+=1
    assert sum(sum(row.values())for row in table.values())==len(displays)
    return table


def overlap(kind,refs,calls,tied,limits):
    refs=[r for r in refs if r["kind"]==kind]
    primary=[c for c in calls if c["kind"]==kind]
    def later(e):
        a,b=limits[e["scene"]]
        return dict(e,t=a+(e["t"]-a+600)%(b+10-a))
    variants=dict(inside=(primary,0),plus3=(primary,30),plus6=(primary,60),
             sustained=([dict(c,t=c["t"]+10)for c in primary if c["last"]>c["t"]],0),
             ties=([c for c in tied if c["kind"]==kind],0),
             opposite=([dict(c,side=OTHER[c["side"]])for c in primary],0),
             late=([later(c)for c in primary],0))
    stats={}
    cases=[dict(index=r["index"],phase=r["phase"],scene=r["scene"],side=r["side"],start=r["start"],end=r["end"])for r in refs]
    for mode,(shown,slack)in variants.items():
        matches=pairing(shown,refs,slack)
        stats[mode]=rate(shown,refs,matches)
        for i,j in matches:
            r=refs[j];p=shown[i]
            assert p["scene"]==r["scene"]and p["side"]==r["side"]
            cases[j][mode]=p["t"]
            if mode=="inside":
                cases[j]["through"]=p["last"]
                cases[j]["score"]=p["score"]
    assert stats["inside"]["tp"]<=stats["plus3"]["tp"]<=stats["plus6"]["tp"]
    counts=Counter()
    for q in cases:
        ceil=(q["start"]+9)//10*10
        a,b=limits[q["scene"]]
        counts["sampled"]+=int(max(a,ceil)<q["end"]and max(a,ceil)<=b)
        counts["new3"]+=int("plus3"in q and "inside"not in q)
        counts["lost3"]+=int("inside"in q and "plus3"not in q)
        counts["late3"]+=int(q.get("plus3",-1)>=q["end"])
    assert stats["inside"]["tp"]<=counts["sampled"]<=len(refs)
    return dict(stats=stats,phases=cases,conditions=dict(counts))


def analyse(key):
    meta=load(BASE/f"{key}.json")
    rows=labels(key,meta)
    arms={}
    times=None
    for arm in ARMS:
        doc=trace(key,arm)
        grid=doc["frames"]
        local=[(r[0],r[1])for r in grid]
        assert times is None or times==local
        times=local
        limits={}
        for half,group in groupby(grid,key=lambda r:r[0]):
            ticks=[r[1]*10 for r in group]
            assert ticks==list(range(ticks[0],ticks[-1]+10,10))
            limits[half]=ticks[0],ticks[-1]
        shown=episodes(grid);ties=episodes(grid,ties=True)
        output={k:overlap(k,rows,shown,ties,limits)for k in KINDS}
        arms[arm]=dict(matrix=context(shown,rows,doc["menu"]),results=output,
                       n=len(shown),seconds=sum((c["last"]-c["t"])//10+1 for c in shown))
    return dict(key=key,title=meta["title"],types=dict(Counter(r["phase"]for r in rows)),intervals=len(rows),arms=arms)


def main():
    guard(TAG,[HERE/"phase_overlap.py",HERE/"PHASES.md",HERE/"matchers.py",HERE/"score_style.py",HERE/"style_clock.mjs"])
    for k in games():
        if source(k)=="skill":
            data=analyse(k)
            save(OUT/TAG/(k+".json"),data)
            print(k,data["intervals"],data["arms"]["seen"]["n"],flush=True)


if __name__=="__main__":
    main()
