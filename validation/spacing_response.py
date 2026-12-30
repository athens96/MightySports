"""Paired consequences of filtering a spacing alert and diagnostics at that exact timestamp."""
from __future__ import annotations

from collections import Counter,defaultdict
from pathlib import Path

from common import OUT,HERE,guard,load,save,file_hash
import spacing_input as inp
from spacing_input import require
import spacing_rules as rules
import spacing_score as scoring
import gs_board as board

TAG="spacing-response"
REPORT=OUT/TAG/"all.json"
DIAGNOSTICS=("B","S","X","SX")
REFERENCE={"Y":"true","N":"false","U":"open"}
COLORS={"Y":"Alert","N":"Normal","U":"Held"}
STEPS=len(inp.STEPS)
BASE=("app","now")


def version():
    marker=guard(TAG,[Path(__file__),HERE/"ALERT_REVIEW.md",HERE/"spacing_score.py",
        HERE/"spacing_input.py",HERE/"spacing_rules.py",HERE/"gs_board.py",HERE/"gs_board.mjs"])
    return dict(code=marker,prior=file_hash(scoring.REPORT),engine=board.revision())


def distances(raw):
    for data in raw:
        for i in range(STEPS):
            for side in (0,1):
                values={}
                for label,source in (("ref",data["reference"]),*data["views"].items()):
                    n,depth,width=source[i][side]
                    values.update({label+"N":n,label+"Depth":depth,label+"Width":width})
                # Predictions here are H/A, not the two sides of the label frame.
                yield dict(**scoring.metadata(data),step=i,frame=inp.STEPS[i],side=side,
                           colour="HA"[side],**values)


def probes(r,rev):
    key,part,mode=r["key"],r["part"],r["mode"]
    clock=board.source.ticks(board.app.MODES[mode])
    keep=[i for i,(j,_)in enumerate(clock) if j in inp.STEPS]
    require([clock[i][0]for i in keep]==list(inp.STEPS),"paired frame indices")
    source=board.read(mode,key,part,"video",rev)
    left=r["orientation"]["audit"]
    # App output in board files was ordered in post-clip ground-truth orientation.
    require(left in ("H","A"),"audit colours")
    for side in (0,1):
        k=side if left=="H" else 1-side
        for j,i in enumerate(keep):
            require(inp.condition(source["V"][i][side])==r["views"]["app"][j][k],"baseline reproduction")
        for metric in inp.METRICS:
            row={}
            for arm in board.ARMS:
                row[arm]="".join(rules.decision(inp.condition(source[arm][i][side]),metric)for i in keep)
            require(row["V"]==rules.codes(r,metric,"app","audit",side),"audit decisions")
            yield dict(**scoring.metadata(r),team=side,metric=metric,**row)


def exposed(pair,team,identity,link):
    """S and SX are recorded in reference-side order. V, B and X still use predicted colours."""
    if link=="audit":
        shift=0
        other=False
    elif identity["early"] is None:
        shift=STEPS
        other=False
    else:
        shift=identity["at"]+1
        other=identity["early"]!=identity["audit"]
    return {arm:"U"*shift+pair[1-team if other and arm in ("V","B","X") else team][arm][shift:]
            for arm in board.ARMS}


def alarms(signal,scenes):
    return {i for i,v in enumerate(signal)if v=="Y" and
            (not i or signal[i-1]!="Y" or scenes[i-1]!=scenes[i])}


def difference(ref,a,b,scenes,diagnostic):
    require(a==diagnostic["V"] and all(len(z)==len(ref)for z in (a,b,scenes,*diagnostic.values())),
            "same baseline and scope")
    before=alarms(a,scenes)
    after=alarms(b,scenes)
    q={}
    for tag,name in REFERENCE.items():
        old={i for i in before if ref[i]==tag}
        new={i for i in after if ref[i]==tag}
        q.update({name+"Base":len(old),name+"Shared":len(old&new),name+"Extra":len(new-old),
                  name+"Normal":sum(b[i]=="N" for i in old),name+"Held":sum(b[i]=="U"for i in old),
                  name+"Continued":sum(b[i]=="Y" and i not in new for i in old)})
        if tag!="N":
            continue
        for arm in DIAGNOSTICS:
            c=Counter(diagnostic[arm][i]for i in old)
            for state,label in COLORS.items():
                q[arm+label]=c[state]
    for flavor in ("found","started"):
        mask=Counter()
        for first,last in rules.ends(ref):
            hits=(any(first<=i<=last for i in start)for start in (before,after)) if flavor=="started" else (
                 "Y"in path[first:last+1]for path in (a,b))
            l,r=hits
            mask["Both"if l and r else "OnlyBase"if l else "OnlyNext"if r else "Neither"]+=1
        for label in ("Both","OnlyBase","OnlyNext","Neither"):
            q[flavor+label]=mask[label]
    check(q)
    return q


def check(q):
    for k in REFERENCE.values():
        require(q[k+"Base"]==sum(q[k+term] for term in ("Normal","Held","Shared","Continued")),
                "partition at opening")
    for label in DIAGNOSTICS:
        require(sum(q[label+k]for k in COLORS.values())==q["falseBase"],"opening views")
    require(all(type(n)is int and n>=0 for n in q.values()),"nonnegative counts")
    require(sum(q["found"+k] for k in ("Both","OnlyBase","OnlyNext","Neither"))==
            sum(q["started"+k] for k in ("Both","OnlyBase","OnlyNext","Neither")),"same episodes")
    return q


def align(q,baseline,selected):
    for name in REFERENCE.values():
        require(q[name+"Base"]==baseline[name+"Start"] and
                q[name+"Shared"]+q[name+"Extra"]==selected[name+"Start"],"preserved starts")
    for label,key in (("found","found"),("started","initiated")):
        both=q[label+"Both"]
        require(both+q[label+"OnlyBase"]==baseline[key] and
                both+q[label+"OnlyNext"]==selected[key] and
                sum(q[label+k]for k in ("Both","OnlyBase","OnlyNext","Neither"))==
                baseline["episodes"]==selected["episodes"],"episode counts")
    return check(q)


COLUMNS=("mode","metric","arm","link","gate")


def key_for(r):
    return tuple(r[k]for k in COLUMNS)


def review(data,probe_table):
    by_id=defaultdict(dict)
    for p in probe_table:
        k=(p["key"],p["mode"],p["metric"])
        require(p["team"]not in by_id[k],"unique diagnostic")
        by_id[k][p["team"]]=p
    require(len(probe_table)==4*len(data["charts"]),"two teams two goals")
    groups=scoring.cohorts(data["charts"])
    cluster=defaultdict(Counter)
    for c in data["charts"]:
        included=[g for g in groups if scoring.fits(g,c)]
        for metric,arm,link in scoring.PREDICTIONS:
            actual=c["paths"]["/".join((metric,arm,link))]
            original=c["paths"]["/".join((metric,"app",link))]
            inputs=by_id[c["key"],c["mode"],metric]
            require(set(inputs)=={0,1},"both teams present")
            for side,(ref,now,hold) in enumerate(actual):
                require(ref==original[side][0],"same reference")
                diag=exposed(inputs,side,c["orientation"],link)
                for gate,path in zip(scoring.GATES,(now,hold),strict=True):
                    delta=difference(ref,original[side][1],path,c["scenes"],diag)
                    key=(c["mode"],metric,arm,link,gate)
                    for scope in included:
                        cluster[key,scope].update(delta)
    rows=[]
    for g in data["groups"]:
        meta={k:g[k]for k in ("scope",*COLUMNS)}
        rows.append(dict(**meta,**cluster[key_for(g),g["scope"]]))
    return validate(data,rows)


def validate(data,rows):
    refs={(key_for(g),g["scope"]):g for g in data["groups"]}
    require(len(rows)==len(refs),"matched response panels")
    seen=set()
    for g in rows:
        mode,metric,arm,link,gate=key_for(g)
        scope=g["scope"]
        key=key_for(g),scope
        require(key not in seen and key in refs,"response key")
        seen.add(key)
        first=refs[(mode,metric,BASE[0],link,BASE[1]),scope]
        counts={k:v for k,v in g.items()if k not in (*COLUMNS,"scope")}
        align(counts,first,refs[key])
        if (arm,gate)==BASE:
            require(all(g[k+"Extra"]==g[k+"Continued"]==g[k+"Held"]==g[k+"Normal"]==0
                        for k in REFERENCE.values()),"base identity")
    return rows


def dump(data):
    stamp=version()
    source=list(scoring.read())
    verification=[row for x in source for row in probes(x,stamp["engine"])]
    rows=review(data,verification)
    require(stamp==version(),"review changed")
    save(REPORT,dict(stamp=stamp,rows=rows,probes=verification))
    return rows


def collect(data):
    table=load(REPORT)
    require(table["stamp"]==version(),"paired analysis provenance")
    require(review(data,table["probes"])==table["rows"],"paired recalculation")
    return dict(rows=table["rows"],probes=table["probes"])


def csv_files(result):
    cells=list(distances(scoring.read()))
    require(len(cells)==39360,"both modes and both teams")
    return {"spacing-distances.csv":cells,"spacing-stages.csv":result["probes"],
            "spacing-responses.csv":result["rows"]}


if __name__=="__main__":
    source=scoring.collect()
    rows=dump(source)
    for row in rows:
        if row["scope"]=="test" and row["metric"]=="depth" and row["link"]=="early" and row["mode"]=="standard":
            print(row)
    print({k:len(r)for k,r in csv_files(collect(source)).items()})

