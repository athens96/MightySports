"""Test the added plays against all recorded passes before scoring their on-screen evidence."""
from __future__ import annotations
from itertools import product
import time

from common import OUT,HERE,guard,file_hash,load,save
import delivery_curve as change
import delivery_gaps as gaps
from delivery_gaps import require,tags,span,tuning,labels,review,STYLES,board

TAG="long-path-recheck"
FILE=OUT/TAG/"summary.json"


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_CURVE.md","delivery_curve.py","delivery_recheck.py",
        "delivery_gaps.py","delivery_provider.py","delivery_tuning.py","delivery_score.py",
        "common.py","camera_inventory.py")])


def signature():
    return dict(code=version(),curves=change.version(),pre=file_hash(change.REPORT),contacts=gaps.signature(),
        before=file_hash(gaps.FILE))


def scored(rows,events,info,groups,original):
    trial={}
    matches=[]
    for choice in change.CHOICES:
        sequence=change.alternate(events,info["extra"],choice)
        new={i for i,q in enumerate(sequence)if q["id"].startswith("new-")}
        require(len(new)+len(events)==len(sequence)and len(events)==info["passes"],"preserved original events")
        for gate in review.WINDOWS:
            linked=review.correspond(sequence,rows,gate)
            found=set(linked.values())
            trial[choice,gate]=sequence,linked,found,new
            hold=trial["native",gate][2]
            gain={linked[i]for i in new if i in linked}
            require(len(hold)<=len(found)<=len(hold)+len(new),"constant earlier support")
            q=dict(choice=choice,gate=gate,pred=len(sequence),tp=len(found),ref=len(rows),
                extra=len(new),matchedExtra=len(gain),gain=len(found-hold),loss=len(hold-found))
            for variant in ("actor","primary","alternate"):
                if (variant,"switch")not in groups:continue
                ref=groups[variant,"switch"]
                q[variant+"Switch"]=len(found&ref)
                q[variant+"New"]=len(gain&ref)
            if choice in ("native","extended"):
                earlier=next(t for t in original if t["gate"]==gate and
                             t["trial"]==("native"if choice=="native"else"both"))
                require(all(q[k]==earlier[k]for k in ("pred","tp","ref","extra","matchedExtra","gain","loss")),
                     "original broad search")
            matches.append(q)
    return matches,trial


def selections(answers,trial):
    events,linked,found,added=trial
    require([q["id"]for q in events]==[q["id"]for q in answers],"reranked events")
    result={}
    for kind in STYLES:
        active={i for i,r in enumerate(answers)if kind in r["seen"]["eligible"]and kind in r["seen"]["alone"]}
        top={i for i in active if kind in answers[i]["seen"]["best"]}
        matched={linked[i]for i in active if i in linked}
        result[kind]=dict(calls={events[i]["id"]for i in active},matched=matched,pred=len(active),active=active,
            top={linked[i]for i in top if i in linked},added=active&added,new={linked[i]for i in active&added if i in linked})
    return result


def check_board(before,after,trial,groups,details):
    old=selections(before["answers"],trial["native","600"])
    current=selections(after["answers"],trial["cross","600"])
    events,linked,found,extra=trial["cross","600"]
    new=[after["answers"][i]for i in extra]
    distant={q["event"]["id"]for q in details if q["tag"]["cross"]and q["tag"]["distant"]}
    cards={q["id"]for q in new if q["route"]}
    require(not cards&distant and len(extra)==sum(r["tag"]["cross"]for r in details),"card distance check")
    firm=sum(q["route"]["covered"]for q in new if q["route"])
    shared={q["id"]:q for q in before["answers"]}
    prior=[q for q in after["answers"]if q["id"]in shared]
    require(len(prior)==len(shared),"all original candidates retained")
    touched=sum(q["seen"]["best"]!=shared[q["id"]]["seen"]["best"]for q in prior)
    summary=dict(original=len(shared),proposed=len(extra),distant=len(distant),cards=len(cards),covered=firm,
        additional=sum(bool(q["seen"]["eligible"])for q in new),changed=touched,checks=after["checks"])
    results=[]
    for (basis,kind),refs in groups.items():
        if kind=="all":continue
        t=old[kind]
        u=current[kind]
        earlier=t["matched"]&refs
        now=u["matched"]&refs
        a=dict(basis=basis,kind=kind,ref=len(refs),pred=t["pred"],now=u["pred"],
             tp=len(earlier),found=len(now),gain=len(now-earlier),loss=len(earlier-now),
             disappearance=len(t["calls"]-u["calls"]),added=len(u["calls"]-t["calls"]),
             new=len(u["added"]),newTP=len(u["new"]&refs),top=len(t["top"]&refs),first=len(u["top"]&refs))
        require(a["pred"]+a["added"]-a["disappearance"]==a["now"]and
                a["tp"]+a["gain"]-a["loss"]==a["found"]and a["newTP"]<=a["new"]<=a["added"],
                "same record ids and checks")
        results.append(a)
    return summary,results


def game(original,source,meta,groups,rows):
    key=original["key"];seen=original["seen"];method=original["method"]
    p=change.path(key,seen,method)
    require(source["data"][p.name]==file_hash(p),"unchanged curve answers")
    info=change.read(key,seen,method,source["version"])
    previous,answers=tuning.load_record(key,seen,method,meta)
    trials,details=scored(rows,previous,info,groups,original["trials"])
    summary,played=check_board(answers,info["replay"],details,groups,info["extra"])
    return dict(key=key,sport=original["sport"],seen=seen,method=method,summary=summary,trials=trials,played=played)


def read():
    q=load(FILE)
    require(q["signature"]==signature()and len(q["items"])==92,"rechecked events")
    for r in q["items"]:
        require(len(r["trials"])==20 and len(r["played"])==(15 if r["sport"]=="skill"else 5),"all subsets")
    return q["items"]


def main():
    start=time.monotonic()
    if not FILE.exists():
        sig=signature()
        source=load(change.REPORT)
        require(source["version"]==sig["curves"]and len(source["data"])==92,"all 92 traces")
        previous=gaps.read()
        meta=tuning.namesets()
        results=[]
        for key in board.roster():
            rows=labels.read(key,labels.version())["rows"]
            groups=gaps.groupings(rows,key)
            for original in previous:
                if original["key"]==key:results.append(game(original,source,meta,groups,rows))
            print(key,len(results),round(time.monotonic()-start,2),flush=True)
        require(sig==signature()and meta==tuning.namesets(),"same clocks and scores")
        save(FILE,dict(signature=sig,items=results))
    print(len(read()),flush=True)


if __name__=="__main__":main()
