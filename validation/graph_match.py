"""Match two independently recorded World Cup event files without using positions or outcomes."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import time

from common import HERE, OUT, CACHE, load, save, guard, file_hash
from samba_source import require
import graph_tables as table
import fifa_reference as tournament

TAG="response-clocks-paired"
KINDS=("corner","shot","free_kick","penalty","foul_explicit")
SCOPES=("regular","throughExtra")


@dataclass(frozen=True)
class Test:
    window:int = 2000
    offset:int = 0
    kickoff:bool = False
    team:bool = True


@dataclass(frozen=True)
class Event:
    key:str
    period:int
    ms:int
    side:int|None
    early:int|None = None


METHODS={"main":Test(),"narrow":Test(500),"wide":Test(5000),"start":Test(kickoff=True),
         "shift":Test(offset=15000),"either":Test(team=False)}


def version():
    return guard(TAG,[HERE/n for n in ("GRAPH_MATCH.md","graph_match.py","graph_tables.py",
            "fifa_reference.py","samba_source.py","common.py")])


def path(g):
    return CACHE/TAG/(str(g)+".json")


def receipt(g):
    return OUT/TAG/(str(g)+".json")


def pairings():
    official=tournament.fixtures(2022)
    known={tuple(q["labels"]):q for q in official.values()}
    supplied=table.read()["groups"]
    require(len(supplied)==len(known)==64 and set(known)=={tuple(q["teams"])for q in supplied},
            "the same ordered opponents once")
    return [(a,known[tuple(a["teams"])])for a in supplied]


def source_paths(row):
    return tournament.sb_path(row["id"],"events")


def identity(game,ref,rev):
    return dict(game=game["game"],reference=ref["id"],implementation=rev,
        schedule=file_hash(tournament.BASE/"matches"/"43"/"106.json"),
        graph=file_hash(table.TARGET),events=file_hash(source_paths(ref)))


def event_kinds(e):
    t=e["type"]["name"]
    action=e.get("pass",{})if t=="Pass"else e.get("shot",{})if t=="Shot"else {}
    origin=action.get("type",{}).get("name")
    if t=="Foul Won":yield "foul_explicit"
    if t=="Shot":
        yield "shot"
        if origin=="Penalty":yield "penalty"
    if origin=="Corner":yield "corner"
    if origin=="Free Kick":yield "free_kick"


def recorded(ref,events):
    out={k:[]for k in KINDS}
    for e in events:
        if not 1<=e["period"]<=4:continue
        for tag in event_kinds(e):
            side=ref["codes"].index(e["team"]["id"])
            h,m,s=e["timestamp"].split(":")
            t=round(1000*(float(s)+60*int(m)+3600*int(h)))
            out[tag].append(Event(e["id"],e["period"],t,side))
    return out


def public(rows):
    out={k:[]for k in KINDS}
    for r in rows:
        k=r["kind"]
        if k not in KINDS:continue
        s=r["second"]
        out[k].append(Event(r["id"],r["period"],s*1000+500,r["team"]if r["marked"]else None,
                            round(1000*(s+r["offset"]))))
    return out


def link(left,right,mode):
    a={z.key:[]for z in left}
    b={z.key:[]for z in right}
    require(len(a)==len(left)and len(b)==len(right),"one event per id and category")
    for q in left:
        if mode.team and q.side is None:continue
        t=(q.early if mode.kickoff else q.ms)+mode.offset
        for w in right:
            if w.period!=q.period or (mode.team and w.side!=q.side):continue
            if abs(t-w.ms)<=mode.window:
                a[q.key].append((w,t-w.ms))
                b[w.key].append(q.key)
    pairs=[]
    for q in left:
        if len(a[q.key])!=1:continue
        w,ms=a[q.key][0]
        if len(b[w.key])==1:pairs.append((q.key,w.key,ms,q.side,w.side))
    no_team=sum(e.side is None for e in left)
    unanswered=sum(not a[q.key]and (not mode.team or q.side is not None)for q in left)
    not_seen=sum(not b[r.key]for r in right)
    known=sum(t is not None for l,r,ms,t,f in pairs)
    same=sum(t==f for l,r,ms,t,f in pairs)
    q=dict(source=len(left),reference=len(right),matched=len(pairs),known=known,same=same,
           missing=no_team,excluded=no_team if mode.team else 0,unanswered=unanswered,absent=not_seen,
           ambiguous=len(left)-len(pairs)-unanswered-(no_team if mode.team else 0),
           multiple=len(right)-len(pairs)-not_seen,ms=sum(abs(ms)for _,_,ms,_,_ in pairs),
           signed=sum(ms for _,_,ms,_,_ in pairs))
    require(q["ambiguous"]>=0 and q["multiple"]>=0 and (not mode.team or same==known==len(pairs)),
            "one-to-one counts")
    return q,pairs


def after_link(game,events,k,scope,pairs):
    require(k in KINDS,"frozen category")
    played={r["id"]:r for r in game["candidates"]}
    fixtures={e["id"]:e for e in events}
    nonempty={r["id"]for r in game["candidates"]if r["kind"]==k and r["period"]<=scope and r["frames"]}
    visible=sum(a in nonempty for a,_,_,_,_ in pairs)
    if k!="shot":return dict(withWindow=len(nonempty),alignedWindow=visible)
    goals={(r["period"],r["event"])for r in game["candidates"]if r["kind"]=="goal"and r["period"]<=scope}
    shots={(r["period"],r["event"])for r in game["candidates"]if r["kind"]=="shot"and r["period"]<=scope}
    require(goals<=shots,"no goal without an associated shot")
    official={e["id"]for e in events if 1<=e["period"]<=scope and e["type"]["name"]=="Shot"and
                       e["shot"]["outcome"]["name"]=="Goal"}
    counts=Counter()
    for a,b,ms,team,opponent in pairs:
        r=played[a]
        require(fixtures[b]["type"]["name"]=="Shot","comparison outcomes")
        yes=(r["period"],r["event"])in goals
        other=b in official
        counts.update(dict(offered=int(yes),annotated=int(other),same=int(yes and other),wrong=int(yes!=other)))
    return dict(withWindow=len(nonempty),alignedWindow=visible,publicGoals=len(goals),officialGoals=len(official),
        **{k:counts[k]for k in ("offered","annotated","same","wrong")})


def compare(game,ref):
    original=load(source_paths(ref))
    summary={}
    anchors=public(game["candidates"])
    refs=recorded(ref,original)
    connections={}
    for label,max_period in zip(SCOPES,(2,4),strict=True):
        summary[label]={}
        for k in KINDS:
            source=[r for r in anchors[k]if r.period<=max_period]
            targets=[r for r in refs[k]if r.period<=max_period]
            stats={}
            kept=None
            for method,setting in METHODS.items():
                z,pairs=link(source,targets,setting)
                if method=="main":kept=pairs
                stats[method]=z
            ready=after_link(game,original,k,max_period,kept)
            require(ready["alignedWindow"]<=ready["withWindow"]<=len(source),"window counts")
            summary[label][k]=dict(tests=stats,ready=ready)
            if label=="throughExtra":connections[k]=kept
            else:connections["base:"+k]=kept
    for k in KINDS:
        require([x for x in connections[k] if next(q for q in anchors[k]if q.key==x[0]).period<3]==
                connections.pop("base:"+k),"period isolation")
    return summary,connections


def read(game,ref,rev):
    mark=load(receipt(game["game"]))
    data=path(game["game"])
    require(mark["signature"]==identity(game,ref,rev)and file_hash(data)==mark["hash"],"score identity")
    return mark["summary"],load(data)


def run():
    started=time.monotonic()
    rev=version()
    for g,ref in pairings():
        k=g["game"]
        if not receipt(k).exists():
            stamp=identity(g,ref,rev)
            scores,connections=compare(g,ref)
            target=path(k)
            require(stamp==identity(g,ref,rev),"no changed input")
            save(target,connections)
            save(receipt(k),dict(signature=stamp,hash=file_hash(target),summary=scores))
        scores,pairs=read(g,ref,rev)
        print(k,ref["id"],[len(pairs[z])for z in KINDS],round(time.monotonic()-started,2),flush=True)
    require(version()==rev,"code stable")


if __name__=="__main__":
    run()

