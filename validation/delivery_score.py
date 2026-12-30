"""Independent clock and identity joins, stage-by-stage coverage, and joint first ranks."""
from __future__ import annotations

from collections import Counter
from itertools import product
import time

from common import HERE,OUT,guard,file_hash,load,save
from matchers import pair
import delivery_truth as labels
import delivery_board as board
from delivery_truth import STYLES,POINTS,require

TAG="delivery-spatial"
WINDOWS=("200","600","1000","later")
LINK=("from","t")
SOURCES=("metrica","elastic","skill")
STEPS=("ref","passHit","card","covered","single","tp","best","sole")
COUNTS=("samples","controlled","cases","abstained","eligible","context","qualified","top","soloTop",
        "linked","missing","shared","wrongType","unknown","local","definite","correct","incorrect")


def version():
    return guard(TAG,[HERE/q for q in ("DELIVERY_SCORE.md","DELIVERY_BOARD.md","delivery_score.py","delivery_board.py",
        "delivery_truth.py","matchers.py","common.py","camera_inventory.py")])


def path(key):return OUT/TAG/(key+".json")


def meta():
    actual=load(board.SUMMARY)
    truth=load(labels.SUMMARY)
    require((actual["code"],actual["app"],truth["revision"])==(board.version(),board.playback.versions(),labels.version()),
        "finished inputs")
    checks={(q["key"],q["tag"]):q["digest"]for q in actual["outputs"]}
    require(len(checks)==len(actual["outputs"])==92 and set(truth["checks"])==set(board.roster()),"26 games x replay variants")
    return actual,truth,checks


def stamp(key,code,stamps):
    flags=stamps[-1];truth=stamps[1]
    digests={t:file_hash(board.path(key,t))for t,*_ in board.trials(key)}
    require(all(flags[key,t]==h for t,h in digests.items())and file_hash(labels.path(key))==truth["checks"][key],
       "signed data for exact game")
    return dict(code=code,events=digests,truth=truth["checks"][key],key=key,
            replay=file_hash(board.SUMMARY),labels=file_hash(labels.SUMMARY))


def sensitivity(data,kind,variant):
    c=Counter()
    for q in data:
        on=q["checks"]["actor"][kind]
        other=q["checks"][variant][kind]
        valid=on is not None and other is not None
        c.update(n=1,missing=int(q["missing"][variant]),outside=int(not q["coords"][variant]and not q["missing"][variant]),
            enabled=int(on is not None),compare=int(other is not None),both=int(valid),
            first=int(on is True),second=int(other is True),keep=int(valid and on and other),
            gain=int(valid and not on and other),loss=int(valid and on and not other))
    require(c["keep"]+c["loss"]<=c["first"] and c["keep"]+c["gain"]<=c["second"],"same clocks for endpoint switch")
    return dict(c)


def correspond(events,data,name):
    require(name in WINDOWS,"reference clock")
    shifted=name=="later"
    test=[dict(e,t=e["t"]+15,**{"from":e["from"]+15})for e in events]if shifted else events
    tol=.6 if shifted else int(name)/1000.
    links=pair(test,data,tol=tol,times=LINK)
    require(len(links)==len({q[0]for q in links})==len({q[1]for q in links}),"unique endpoint assignment")
    return dict(links)


def stage(count,answer,view,kind,target):
    detail=answer[view]
    use=kind in detail["eligible"]
    top=kind in detail["best"]
    alone=kind in detail["alone"]
    solo=len(detail["best"])==1
    qualified=use and alone
    eligible=target is not None
    flag=None if not eligible else target["checks"]["actor"][kind]
    known=flag is not None
    card=answer["route"]is not None
    supported=card and answer["route"]["covered"]
    if qualified:require(supported,"single-pass decision needs its own evidence")
    count.update(cases=1,abstained=int(not detail["ready"]),eligible=int(use),context=int(use and not alone),
        qualified=int(qualified),top=int(top and qualified),soloTop=int(top and qualified and solo),linked=int(eligible),
        missing=int(qualified and not eligible),shared=int(qualified and eligible),local=int(alone),unknown=int(qualified and eligible and not known),
        wrongType=int(qualified and flag is False),definite=int(qualified and known),correct=int(qualified and flag is True),
        incorrect=int(qualified and flag is False))
    if flag is not True:return
    count.update(passHit=1,card=int(card),covered=int(supported),single=int(alone and supported),
        tp=int(qualified),best=int(qualified and top),sole=int(qualified and top and solo))


def metrics(events,replay,data,links,view,kind,side):
    expected=[e for e in data if e["side"]==side]
    c=Counter(dict.fromkeys((*STEPS,*COUNTS),0))
    c.update(samples=len(expected),controlled=sum(e["checks"]["actor"][kind]is not None for e in expected),
        ref=sum(e["checks"]["actor"][kind]is True for e in expected))
    for i,(e,a)in enumerate(zip(events,replay,strict=True)):
        if e["side"]!=side:continue
        target=data[links[i]]if i in links else None
        require(target is None or target["side"]==side,"same team")
        stage(c,a,view,kind,target)
    require(c["tp"]==c["correct"]and c["qualified"]==c["shared"]+c["missing"]==
        c["correct"]+c["wrongType"]+c["missing"]+c["unknown"] and
        c["cases"]>=c["eligible"]==c["context"]+c["qualified"] and c["sole"]<=c["soloTop"]<=c["top"]<=c["qualified"]
        and c["best"]<=c["top"]and c["tp"]<=c["qualified"]and c["ref"]<=c["controlled"]<=c["samples"]and
        all(c[a]>=c[b]for a,b in zip(STEPS,STEPS[1:])),"causal pass funnel")
    return dict(c)


def catalogue(rows,view,k):
    cases=[q for q in rows if k in q[view]["eligible"]]
    top=[q for q in cases if k in q[view]["best"]]
    return dict(n=len(rows),qualified=len(cases),first=len(top),three=sum(q[view]["top"]==3 for q in top),
                four=sum(q[view]["top"]==4 for q in top),shared=sum(len(q[view]["best"])>1 for q in top),
                sole=sum(len(q[view]["best"])==1 for q in top))


def assess(key,stamps):
    actual,truth,_=stamps
    ref=labels.read(key,truth["revision"])
    data=ref["rows"]
    sport=board.population(key)
    variations=POINTS if sport!="elastic"else POINTS[:2]
    placement=[]
    for k,v in product(STYLES,variations):placement.append(dict(kind=k,points=v,**sensitivity(data,k,v)))
    results=[]
    for tag,rate,visible in board.trials(key):
        meta,raw,replay=board.read(key,tag,rate,visible,actual["app"],actual["code"])
        events=[e for e in raw["events"]if e["type"]=="pass"]
        actions=replay["answers"]
        require([x["id"]for x in events]==[q["id"]for q in actions],"same event series")
        checks=dict(n=len(events),prefix=replay["checks"],auto=sum(q["seen"]["direction"]!=0 for q in actions),
             correct=sum(q["seen"]["direction"]==q["sign"] for q in actions),
             route=sum(q["route"]is not None for q in actions),receiver=sum(e["from"]<e["t"]<e["known"]for e in events),
             ready=sum(q["seen"]["ready"]for q in actions),choices=sum(bool(q["seen"]["eligible"])for q in actions),
             equal=sum(q["seen"]["best"]==q["known"]["best"]for q in actions),
             joint=sum(len(q["seen"]["best"])>1 for q in actions))
        require(checks["receiver"]==checks["n"]and checks["joint"]<=checks["choices"]<=checks["ready"],"confirmation-time evidence")
        rows=[]
        for gate in WINDOWS:
            links=correspond(events,data,gate)
            for side,view,kind in product(("H","A"),board.VIEWS,STYLES):
                q=metrics(events,actions,data,links,view,kind,side)
                rows.append(dict(gate=gate,view=view,kind=kind,side=side,**q))
        style=[dict(kind=name,view=v,**catalogue(actions,v,name))for v,name in product(board.VIEWS,replay["names"])]
        results.append(dict(tag=tag,rate=rate,observed=visible,checks=checks,rows=rows,catalogue=style))
    source=dict(listed=ref["listed"],passCount=len(data),keepers=sum(int(e["keeper"])for e in data),
               immediate=sum(e["level"]for e in data),players=sum(e["seen"]is True for e in data),
               ball=sum(e["ballSeen"]is True for e in data),joint=sum(bool(e["ballSeen"]and e["seen"])for e in data))
    return dict(origin=sport,key=key,source=source,placement=placement,results=results)


def read(key,code,stamps):
    q=load(path(key))
    require(q["signature"]==stamp(key,code,stamps),"same evaluations")
    info=q["summary"]
    require(info["key"]==key and [x["tag"]for x in info["results"]]==[t for t,*_ in board.trials(key)],"every stream")
    for row in info["results"]:
        require(len(row["catalogue"])==36 and len(row["rows"])==80,"pass conditions")
    return info


def main():
    started=time.monotonic()
    stamps=meta()
    rev=version()
    for i,key in enumerate(board.roster(),1):
        signature=stamp(key,rev,stamps)
        if not path(key).exists():
            data=assess(key,stamps)
            require(stamp(key,rev,stamps)==signature,"locked input trace")
            save(path(key),dict(signature=signature,summary=data))
        q=read(key,rev,stamps)
        print(i,key,q["source"]["passCount"],round(time.monotonic()-started,2),flush=True)
    require(rev==version()and stamps==meta(),"unchanged reads")


if __name__=="__main__":main()

