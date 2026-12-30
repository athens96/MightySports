"""Game, person, and individual restart-aware possession-change rows for the report."""
from __future__ import annotations
from collections import Counter

from common import OUT,load
from groningen import QUALITY
from groningen_replay import destination,RATES
from score_groningen import TAG,SETTINGS,DECIDED,correlation


def dataset(hz):
    a=load(OUT/TAG/f"{hz}.json")
    if a["rate"]!=hz:
        raise ValueError("Groningen sampling mismatch")
    return a


def classify(ref,p):
    if ref is None:
        return "extra"
    if p is None:
        return "missing"
    if ref["status"]not in DECIDED:
        return "censored"
    if p["status"]not in DECIDED:
        return "held"
    if ref["status"]!=p["status"]:
        return "different"
    if ref["recovery"]is not None and abs(ref["recovery"]-p["recovery"])>.6000001:
        return "lateOrEarly"
    return "agree"


def mini_rows(x):
    result=[]
    for w in x["rows"]:
        r=w["ref"]
        first=w["normal"]
        actual=w["keeper"]
        when=r or first
        item=dict(half=when["scene"],side=when["side"],source=r["t"]if r else None,
                  reference=r["status"]if r else None,regain=r["recovery"]if r else None,
                  app=first["t"]if first else None,
                  normal=first["status"]if first else None,keeper=actual["status"]if actual else None)
        for tag in SETTINGS:
            p=w[tag]
            item[tag+"Class"]=classify(r,p)
            item[tag+"At"]=p["recovery"]if p else None
            item[tag+"Reason"]=p["reason"]if p else None
        result.append(item)
    for tag in SETTINGS:
        stats=x["scores"][tag]
        c=Counter(r[tag+"Class"]for r in result)
        assert c["extra"]==stats["base"]["fp"]and c["missing"]==stats["base"]["fn"]
        assert c["agree"]+c["lateOrEarly"]==stats["right"]
        assert c["different"]+stats["right"]==stats["known"]["n"]
    return sorted(result,key=lambda r:(r["half"],r["source"]if r["source"]is not None else r["app"]))


def profiles(data):
    people=[]
    for row in data["people"]:
        seq=[None]*20
        for item in data["intervals"]:
            if item["id"]==row["id"]:
                seq[item["slot"]]=[item["ref"],item["value"],int(item["valid"])]
        assert sum(v is not None for v in seq)==row["windows"]
        people.append(dict(**row,parts=seq))
    active=[q for q in people if q["windows"]==20]
    assert len(active)==16
    assert all(v["value"] is not None for v in people)
    return dict(players=people,overall=data["overall"],windows=data["five"],omitted=data["excluded"],
                allBins=dict(n=len(active),rank=correlation([v["value"]for v in active],[v["ref"]for v in active])),
                tooShort=sum(q["value"]<q["ref"]for q in people))


def collect():
    info=load(QUALITY)
    q={k:v for k,v in info.items()if k not in ("version","source","ref","kpi")}
    study={}
    for hz in RATES:
        d=dataset(hz)
        ch=d["changes"]
        assert len(ch["rows"])==ch["scores"]["normal"]["base"]["ref"]+ch["scores"]["normal"]["base"]["fp"]
        study[str(hz)]=dict(changes={**ch,"rows":mini_rows(ch)},
                            gross=profiles(d["gross"]),net=profiles(d["net"]))
    return dict(quality=q,conditions=study)


def physical_csv():
    for hz in RATES:
        d=dataset(hz)
        for scope in ("gross","net"):
            for unit in ("people","intervals"):
                for a in d[scope][unit]:
                    valid=a.get("valid",True)
                    yield dict(hz=hz,scope=scope,team=a["side"],tracking_id=a["id"],
                               section=a.get("label","total"),header_ok=valid,
                               listed_m=a["ref"],observed_m=a["value"],
                               diff_m=round(a["value"]-a["ref"],6)if a["value"] is not None else None,
                               visible_samples=a["visible"],tracked_s=a["tracked"],
                               raw_samples_m=a["raw"],before_short_filter_m=a["longer"],
                               short_filter_m=a["suppressed"],off_pitch_frames=a["outside"],
                               speed_exclusions=a["fastGaps"],listed_gross_0_7kmh_m=a["grossLowSpeed"])


def changes_csv():
    for hz in RATES:
        ch=dataset(hz)["changes"]
        signals={(p["scene"],p["id"]):p for h in (1,2)for p in load(destination(hz,h,False))["losses"]}
        for w in ch["rows"]:
            r,p,s=w["ref"],w["normal"],w["signal"]
            when=r or p
            if s is not None:
                assert s==signals.pop((s["scene"],s["id"]))
            row=dict(hz=hz,half=when["scene"],lost_team=when["side"],
                     reference_s=r["t"]if r else None,reference_result=r["status"]if r else None,
                     reference_recovery=r["recovery"]if r else None,
                     signal_id=s["id"]if s else None,signal_s=s["t"]if s else None,
                     visible_id=p["id"]if p else None,visible_s=p["t"]if p else None,
                     known_s=p["known"]if p else None)
            for tag in SETTINGS:
                pred=w[tag]
                row[tag+"_link"]=classify(r,pred)
                for key in ("status","reason","recovery","confirmed","samples","field","balls","control","last"):
                    row[tag+"_"+key]=pred.get(key)if pred else None
            yield row
        # The low-level contact and UI ledgers have independent one-to-one matches.
        assert len(signals)==ch["initial"]["fp"]
        for p in signals.values():
            yield dict(hz=hz,half=p["scene"],lost_team=p["side"],signal_id=p["id"],signal_s=p["t"],
                       normal_link="signalOnly",keeper_link="signalOnly")
