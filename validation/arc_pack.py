"""Holdout-only summary, grouped comparisons and paired uncertainty on NBA hoop trajectories."""
from __future__ import annotations

from collections import Counter
from itertools import chain

from common import OUT,HERE,CACHE,file_hash,guard,load,save,summarize
import arc_data as data
import arc_score as score
import arc_model as model
import arc_pass as bridge
import arc_tune as tune
import assist_score
import assist_play as play
from assist_tracks import require
from court_uncertainty import GameDraws,REPETITIONS
from assist_pack import brief,numeric

TAG="arc-report"
REPORT=OUT/TAG/"check.json"
TABLES=CACHE/TAG
FILES=("nba-arcs","nba-finish","nba-chain")
SUMMARY=("hoop","shotResult","hasActor","team","actor","exact","ambiguous","cleanActor","cleanMeasured",
         "nearFree","nearFreeMade","unassigned","unpairedMade","within6","within3","made","madeActor",
         "missMade","missResult","rawWithin","missingHandler","noChart")
CHAIN_KEYS=("named","solo","namedSeen","namedPositive","namedLinked","namedRight",
            "namedTarget","soloSeen","soloPositive","soloLinked","soloTarget")
REASONS=("hit","unmatched","miss","solo","receiver","sender")


def version():
    return guard(TAG,[HERE/f for f in ("arc_pack.py","court_uncertainty.py","assist_pack.py")])


def count(xs):
    return summarize(list(xs))


def summarize_run(rows,method,rule,draw):
    cases=[d["results"][method][rule]for d in rows]
    shots=count(d["shots"]for d in cases)
    made=count(d["scored"]for d in cases)
    totals=numeric([d["stats"]for d in cases],SUMMARY)
    item=dict(shots=shots,scored=made,stats=totals)
    if rule!="main":return item
    groups={k:numeric([q["groups"].get(k,{})for q in cases],
                      ("ref","linked","actor","withActor","made","positive","sameResult","allThree"))for k in score.GROUPS}
    require(sum(z["positive"]for z in groups.values())==made["tp"]and
            sum(z["ref"]for z in groups.values())==shots["ref"]and
            sum(z["linked"]for z in groups.values())==shots["tp"],"shot categories")
    def f(z,k):
        for q in rows:
            w=q["results"][z]["main"][k]
            yield 2*w["tp"],w["ref"]+w["pred"]
    intervals={k:draw.rate(f(method,k))for k in ("shots","scored")}
    intervals.update({k+"_"+baseline:draw.delta(f(method,k),f(baseline,k))for k in ("shots","scored")
                      for baseline in model.METHODS if baseline!=method})
    intervals.update(shooter=draw.rate((q["stats"].get("actor",0),q["shots"]["ref"])for q in cases))
    intervals["clean"]=draw.rate((q["stats"].get("cleanActor",0),q["shots"]["tp"]-q["stats"].get("ambiguous",0))
                                 for q in cases)
    quantiles={k:brief(chain.from_iterable(q[k]for q in cases))for k in ("timing","place","correct","reverse")}
    return dict(**item,groups=groups,intervals=intervals,distributions=quantiles)


def chain_result(rows,method,hz,draw):
    examples=[d["chains"][hz]["results"][method]for d in rows]
    refs=[d["assists"][hz]["rules"]["base"]for d in rows]
    summary=numeric([q["core"]for q in examples],CHAIN_KEYS)
    output={}
    for option in ("anyPass","verified"):
        cases=[e[option]for e in examples]
        reasons=numeric([r["reasons"]for r in cases],REASONS)
        rates=count(r["rates"]for r in cases)
        require(sum(reasons.values())==rates["pred"] and reasons["hit"]==rates["tp"] and
                rates["ref"]==summary["named"],"assist shots")
        output[option]=dict(reasons=reasons,rates=rates,
                            intervals={k:draw.rate((r["rates"]["tp"],r["rates"][v])for r in cases)
                                      for k,v in (("precision","pred"),("recall","ref"))})
    direct={k:numeric([r[k]for r in refs],("goals","pair","linked","target"))for k in ("named","solo")}
    both=Counter()
    for d,record in zip(rows,examples,strict=True):
        known={g["id"]for g in d["assists"][hz]["base"]if g.get("pair")}
        same=set(record["matched"])
        both["both"]+=len(known & same)
        both["new"]+=len(same-known)
        both["lost"]+=len(known-same)
        both["neither"]+=record["core"]["named"]-len(same|known)
    require(both["both"]+both["new"]==summary["namedRight"] and
            both["both"]+both["lost"]==direct["named"]["pair"] and min(both.values())>=0 and
            direct["solo"]["goals"]==summary["solo"],"clock intersections")
    def diff(positive):
        key,top,out=("named","pair","namedRight")if positive else("solo","linked","soloLinked")
        return draw.delta(((q["core"].get(out,0),q["core"][key])for q in examples),
                          ((r[key].get(top,0),r[key]["goals"])for r in refs))
    return dict(**output,totals=summary,regular=direct,cross=both,change=diff(True),soloChange=diff(False),
                lag=brief(chain.from_iterable(q["lag"]for q in examples)),
                duration=brief(chain.from_iterable(q["spread"]for q in examples)))


def holdout():
    rows=[]
    code=score.version()
    bridge_version=bridge.version()
    for key,split in data.groups().items():
        if split!="check":continue
        row=load(score.target(key))
        require(row["key"]==key and row["source"]==score.stamps(key,code),"holdout source")
        row.update(chains={},assists={})
        for hz in play.RATES:
            c=load(bridge.target(key,hz))
            direct=load(assist_score.target(key,hz))
            origin=file_hash(play.target(key,hz))
            require(c["key"]==key and c["hz"]==hz and c["source"]==dict(code=bridge_version,history=origin,
                    arcs=file_hash(score.target(key)))and direct["source"]["predictions"]==origin and
                    row["counts"]==direct["labels"],"chain version")
            row["chains"][hz]=c
            row["assists"][hz]=direct
        rows.append(row)
    require(len(rows)==431 and sum(r["counts"]["fga"]for r in rows)==72428,"check coverage")
    return rows


def export(rows):
    shots,finish,assists=[],[],[]
    for d in rows:
        for method,rules in d["results"].items():
            ident=dict(game=d["key"],method=method)
            main=rules["main"]
            shots.append(dict(**ident,proposals=d["n"],
                **{tag+"_"+k:v for tag in ("shots","scored")for k,v in main[tag].items()},
                **{k:main["stats"].get(k,0)for k in SUMMARY},
                **{tag+"_"+k:a[k]["tp"] for tag,a in rules.items()if tag!="main"for k in ("shots","scored")}))
            for kind,g in main["groups"].items():
                finish.append(dict(**ident,group=kind,**g))
            for hz in play.RATES:
                row=d["chains"][hz]["results"][method]
                baseline=d["assists"][hz]["rules"]["base"]
                assists.append(dict(**ident,hz=hz,**{n:row["core"].get(n,0)for n in CHAIN_KEYS},
                        regularPair=baseline["named"].get("pair",0),regularSolo=baseline["solo"].get("linked",0),
                        **{z+"_"+n:row[z]["reasons"].get(n,0) for z in ("anyPass","verified")for n in REASONS}))
    return shots,finish,assists


def run():
    code=version()
    config=tune.read()
    training=model.read(model.version())
    rows=holdout()
    draws=GameDraws(len(rows))
    results={}
    for method in model.METHODS:
        rules={k:summarize_run(rows,method,k,draws)for k in score.RULES}
        require(all(row["shots"]["ref"]==72428 for row in rules.values()),"attempt total")
        outcome={str(hz):chain_result(rows,method,hz,draws)for hz in play.RATES}
        results[method]=dict(rules=rules,chain=outcome)
        print(method,rules["main"]["shots"],rules["main"]["scored"],outcome["25"]["verified"]["rates"],flush=True)
    doc=dict(holdout=len(rows),candidates=sum(r["n"]for r in rows),counts=numeric([r["counts"]for r in rows]),
             setup=dict(learn=len(training["games"]),training=training["distribution"],tune=len(config["games"]),
                        selection=config["chosen"]),repetitions=REPETITIONS,models=results)
    outputs={}
    for name,items in zip(FILES,export(rows),strict=True):
        p=TABLES/(name+".json")
        save(p,items)
        outputs[name]=file_hash(p)
    save(REPORT,dict(code=code,selection=file_hash(tune.RESULT),tables=outputs,content=doc))


def collect():
    raw=load(REPORT)
    require(raw["code"]==version()and raw["selection"]==file_hash(tune.RESULT)and
            all(file_hash(TABLES/(k+".json"))==raw["tables"][k]for k in FILES),"arc export digest")
    return raw["content"]


def tables():
    return {name+".csv":load(TABLES/(name+".json"))for name in FILES}


if __name__=="__main__":
    run()

