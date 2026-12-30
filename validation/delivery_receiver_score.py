"""Score real-time receiver distance tests on common pass IDs and same-tick reference positions."""
from __future__ import annotations
from collections import Counter
from itertools import product
from math import dist
import time
import numpy as np

from common import OUT,HERE,load,save,guard,file_hash
import delivery_receiver as app
from delivery_display import span,gaps,board,review,labels,require,scores

TAG="receiver-outcomes"
FILE=OUT/TAG/"summary.json"
SUBJECTS=("switch","escape")


def version():
    return guard(TAG,[HERE/k for k in ("DELIVERY_RECEIVER.md","delivery_receiver.py","delivery_receiver_score.py",
        "delivery_display.py","delivery_recheck.py","delivery_gaps.py","delivery_provider.py",
        "delivery_truth.py","delivery_score.py","camera_inventory.py","common.py")])


def signature():
    return dict(code=version(),prior=scores.signature(),study=file_hash(scores.FILE),trace=app.version(),
          responses=file_hash(app.REPORT))


def full_distance(meta):
    key=meta["key"]
    with np.load(board.BASE/(key+".npz"),allow_pickle=False)as doc:
        xy=np.round(doc["xy"].astype("f8"),3)
        index={(int(scene),float(t)):n for n,(scene,t)in enumerate(zip(doc["period"],doc["t"],strict=True))}
    players=meta["players"]
    require(len(index)==len(xy),"same reference times")
    def at(e):
        frame=xy[index[e["scene"],e["t"]]].tolist()
        target=frame[e["other"]]
        require(np.isfinite(target).all(),"active receiving player")
        opponents=[frame[i]for i,p in enumerate(players,1)if p["side"]!=e["side"]and labels.activity.inside(frame[i])]
        return min((dist(target,z)for z in opponents),default=None)
    return at


def compare_distance(inputs,full,limit):
    present=[(q,alt)for q,alt in zip(inputs,full,strict=True)if q is not None]
    missing=[(q,alt)for q,alt in present if q["after"]is None]
    for q,alt in missing:
        require(q["gap"]is None or (q["gap"]>6 and alt is not None and alt<=q["gap"]+1e-6),"same visible coordinates")
    extend=[(q["gap"],alt)for q,alt in missing if limit and q["n"]>=limit and q["measured"]<=11]
    return dict(cards=len(present),known=len(present)-len(missing),unresolved=len(missing),
        noOpponent=sum(q["measured"]==0 for q,_ in missing),
        outside=sum(q["n"]==0 and q["measured"]>0 for q,_ in missing),
        outOfRange=sum(q["n"]>0 for q,_ in missing),filled=len(extend),
        nearer=sum(y+1e-6<x for x,y in extend),reversed=sum(y<4 for x,y in extend),
        discrepancy=round(sum(max(0.,x-y)for x,y in extend),6))


def occupied(items,links,kind):
    selected={i for i,x in enumerate(items)if kind in x["eligible"]and kind in x["alone"]}
    best={i for i in selected if kind in items[i]["best"]}
    return dict(pred=selected,matched={links[i]for i in selected if i in links},top=best,
          sole={i for i in best if len(items[i]["best"])==1})


def changes(previous,current,links,target,extra):
    before=previous["matched"]&target
    after=current["matched"]&target
    fresh=current["pred"]-previous["pred"]
    paired={i for i in current["pred"]if i in links and links[i]in target}
    result=dict(ref=len(target),old=len(previous["pred"]),prior=len(before),
        pred=len(current["pred"]),tp=len(after),gain=len(after-before),loss=len(before-after),
        kept=len(before&after),new=len(fresh),removed=len(previous["pred"]-current["pred"]),
        newMatches=len(fresh&paired),newLong=len(fresh&extra),newLongMatches=len(fresh&paired&extra),
        top=len(current["top"]),best=len(current["top"]&paired),solo=len(current["sole"]),sole=len(current["sole"]&paired))
    require(result["tp"]==len(paired)==result["prior"]+result["gain"]-result["loss"]and
          result["gain"]==result["newMatches"]and result["newLongMatches"]<=result["newLong"]<=result["new"]and
          result["pred"]==result["old"]+result["new"]-result["removed"],"retained receiver id")
    return result


def trial(key,mode,seen,meta,previous,groups,rows,distance):
    path=app.path(key,seen,mode)
    require(file_hash(path)==meta["checks"][path.name],"recorded replay")
    replay=app.read(key,seen,mode,meta["version"])
    seq,_=app.events_for(key,seen,mode,meta["version"])
    events=[q for q in seq if q["type"]=="pass"]
    probes=replay["probes"]
    require([q["id"]for q in events]==[q["id"]for q in probes],"same pass events")
    full=[distance(e)for e in events]
    links=review.correspond(events,rows,"600")
    old=[q["original"][0]for q in probes]
    initial={k:occupied(old,links,k)for k in SUBJECTS}
    extra={i for i,e in enumerate(events)if e["id"].startswith("new-")}
    results=[]
    readings=[]
    for flag,(index,minimum)in product(app.FLAGS,enumerate(app.COVERAGE)):
        inputs=[r["measured"if flag=="original"else"observations"]for r in probes]
        marks=[q[flag][index]for q in probes]
        counts=compare_distance(inputs,full,minimum)
        switch=[q["best"]for q in marks]
        count=sum(x["best"]!=y for x,y in zip(old,switch,strict=True))
        others=sum((set(x["best"])-set(SUBJECTS))!=(set(y)-set(SUBJECTS))for x,y in zip(old,switch,strict=True))
        tag=dict(middle=flag,minimum=minimum)
        readings.append(dict(**tag,n=len(events),prefix=replay["checks"],changed=count,others=others,**counts))
        for k in SUBJECTS:
            now=occupied(marks,links,k)
            for (basis,kind),ids in groups.items():
                if kind!=k:continue
                item=changes(initial[k],now,links,ids,extra)
                prior=next(q for q in previous["played"]if q["kind"]==k and q["basis"]==basis)
                require((item["old"],item["prior"],item["ref"])==(prior["now"],prior["found"],prior["ref"]),
                     "same earlier baseline")
                if not minimum and flag=="original":
                    require(not count and not item["new"]and not item["removed"]and item["best"]==prior["first"],
                          "baseline ranks")
                results.append(dict(**tag,basis=basis,kind=k,**item))
    return dict(key=key,sport=board.population(key),seen=seen,method=mode,readings=readings,results=results)


def read():
    data=load(FILE)
    require(data["stamp"]==signature()and len(data["games"])==92,"fixed distance checks")
    for t in data["games"]:
        require(len(t["readings"])==8 and len(t["results"])==(48 if t["sport"]=="skill"else 16),"all variants")
    return data["games"]


def main():
    start=time.monotonic()
    if not FILE.exists():
        stamp=signature()
        prior=scores.read()
        inputs=load(app.REPORT)
        require(inputs["version"]==stamp["trace"]and len(inputs["checks"])==92,"all live results")
        games=[]
        for key in board.roster():
            distance=full_distance(load(board.BASE/(key+".json")))
            rows=labels.read(key,labels.version())["rows"]
            groups=gaps.groupings(rows,key)
            for earlier in prior:
                if earlier["key"]==key:
                    games.append(trial(key,earlier["method"],earlier["seen"],inputs,earlier,groups,rows,distance))
            print(key,len(games),round(time.monotonic()-start,2),flush=True)
        require(signature()==stamp,"same audit conditions")
        save(FILE,dict(stamp=stamp,games=games))
    print(len(read()),flush=True)


if __name__=="__main__":main()
