"""Dashboard and independent table populations for the 25 Hz replay checks."""
from __future__ import annotations

from collections import Counter
import field_hist as complete

from field_play import require, SPEEDS, HALVES, keys
import field_metrics as m
import field_score as s

TAG=s.TAG
FILES=("playback-clock","playback-positions","playback-steps","playback-pairs","playback-proximity","playback-example")


def combine(records,columns=None):
    counts=Counter()
    for q in records:
        if columns is not None:
            require(set(q)==set(columns),"inconsistent count fields")
        counts.update(q)
    return dict(counts)


def fold(samples,speed):
    items=[doc for doc,bins in samples]
    require(items and all(q["hz"]==speed for q in items),"frequency selection")
    clock=combine([q["clock"]for q in items])
    clock["probes"]=sum(r["probes"]for r in items)
    require(all(r["controls"]==264 for r in items),"timing boundary")
    stats=combine([r["checks"]for r in items])
    placement={}
    paired={}
    nearby={}
    corrected={}
    activity={}
    for kind in m.TARGETS:
        placement[kind]={}
        for scope in m.SCOPES:
            group={}
            for arm in m.ARMS:
                values=combine([d["placement"][kind][scope][arm]for d in items],m.COUNTS)
                key=s.holder_key(kind,scope,arm)
                bins=complete.combine(z[key]for _,z in samples)
                group[arm]=complete.result(values,bins)
            placement[kind][scope]=group
        paired[kind]={}
        for how in s.SUBSETS:
            defs={}
            for left,right in m.PAIRS:
                name=left+"-"+right
                defs[name]=m.comparison(combine((d["paired"][kind][how][name]for d in items),m.BINS))
            paired[kind][how]=defs
        activity[kind]={arm:m.continuous(combine((d["activity"][kind][arm]for d in items),m.JUMPS))for arm in m.ARMS}
        corrected[kind]=m.comparison(combine([q["corrected"][kind]for q in items]))
        a=placement[kind]["between"]
        require(a["linear"]["shown"]==a["fixed"]["shown"] and
                corrected[kind]["n"]<=a["fixed"]["covered"],"unchanged reporting")
        if speed==5:
            require(a["linear"]==a["fixed"] and corrected[kind]["changed"]==0,"negative control")
    for how in s.AMOUNTS:
        nearby[how]={arm:m.agreement(combine([d["nearby"][arm][how]for d in items]))for arm in m.ARMS}
    return dict(hz=speed,games=len(set(r["key"]for r in items)),periods=len(samples),clock=clock,checks=stats,
                placement=placement,paired=paired,activity=activity,nearby=nearby,corrected=corrected)


def collect():
    rev=s.version()
    group=keys()
    sets={"all":group,"dfl":group[1:],**{k:[k]for k in group}}
    require(group[0]=="M3","Metrica separate")
    reports={k:{}for k in sets}
    examples={}
    titles={}
    for hz in SPEEDS:
        all_results={}
        for key in group:
            data=[s.read(key,hz,h,rev)for h in HALVES]
            all_results[key]=data
            for index,(d,_)in enumerate(data,1):
                require(d["key"]==key and d["half"]==index and d["hz"]==hz,"replay edition")
                titles[key]=d["title"]
                case=examples.setdefault((key,index),{})
                case[str(hz)]=d["example"]
        for name,keepers in sets.items():
            batches=[item for key in keepers for item in all_results[key]]
            reports[name][str(hz)]=fold(batches,hz)
        del all_results
        r=reports["all"][str(hz)]
        require(r["clock"]["frames"]==1146405 and r["clock"]["probes"]==528,"full 8-game clock and seeks")
    cases=[]
    for (k,h),c in examples.items():
        a,b=c["5"],c["10"]
        require(all(a[q]==b[q]for q in ("index","stamp","angle","second")) and
                a["index"]>=s.RADIUS and all(not v["window"][s.RADIUS]["observed"]for v in (a,b)),
                "same episode without observation")
        cases.append(dict(key=k,half=h,time=a["second"],stamp=a["stamp"],angle=a["angle"],
                          windows={str(n):c[str(n)]["window"]for n in SPEEDS}))
    require(len(cases)==16,"two periods per game")
    return dict(series=reports,cases=cases,teams=titles,arms=list(m.ARMS),pairs=list(m.PAIRS))


def csv_files(d):
    output={k+".csv":[]for k in FILES}
    clock,placement,steps,pairs,near,cases=output.values()
    for group,by in d["series"].items():
        for hz,q in by.items():
            meta=dict(selection=group,hz=int(hz),games=q["games"],periods=q["periods"])
            for kind in m.TARGETS:
                label=dict(meta,kind=kind)
                clock.append(dict(**label,**q["clock"],**{"border_"+k:v for k,v in q["corrected"][kind].items()}))
                for scope,g in q["placement"][kind].items():
                    placement.extend(dict(**label,scope=scope,method=name,**v)for name,v in g.items())
                for arm,row in q["activity"][kind].items():
                    steps.append(dict(**label,method=arm,**row))
                for how,row in q["paired"][kind].items():
                    for name,item in row.items():
                        left,right=name.split("-")
                        pairs.append(dict(**label,scope=how,method=left,against=right,**item))
            for how,table in q["nearby"].items():
                near.extend(dict(**meta,scope=how,method=method,**row)for method,row in table.items())
    for e in d["cases"]:
        for hz,table in e["windows"].items():
            for u in table:
                row=dict(game=e["key"],half=e["half"],seconds=e["time"],source=e["stamp"],angle=e["angle"],
                         hz=int(hz),offsetMS=u["tick"]*40,input=int(u["observed"]),reference=int(u["inside"]))
                for arm,shift in zip(m.ARMS,u["errors"],strict=True):
                    row[arm+"Xmm"],row[arm+"Ymm"]=shift or (None,None)
                cases.append(row)
    require([len(g)for g in output.values()]==[40,1680,280,800,420,800],"motion CSV populations")
    return output


if __name__=="__main__":
    result=collect()
    print(result["series"]["all"]["10"]["clock"])
    for k,v in csv_files(result).items():
        print(k,len(v))
