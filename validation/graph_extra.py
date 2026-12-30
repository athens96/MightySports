"""Use per-period end events to separate penalty shootouts counted as period four."""
from __future__ import annotations

from collections import Counter
from zipfile import ZipFile

from common import HERE, OUT, load, save, guard, file_hash
import graph_match as match
import graph_tables as table
from samba_source import SOURCE,PIN,require

TAG="response-periods"


def version():
    return guard(TAG,[HERE/n for n in ("GRAPH_MATCH.md","GRAPH_EXTRA.md","graph_tables.py","graph_match.py",
                  "graph_extra.py","samba_source.py","fifa_reference.py","common.py")])


def target(item):
    return OUT/TAG/(str(item["game"])+".json")


def signature(g,ref,rev):
    return dict(code=rev,game=g["game"],id=ref["id"],events=file_hash(match.source_paths(ref)),
        checked=file_hash(match.receipt(g["game"])),pairs=file_hash(match.path(g["game"])),release=PIN)


def separate(arc,g):
    rows=table.csv(arc,g["game"],"events_flat")
    values=[(int(r["period"]),float(r["eventTime"]))for r in rows if r["gameEventType"]=="END"]
    end=dict(values)
    require(len(end)==len(values) and set(end)in ({1,2},{1,2,3,4}),"one end per period")
    before=[]
    after=[]
    for r in g["candidates"]:
        if r["time"]<=end[r["period"]]:before.append(r)
        else:after.append(r)
    kicks={q["event"]for q in after if q["kind"]=="penalty"}
    require(all(r["period"]==4 and r["frames"]==0 and r["event"]in kicks for r in after),
          "all after-period labels describe penalty kicks")
    return dict(g,candidates=before),after


def shootout(after,events,ref):
    kick=sorted([r for r in after if r["kind"]=="penalty"],key=lambda r:r["time"])
    goals={r["event"]for r in after if r["kind"]=="goal"}
    other=sorted([r for r in events if r["period"]==5 and r["type"]["name"]=="Shot"],key=lambda r:r["index"])
    require(all(r["shot"]["type"]["name"]=="Penalty" for r in other) and
            len({r["time"]for r in kick})==len(kick) and len({r["index"]for r in other})==len(other),
            "unambiguous kick order")
    other_goals={r["id"]for r in other if r["shot"]["outcome"]["name"]=="Goal"}
    team=score=joint=0
    for l,r in zip(kick,other):
        same=l["team"]==ref["codes"].index(r["team"]["id"])
        good=(l["event"]in goals)==(r["id"]in other_goals)
        team+=int(same)
        score+=int(good)
        joint+=int(good and same)
    return dict(labels=len(after),kicks=len(kick),shots=len(other),n=min(len(other),len(kick)),team=team,
                score=score,joint=joint,converted=len(goals),official=len(other_goals))


def exceptions(kept,events,connections):
    indexed={r["id"]:r for r in kept}
    goals={q["event"]for q in kept if q["kind"]=="goal"}
    shots={e["id"]:e for e in events if e["type"]["name"]=="Shot"}
    out=[]
    for a,b,delta,side,_ in connections["shot"]:
        item=indexed[a]
        event=shots[b]
        left=item["event"]in goals
        right=event["shot"]["outcome"]["name"]=="Goal"
        if left!=right:
            out.append(dict(period=item["period"],side=side,second=item["second"],alt=event["timestamp"],
                        goal=left,recorded=right,delta=delta))
    return out


def calculate(arc,g,ref,pre):
    passed,beyond=separate(arc,g)
    previous,links=match.read(g,ref,pre)
    scores,pairs=match.compare(passed,ref)
    require(previous["regular"]==scores["regular"],"unchanged 90 minute population")
    for k in match.KINDS:
        require(links[k]==[list(r)for r in pairs[k]],"same confirmed connections")
    events=load(match.source_paths(ref))
    penalties=shootout(beyond,events,ref)
    bad=exceptions(passed["candidates"],events,pairs)
    require(len(bad)==scores["throughExtra"]["shot"]["ready"]["wrong"],"every discrepancy")
    return dict(summary=scores,penalties=penalties,bad=bad,
                included=len(passed["candidates"]),missing=sum(not q["frames"]for q in passed["candidates"]))


def read(g,ref,rev):
    doc=load(target(g))
    require(doc["signature"]==signature(g,ref,rev)and
        doc["included"]+doc["penalties"]["labels"]==len(g["candidates"]),"period coverage")
    return doc


def run():
    rev=version()
    initial=match.version()
    require(file_hash(SOURCE)==PIN,"source edition")
    cases=Counter()
    with ZipFile(SOURCE)as arc:
        for game,ref in match.pairings():
            if not target(game).exists():
                sig=signature(game,ref,rev)
                result=calculate(arc,game,ref,initial)
                require(sig==signature(game,ref,rev),"changed data")
                save(target(game),dict(signature=sig,**result))
            doc=read(game,ref,rev)
            cases.update(doc["penalties"])
            if doc["bad"]:print(ref["id"],doc["bad"],flush=True)
    require(version()==rev,"period code")
    print(dict(cases),flush=True)


if __name__=="__main__":
    run()

