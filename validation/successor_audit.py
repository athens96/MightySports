"""A second, forward-only implementation. Open receipt links only after finding a candidate."""
from __future__ import annotations

from collections import Counter,defaultdict
import time

from common import HERE, OUT, RAW, CACHE, load, save, guard
from fetch import is_valid
import successor as trial
from successor import check, SB


TAG="receipt-periods"
TALLY=("count","completedKnown","failed","unnamed","proposed","equal","wrong","failedPick",
       "unknownPick","atZero","lagMs")
FIELDS=("single","mutual","completion","team","recipient","passEnd","clock","carryStart","allFields")


def revision():
    return guard(TAG,[HERE/p for p in ("SUCCESSOR_PERIOD.md","SUCCESSOR_AUDIT.md","successor_audit.py","successor.py","SUCCESSOR.md")])


def direct(p,row):
    if not row or row["type"]["name"] not in trial.TYPES:
        return None
    if p["team"]["id"]!=row["team"]["id"]:
        return None
    giver=p.get("player",{}).get("id")
    who=row.get("player",{}).get("id")
    gap=trial.elapsed(row["timestamp"])-trial.elapsed(p["timestamp"])
    if giver and who and who!=giver and 0<=gap<=3000:
        return who,gap,row["type"]["name"]=="Carry"


def result(event,proposal):
    failed="outcome" in event["pass"]
    target=event["pass"].get("recipient",{}).get("id")
    counts=Counter(count=1)
    counts["failed" if failed else "completedKnown" if target is not None else "unnamed"]+=1
    if proposal:
        player,gap,_=proposal
        counts["proposed"]+=1
        counts["failedPick" if failed else "unknownPick" if target is None
               else "equal" if player==target else "wrong"]+=1
        counts["atZero"]+=int(gap==0)
        counts["lagMs"]+=gap
    return counts


def detail(p,c,receipts):
    links=[receipts[k]for k in p.get("related_events",[]) if k in receipts]
    t=Counter(dict.fromkeys(FIELDS,0))
    if len(links)!=1:
        return t
    receipt=links[0]
    checks=dict(single=True,mutual=p["id"] in receipt.get("related_events",[]),
                completion="outcome" not in receipt.get("ball_receipt",{}),
                team=receipt["team"]["id"]==p["team"]["id"]==c["team"]["id"],
                recipient=receipt.get("player",{}).get("id")==c["player"]["id"]==
                          p["pass"].get("recipient",{}).get("id"),
                passEnd=bool(receipt.get("location")) and receipt["location"]==p["pass"].get("end_location"),
                clock=receipt["timestamp"]==c["timestamp"],
                carryStart=bool(c.get("location")) and receipt.get("location")==c["location"])
    checks["allFields"]=all(checks.values())
    t.update({k:int(v)for k,v in checks.items()})
    return t


def game(events,expected,partition=True):
    receipts={r["id"]:r for r in events if r["type"]["name"]=="Ball Receipt*"}
    merged=Counter(dict.fromkeys(FIELDS,0))
    full={name:Counter()for name in trial.OPTIONS}
    gain={name:defaultdict(Counter)for name in ("carry","touch")}

    def finish(action,closest):
        if not action:
            return
        p,stop=action
        extra=direct(p,closest)
        for base,lite in (("carry","fewCarry"),("touch","fewTouch")):
            candidate=extra if extra and (base=="touch" or extra[2]) else None
            full[lite].update(result(p,candidate))
            full[base].update(result(p,None if stop else candidate))
            if candidate:
                if stop:
                    gain[base][stop].update(result(p,candidate))
                elif base=="carry":
                    merged.update(detail(p,closest,receipts))

    pending={}
    prior=None
    back=[]
    for row in events:
        period=row["period"]
        if period not in (1,2,3,4):
            continue
        if period!=prior:
            if not partition:
                finish(pending.pop(prior,None),None)
            elif period in pending:
                back.append(row["index"])
            prior=period
        recent=pending.setdefault(period,None)
        label=row["type"]["name"]
        if label in trial.TYPES:
            finish(recent,row)
            pending[period]=None
            if label=="Pass":
                fields=row["pass"]
                if fields.get("type",{}).get("name")!="Throw-in" and not fields.get("cross"):
                    pending[period]=[row,None]
        elif label in trial.STOP and recent and recent[1] is None:
            recent[1]=label
    for r in pending.values():
        finish(r,None)
    if not partition:
        return full
    for kind,totals in full.items():
        check(all(totals[k]==expected[kind][k]for k in TALLY),("independent pass",kind))
    for base,lite in (("carry","fewCarry"),("touch","fewTouch")):
        for k in ("proposed","equal","wrong","unknownPick","failedPick"):
            check(sum(n[k]for n in gain[base].values())+full[base][k]==full[lite][k],"omitted moves")
    check(merged["allFields"]<=merged["single"]<=full["carry"]["proposed"],"receipt covered")
    alt=game(events,None,False) if back else full
    sensitivity=dict(reopened=len(back),firstIndex=back[0] if back else None)
    for mode in trial.OPTIONS:
        for k in ("proposed","equal"):
            sensitivity[mode+"_"+k]=full[mode][k]-alt[mode][k]
    return dict(fields=dict(merged,proposals=full["carry"]["proposed"],**sensitivity),gains=gain)


def run():
    stamp=revision()
    source=trial.read()
    pins=trial.pins()
    results=[]
    start=time.monotonic()
    for index,g in enumerate(source["games"],1):
        raw=SB/f'events/{g["game"]}.json'
        output=CACHE/TAG/raw.name
        pin=pins[str(raw.relative_to(RAW))]
        if not output.exists():
            check(is_valid(raw,pin["size"],pin["digest"]),g["game"])
            save(output,dict(stamp=stamp,input=pin["digest"],data=game(load(raw),g)))
        info=load(output)
        check(info["stamp"]==stamp and info["input"]==pin["digest"],"crosscheck revision")
        results.append(dict(game=g["game"],**info["data"]))
        if index%500==0:
            print(index,len(source["games"]),round(time.monotonic()-start,2),flush=True)
    save(OUT/TAG/"study.json",dict(stamp=stamp,source=source["stamp"],games=results))
    sums=Counter()
    causes=Counter()
    for row in results:
        sums.update({k:v for k,v in row["fields"].items()if k!="firstIndex"})
        causes.update({k:q["proposed"] for k,q in row["gains"]["carry"].items()})
    print(sums,causes)


def read():
    value=load(OUT/TAG/"study.json")
    check(value["stamp"]==revision() and value["source"]==trial.revision() and len(value["games"])==3961,"checks")
    return value["games"]


if __name__=="__main__":
    run()
