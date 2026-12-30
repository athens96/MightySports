"""Public counts only. Keep subject records separate across anonymized games."""
from __future__ import annotations

from collections import Counter,defaultdict
from statistics import mean

from common import rates,ratio
import footpass_clock as clock
import footpass_score as score
import footpass_gap as hold
import successor as receiver
import successor_audit as audit

TAGS=tuple((m.TAG,1) for m in (clock,score,hold,receiver,audit))
MODELS=clock.MODELS
KINDS=clock.KINDS
PLAYER_FIELDS=("tp","pred","ref","shared","miss","extra","absError")
TOPICS=("clock","shirts","events","links","coincidence","players","thresholds","hold","gaps",
        "receivers","receiver-games","arrivals","stops")


def columns(rows,names):
    return clock.add({k:r[k] for k in names}for r in rows)


def sources(games):
    meta={}
    for tag in ("all",*clock.SPLITS):
        group=[g for g in games if tag=="all" or g["split"]==tag]
        meta[tag]=dict(games=len(group),players=clock.add(g["players"]for g in group),
                       reference=clock.add(h["reference"]for g in group for h in g["halves"].values()),
                       models={m:clock.add(h[m]for g in group for h in g["halves"].values()if m in h)
                               for m in MODELS})
    return meta


def timing(rows):
    seconds=clock.add(b["wait"]for b in rows)
    n=sum(seconds.values())
    return dict(meanFrames=ratio(sum(int(k)*n for k,n in seconds.items()),n),
                maxFrames=max([int(v)for v in seconds]or[0]),
                clocks=seconds)


def compare(rows):
    result={}
    for name in rows[0]:
        cases=[r[name]for r in rows]
        metrics={k:clock.add(c["counts"][k] for c in cases) for k in hold.TYPES}
        result[name]=dict(counts=metrics,barrier=clock.add(c["barrier"] for c in cases),
                          delta=clock.add(c["delta"]for c in cases),**timing(cases))
    return result


def group(games,waiting):
    halves=[h for g in games for h in g["halves"]]
    paired={k:clock.add(h["paired"][k]for h in halves)for k in (*KINDS,*score.SEQUENCES)}
    models={}
    for model in MODELS:
        parts=[h["models"][model] for h in halves]
        thresholds={}
        for k in score.SETTINGS:
            events={t:clock.add(g["events"][k][t] for g in parts)for t in KINDS}
            values=[rates(r["tp"],r["pred"],r["ref"])["f1"]for r in events.values()]
            thresholds[k]=dict(**clock.add(events.values()),macro=round(mean(v for v in values if v is not None),7),
                               scored=sum(v is not None for v in values))
        primary={t:clock.add(g["events"]["actor"][t] for g in parts)for t in KINDS}
        links={k:clock.add(g["chains"][k] for g in parts)for k in score.SEQUENCES}
        actors={}
        for kind in score.PLAYERS:
            totals=[q for g in games for q in g["players"][model][kind]]
            actors[kind]=dict(entities=len(totals),**columns(totals,PLAYER_FIELDS),
                              predicted=sum(r["pred"]>0 for r in totals),present=sum(r["ref"]>0 for r in totals))
        tests=compare([waiting[f'game_{g["game"]}_H{h["period"]}'][model]
                       for g in games for h in g["halves"]])
        clock.need(links["carry"]==tests["raw"]["counts"]["carry"],"chain totals")
        for key in ("tp","ref","pred"):
            clock.need(primary["pass"][key]==actors["passes"][key]
                       and links["carry"][key]==actors["links"][key]==actors["takes"][key],"player totals")
        models[model]=dict(events=primary,chains=links,thresholds=thresholds,players=actors,hold=tests)
    for i,m in enumerate(MODELS):
        for k,r in paired.items():
            q=models[m]["events"if k in KINDS else "chains"][k]
            clock.need(q["tp"]==r["both"]+r[("first","second")[i]] and q["ref"]==sum(r.values()),
                       "method intersection")
    return dict(matches=len(games),paired=paired,models=models)


def mates():
    trial=receiver.read()
    checked=audit.read()
    reordered=[dict(game=g["game"],**g["fields"]) for g in checked if g["fields"]["reopened"]]
    fields=clock.add({k:v for k,v in game["fields"].items() if k!="firstIndex"} for game in checked)
    stops={}
    for kind in ("carry","touch"):
        rows=defaultdict(Counter)
        for g in checked:
            for label,t in g["gains"][kind].items():
                rows[label].update(t)
        stops[kind]=[dict(label=k,**{n:r[n]for n in ("proposed","equal","wrong","failedPick","unknownPick")})
                     for k,r in sorted(rows.items(),key=lambda kv:(-kv[1]["proposed"],kv[0]))]
    coverage={}
    for m in receiver.OPTIONS:
        v=[g[m] for g in trial["games"]]
        coverage[m]=dict(total=len(v),any=sum(r["proposed"]>0 for r in v),
                         errors=sum(r["proposed"]>r["equal"] for r in v),
                         changed=sum(r["wrong"]>0 for r in v),failed=sum(r["failedPick"]>0 for r in v))
        base=next(row for row in trial["grid"] if row["mode"]==m and row["ms"]==3000 and row["cut"]=="main")
        clock.need(all(sum(r[k]for r in v)==base[k]for k in receiver.COLUMNS),"all match sum")
        if m=="carry":
            clock.need(fields["proposals"]==base["proposed"],"reference scope")
    return dict(grid=trial["grid"],checks=fields,reordered=reordered,stops=stops,coverage=coverage)


def collect():
    files=clock.read()
    summary=score.read()
    wait=hold.read()
    groups={"all":group(summary,wait["halves"])}
    views={}
    for game in summary:
        key=str(game["game"])
        groups[key]=group([game],wait["halves"])
        views[key]=game["players"]
    return dict(groups=groups,players=views,clocks=sources(files),files=files,waiting=wait["info"],
                methods=hold.settings(wait["info"]),receivers=mates())


def csv_files(pack):
    rows={k:[]for k in TOPICS}
    for game in pack["files"]:
        head={k:game[k]for k in ("split","game","frames","first","mid","next","last")}
        rows["shirts"].append(dict(**head,**game["players"]))
        for key,info in game["halves"].items():
            for name,counts in info.items():
                rows["clock"].append(dict(**head,period=clock.half(key)[1],origin=name,**counts))
    for group_id,task in pack["groups"].items():
        for kind,comp in task["paired"].items():
            rows["coincidence"].append(dict(scope=group_id,kind=kind,firstModel=MODELS[0],
                                             secondModel=MODELS[1],**comp))
        for model,part in task["models"].items():
            key=dict(scope=group_id,model=model)
            for kind,count in part["events"].items():
                rows["events"].append(dict(**key,kind=kind,**count))
            for label,metric in part["chains"].items():
                rows["links"].append(dict(**key,chain=label,**metric))
            for label,summary in part["thresholds"].items():
                rule=score.SETTINGS[label]
                rows["thresholds"].append(dict(**key,trial=label,**vars(rule),**summary))
            for method,report in part["hold"].items():
                span,cut,wait=pack["methods"][method]
                base=dict(**key,method=method,span=span,cut=cut,wait=int(wait))
                detail={k:report[k] for k in ("meanFrames","maxFrames")}
                rows["gaps"].append(dict(**base,**detail,**report["barrier"],**report["delta"]))
                for kind,cells in report["counts"].items():
                    rows["hold"].append(dict(**base,kind=kind,**cells))
    for game,data in pack["players"].items():
        for model,reports in data.items():
            for name,items in reports.items():
                rows["players"].extend(dict(game=game,model=model,measure=name,**r)for r in items)
    rows["receivers"]=pack["receivers"]["grid"]
    for g in receiver.read()["games"]:
        head={k:g[k]for k in ("game","year","competition","season")}
        rows["receiver-games"].extend(dict(**head,method=m,**g[m])for m in receiver.OPTIONS)
    rows["arrivals"]=[dict(game=row["game"],**row["fields"])for row in audit.read()]
    for kind,items in pack["receivers"]["stops"].items():
        rows["stops"].extend(dict(method=kind,**r)for r in items)
    return {"footpass-"+name+".csv":items for name,items in rows.items()}


if __name__=="__main__":
    view=collect()
    print(view["receivers"]["checks"])
    print({k:len(v)for k,v in csv_files(view).items()})
