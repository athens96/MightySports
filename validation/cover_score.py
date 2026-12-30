"""Audit frozen defence retention decisions against two non-interchangeable references."""
from __future__ import annotations

from collections import Counter

from common import CACHE,HERE,OUT,guard,file_hash,load,save
from cover_points import EPS,LIMIT,RATES
from cover_fit import TAG as TRAINED,STORE,MODELS,RULES,training_set,read_domestic
import cover_replay as domestic
import euro_replay as europe


TAG="cover-results"
GROUPS=("A","EU")


def indexed(rows):
    result={(h,t,s):v for h,t,s,v in rows}
    if len(result)!=len(rows):
        raise ValueError("duplicate future")
    return result


def retained(forecasts):
    eligible={(h,t,s):p for h,t,s,p,rules in forecasts}
    if len(eligible)!=len(forecasts):
        raise ValueError("duplicate predictions")
    output={rule:set()for rule in RULES}
    for h,t,s,p,rules in forecasts:
        if len(rules)!=len(set(rules))or "native"not in rules:
            raise ValueError("unexpected rules")
        for rule in rules:
            output[rule].add((h,t,s))
    if output["native"]!=set(eligible):
        raise ValueError("missing native decisions")
    return eligible,output


def future(selected,later):
    after=[later[k]for k in selected if later[k]["ahead"]>0]
    return dict(future=len(after),fullWindow=sum(a["ahead"]==2 for a in after),
                reject8=sum(a["next8"]>LIMIT+EPS for a in after),
                reject12=sum(a["next12"]>LIMIT+EPS for a in after))


def calibration(keys,labels,probability,training):
    rows=[]
    for name in ("constant",*MODELS):
        items={i:dict(n=0,met=0,expected=0.,brier=0.)for i in range(10)}
        for k in sorted(keys):
            p=training["positive"]/training["total"] if name=="constant" else probability[k][name]
            if not 0<=p<=1:
                raise ValueError("invalid score")
            item=items[min(9,int(p*10))]
            item["n"]+=1
            item["met"]+=int(labels[k])
            item["expected"]+=p
            item["brier"]+=(p-int(labels[k]))**2
        for i,row in items.items():
            rows.append(dict(model=name,bin=i,n=row["n"],met=row["met"],
                             expected=round(row["expected"],8),brier=round(row["brier"],8)))
    return rows


def local(key,rate,dataset,fit):
    forecasts,selected=retained(fit["calls"])
    training=fit["model"]
    if training_set(dataset,key)!=training["train"]:
        raise ValueError("club leakage")
    report=load(OUT/"plan-scored"/str(rate)/(key+".json"))["results"]["compact"]["observed"]
    refs=load(CACHE/"plan-scored"/str(rate)/(key+".json"))["compact"]
    labels={(r["scene"],r["t"],r["side"]):r["should"]for r in refs if r["status"]=="met"}
    if sum(labels.values())!=report["tp"]or len(labels)!=report["tp"]+report["fp"]or not labels.keys()<=forecasts.keys():
        raise ValueError("different plan cohort")
    after=domestic.FOLDER/(str(rate)+"-after")/(key+".json")
    if file_hash(after)!=load(OUT/domestic.TAG/str(rate)/(key+".json"))["later"]:
        raise ValueError("changed future")
    later=indexed(load(after))
    game=dataset[key]
    counts=dict(seconds=game["seconds"],called=len(game["records"]),metAll=len(forecasts),
                opportunities=report["total"],metRef=report["metRef"],correctAdjust=report["tn"],
                wrongAdjust=report["fn"],answered=report["answered"],tp=report["tp"],fp=report["fp"])
    rows={}
    for rule,keep in selected.items():
        here=keep & labels.keys()
        good={k for k in here if labels[k]}
        wrong=here-good
        row=dict(retained=len(keep),met=len(here),tp=len(good),fp=len(wrong),
                 heldCorrect=report["tp"]-len(good),heldFalse=report["fp"]-len(wrong),
                 answered=len(here)+report["tn"]+report["fn"],equal=len(good)+report["tn"],
                 **future(here,later))
        for label,subset in [("right",good),("wrong",wrong)]:
            y=future(subset,later)
            row[label+"Future"]=y["future"]
            row[label+"Next8"]=y["reject8"]
            row[label+"Next12"]=y["reject12"]
        rows[rule]=row
    return dict(game=key,hz=rate,title=game["title"],clubs=game["clubs"],train=training["train"],
                trainSize=training["total"],counts=counts,rules=rows,
                calibration=calibration(labels.keys(),labels,forecasts,training))


def check_owner(rows,mode,target):
    column="ref" if target=="owner" else "side"
    seen=sum(r[mode][target] is not None for r in rows)
    labelled=[r for r in rows if r[column] is not None]
    reported=[r for r in labelled if r[mode][target] is not None]
    match=sum(r[column]==r[mode][target] for r in reported)
    return dict(issued=seen,target=len(labelled),overlap=len(reported),hit=match,
                appOnly=seen-len(reported),sourceOnly=len(labelled)-len(reported))


def scoreboard(rows):
    def has(q):
        return q["compact"] in ("met","adjust")
    def tally(group):
        return dict(issued=sum(has(r[group]) for r in rows),met=sum(r[group]["compact"]=="met"for r in rows),
                    moreThanTen=sum(has(r[group])and r[group]["n"]>10 for r in rows))
    both=[r for r in rows if has(r["id"])and has(r["team"])]
    same=[r for r in both if r["id"]["owner"]==r["team"]["owner"]]
    return dict(ticks=len(rows),ball=sum(r["position"]for r in rows),extra=sum(r["extra"]>0 for r in rows),
                **{m:dict(owner=check_owner(rows,m,"owner"),side=check_owner(rows,m,"side"),**tally(m))
                   for m in europe.MODES},
                shared=len(both),same=len(same),onlyId=sum(has(r["id"])and not has(r["team"])for r in rows),
                onlyTeam=sum(has(r["team"])and not has(r["id"])for r in rows),
                changed=sum(r["team"]["compact"]!=r["id"]["compact"]for r in same),
                toAdjust=sum(r["team"]["compact"]=="adjust"and r["id"]["compact"]=="met"for r in same),
                toMet=sum(r["team"]["compact"]=="met"and r["id"]["compact"]=="adjust"for r in same))


def external(key,rate,fit):
    game=load(OUT/europe.TAG/(key+".json"))
    data_path=europe.FOLDER/str(rate)/(key+".json")
    if file_hash(data_path)!=game["files"][str(rate)]:
        raise ValueError("changed European stream")
    data=load(data_path)
    forecasts,selected=retained(fit["calls"])
    decisions=data["decisions"]
    if sorted(domestic.keys())!=fit["model"]["train"]:
        raise ValueError("unexpected transfer set")
    halves=[]
    for half,quality in enumerate(game["halves"],1):
        group=[r for r in decisions if r["half"]==half]
        if len(group)!=(quality["frames"]+9)//10:
            raise ValueError("different time selection")
        halves.append(dict(half=half,quality=quality,**scoreboard(group)))
    later=indexed(data["later"])
    native={(r["half"],r["t"],"H"if r["id"]["side"]=="A"else"A"):r for r in decisions if r["id"]["compact"]=="met"}
    if native.keys()!=forecasts.keys():
        raise ValueError("different European calls")
    rows={}
    for rule,keep in selected.items():
        joined=[native[k]for k in keep if native[k]["id"]["owner"]==native[k]["team"]["owner"]
                and native[k]["team"]["compact"] in("met","adjust")]
        extra=[r for r in joined if r["team"]["n"]>r["id"]["n"]]
        rows[rule]=dict(retained=len(keep),shared=len(joined),extra=len(extra),
             overTen=sum(r["team"]["n"]>10 for r in extra),
             toAdjust=sum(r["team"]["compact"]=="adjust" for r in joined),**future(keep,later))
        if rows[rule]["toAdjust"]!=sum(r["team"]["compact"]=="adjust" for r in extra):
            raise ValueError("change without added outfielder")
    if sum(r["toAdjust"] for r in halves)!=rows["native"]["toAdjust"]:
        raise ValueError("different cohort")
    return dict(game=key,hz=rate,area=game["area"],title=game["title"],date=game["date"],frames=game["frames"],
                between=game["between"],halves=halves,rules=rows)


def evaluate(rate):
    dataset=read_domestic(rate)
    trials={}
    for group,keys in (("A",dataset),("EU",europe.games())):
        for key in sorted(keys):
            path=STORE/str(rate)/(key+".json")
            fit=load(path)
            if fit["code"]!=file_hash(OUT/(TRAINED+"-implementation.json")):
                raise ValueError("different model")
            score=local(key,rate,dataset,fit) if group=="A"else external(key,rate,fit)
            score["group"]=group
            score["input"]=file_hash(path)
            trials[key]=score
    return trials


def main():
    code=guard(TAG,[HERE/k for k in ("cover_fit.py","cover_score.py","cover_points.py",
                  "COVER_CHECK.md","EURO_VISIBILITY.md","score_plans.py")])
    for rate in RATES:
        for key,d in evaluate(rate).items():
            save(OUT/TAG/str(rate)/(key+".json"),dict(code=code,**d))
            print(rate,key,d["group"],d["rules"]["native"],flush=True)


if __name__=="__main__":
    main()

