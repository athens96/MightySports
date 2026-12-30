"""Score each condition against the reference side after the blind replays have finished."""
from __future__ import annotations
from collections import Counter,defaultdict
import numpy as np
from scipy.stats import spearmanr

from common import HERE,OUT,guard,load,save,ratio,file_hash
from groningen import INDEX,MARKS,KPI,QUALITY
from groningen_replay import destination,side,RATES
from groningen_roles import role_path
from matchers import pair,rate,binary,describe

TAG="groningen-score"
DECIDED={"regained","retained"}
SETTINGS=("normal","keeper")


def phase_losses(phase,team,scene):
    # A continuous live change of team, excluding restarts and the first instant.
    targets=[]
    for j in range(1,len(team)):
        now,before=int(team[j]),int(team[j-1])
        if now==0 or before==0 or now==before:
            continue
        assert phase[j,before-1]==4 and phase[j,now-1]==5
        back=None
        outcome="short"
        for z in range(j+1,min(j+51,len(team))):
            if team[z]==0:
                outcome="stopped"
                break
            if team[z]==before:
                outcome="regained"
                back=z/10
                break
            if z==j+50:
                outcome="retained"
        targets.append(dict(scene=scene,t=j/10,side=side(before),status=outcome,recovery=back))
    return targets


def field_changes(refs,pred):
    def events(q,tol):
        return pair(q,refs,tol=tol,fields=("scene","side"),times=("t",))
    realized=[r for r in refs if r["status"]in DECIDED]
    resolved=[r for r in pred if r["status"]in DECIDED]
    all_rec=sum(q["status"]=="regained"for q in refs)
    rows={}
    for key,tol in (("tight",.2),("base",.6),("loose",1.)):
        links=events(pred,tol)
        rows[key]=rate(pred,refs,links)
        if key=="base":
            match=links
    both=[(pred[i],refs[j])for i,j in match if pred[i]["status"]in DECIDED and refs[j]["status"]in DECIDED]
    result=binary((p["status"]=="regained",q["status"]=="regained")for p,q in both)
    same_time=sum(p["recovery"]is not None and r["recovery"]is not None and
                  abs(p["recovery"]-r["recovery"])<=.6+1e-7 for p,r in both)
    reasons=Counter(p["reason"]for p in pred if p["reason"])
    values=Counter(p["status"]for p in pred)
    stamps=describe([pred[i]["t"]-refs[j]["t"]for i,j in match])
    return dict(**rows,decided=len(resolved),truth=len(realized),known=result,
                eligible=all_rec,recovered=same_time,reasons=dict(reasons),outcomes=dict(values),
                right=result["tp"]+result["tn"],timing=stamps),match


def score_switches(docs,hz,a,truth):
    owners={int(j):int(team)for j,team in zip(a["ids"],a["team"],strict=True)}
    totals=Counter()
    references=[]
    stage=defaultdict(list)
    selected=Counter()
    for scene,doc in enumerate(docs,1):
        m=a["half"]==scene
        phase,team=truth["phase"][m],truth["possession"][m]
        refs=phase_losses(phase,team,scene)
        references.extend(refs)
        selected.update((e["status"]for e in refs))
        for i,j in enumerate(doc["owners"]):
            z=i*(10//hz)
            current=int(team[z])
            if current:
                totals["active"]+=1
                if j is not None:
                    totals["calls"]+=1
                    totals["right"]+=int(current==owners[j])
            elif j is not None:
                totals["stoppedCalls"]+=1
        totals["ticks"]+=doc["ticks"]
        path=role_path(hz,scene)
        r=load(path)
        assert r["source"]==file_hash(destination(hz,scene,False))
        assert doc["changes"]==[q["base"]for q in r["normal"]]
        stage["signal"].extend(doc["losses"])
        for k in SETTINGS:
            stage[k].extend({**q["base"],**q["info"]}for q in r[k])
    assert len(references)==307
    scores,links={},{}
    for k in SETTINGS:
        scores[k],links[k]=field_changes(references,stage[k])
    assert links["normal"]==links["keeper"]
    signal=stage["signal"]
    initial=pair(signal,references,tol=.6,fields=("scene","side"),times=("t",))
    promoted=Counter((x["status"],y["status"])for x,y in zip(stage["normal"],stage["keeper"],strict=True))
    linked={j:i for i,j in links["normal"]}
    raw={j:i for i,j in initial}
    rows=[]
    for j,ref in enumerate(references):
        row=dict(ref=ref,signal=signal[raw[j]]if j in raw else None)
        rows.append({**row,**{k:stage[k][linked[j]]if j in linked else None for k in SETTINGS}})
    unpaired=set(range(len(stage["normal"])))-set(linked.values())
    for i in sorted(unpaired):
        rows.append(dict(ref=None,signal=None,**{k:stage[k][i]for k in SETTINGS}))
    return dict(owners=dict(totals),initial=rate(signal,references,initial),scores=scores,truth=dict(selected),
                pairMoves=[dict(before=k[0],after=k[1],n=v)for k,v in sorted(promoted.items())],rows=rows)


def correlation(a,b):
    if len(a)<2 or min(len(set(a)),len(set(b)))<2:
        return None
    return round(float(spearmanr(a,b).statistic),5)


def distance_stats(rows):
    known=[q for q in rows if q["value"]is not None]
    x=[r["value"]for r in known]
    y=[r["ref"]for r in known]
    diff=[i-j for i,j in zip(x,y,strict=True)]
    pct=[abs(x-y)/y for x,y in zip(x,y,strict=True)if y>0]
    stats={}
    for field in ("raw","longer","suppressed","tracked","outside","fastGaps","visible","grossLowSpeed"):
        stats[field]=round(sum(q[field]for q in known),5)
    return dict(refN=len(rows),n=len(known),estimated=round(sum(x),5),ref=round(sum(y),5),
                share=ratio(sum(x),sum(y)),within5=sum(u<=.05 for u in pct),within10=sum(u<=.1 for u in pct),
                meanRate=round(float(np.mean(pct)),6)if pct else None,errors=describe(diff),
                rank=correlation(x,y),**stats)


def metres(docs,lookup,a,mask):
    sides={int(j):side(g)for j,g in zip(a["ids"],a["team"],strict=True)}
    totals=defaultdict(list)
    slots={}
    for r in docs:
        h=r["half"]
        for v in r["entire"]["people"]:
            assert sides[v["id"]]==v["team"]
            totals[v["id"]].append(v)
        assert len(r["slices"])==10
        for sub in r["slices"]:
            for v in sub["people"]:
                slot=(v["id"],(h-1)*10+sub["slot"])
                assert slot not in slots
                slots[slot]=v
    series=[]
    windows=[]
    feature="net"if mask else"gross"
    for k in sorted(totals):
        who=lookup.get(str(k))
        if not who or sides[k]!=side(who["team"]):
            continue
        roster=totals[k]
        def measure(items,goal,walk):
            fields=("raw","longer","suppressed","tracked","visible","fastGaps","outside")
            value=sum(q["distance"]for q in items)if items and all(q["distance"]is not None for q in items)else None
            if value is not None:
                assert abs(sum(q["longer"]-q["suppressed"]for q in items)-value)<.00001
                value=round(value,6)
            return dict(id=k,side=sides[k],ref=goal,value=value,grossLowSpeed=walk,
                        **{key:round(sum(u[key]for u in items),6)for key in fields})
        metric=who[feature]
        overall=measure(roster,metric["metres"],who["walking"]["metres"])
        series.append(dict(**overall,windows=len([z for z in metric["windows"]if z["metres"]>0])))
        for index,q in enumerate(metric["windows"]):
            if q["metres"]<=0:
                continue
            sub=slots.get((k,index))
            item=measure([sub]if sub else [],q["metres"],who["walking"]["windows"][index]["metres"])
            windows.append(dict(**item,slot=index,valid=q["valid"],label=q["label"]))
    assert len(series)==26
    used=[r for r in windows if r["valid"]]
    by_slot=[]
    for k in range(20):
        members=[r for r in used if r["slot"]==k]
        by_slot.append(dict(slot=k,label=members[0]["label"],**distance_stats(members)))
    return dict(overall=distance_stats(series),five=distance_stats(used),
                excluded=len(windows)-len(used),people=series,intervals=windows,bySlot=by_slot)


def score():
    q=load(QUALITY)
    assert (q["source"],q["ref"],q["kpi"])==tuple(map(file_hash,(INDEX,MARKS,KPI)))
    with np.load(INDEX)as f,np.load(MARKS)as z:
        a={k:f[k]for k in ("team","ids","half")}
        truth=dict(z)
    lookup=load(KPI)
    for hz in RATES:
        item={}
        for mask in (False,True):
            docs=[load(destination(hz,h,mask))for h in (1,2)]
            for half,r in enumerate(docs,1):
                assert r["digests"]==[q["source"]]+([q["ref"]]if mask else[])
                assert r["rate"]==hz and r["half"]==half
            if not mask:
                item["changes"]=score_switches(docs,hz,a,truth)
            item["net"if mask else "gross"]=metres(docs,lookup,a,mask)
        yield hz,item


def run():
    version=guard("groningen-score",[HERE/"score_groningen.py",HERE/"matchers.py",HERE/"KEEPER.md",HERE/"GRONINGEN.md"])
    for hz,item in score():
        save(OUT/TAG/f"{hz}.json",dict(rate=hz,version=version,**item))
        print(hz,item["gross"]["overall"],item["changes"]["scores"]["keeper"],flush=True)


if __name__=="__main__":
    run()
