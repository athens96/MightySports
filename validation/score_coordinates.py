"""Compare frozen decisions with the providers' independent event files."""
from __future__ import annotations
import argparse
import collections
import math
import statistics

from common import CACHE,OUT,load,save,ratio,rates,summarize
from feeds import BASE,games,source
from playback import path,versions
from reference import read
from matchers import binary,describe,pair,rate,wing
from coordinate_match import measure, measure_recoveries

TAG="passes"
DOUBLES=(.3,.6,1.,3.)


def variant(meta,rate,visible):
    return f"{meta['source']}-{rate}-"+("observed"if visible else "all")


def breakdown(labels,pairs,key):
    hit={j for _,j in pairs}
    counts=collections.Counter()
    good=collections.Counter()
    for j,q in enumerate(labels):
        value=q.get(key)
        if value is None:
            continue
        bucket=str(value)
        counts[bucket]+=1
        good[bucket]+=int(j in hit)
    return {label:dict(tp=good[label],ref=n,recall=ratio(good[label],n)) for label,n in counts.items()}


def timing(pred,refs,pairs,key):
    return [round(pred[i][key]-refs[j][key],5)for i,j in pairs]


def recoveries(meta,data,truth):
    if meta["source"]=="dfl":
        return {}
    pred=[e for e in data["events"]if e["type"]=="turnover"]
    is_m=meta["source"]=="metrica"
    refs=truth["recoveries"] if is_m else [dict(q,t=q["start"]) for q in truth["possession"] if q["begin"]=="recovery"]
    p=pair(pred,refs,fields=("scene","side","track"),times=("t",))
    if is_m:
        check=measure_recoveries(data["events"],refs)
        if check["matched"]!=len(p):
            raise ValueError("recovery count disagrees with existing reference scorer")
    out=dict(recovery=rate(pred,refs,p))
    if not data["board"]:
        return out
    turns={q["id"]:q for q in data["board"]["changes"]}
    out["transitionCounts"]=dict(collections.Counter(t["status"] for t in turns.values()))
    if is_m:
        return out
    # Does a player from the former side have a recorded possession in the next 5 s?
    # An event log alone cannot certify continuous play during gaps, so only test if
    # explicit subsequent possession/reception evidence spans the observation window.
    holds=sorted(truth["possession"],key=lambda q:q["start"])
    check=[]
    evidence=[]
    for i,j in p:
        turn=turns.get(pred[i]["id"])
        if not turn or turn["status"] not in ("regained","retained"):
            continue
        t=refs[j]["start"]
        end=t+5.
        next_hold=[q for q in holds if t<=q["start"]<=end and q["scene"]==refs[j]["scene"]]
        if not next_hold:
            continue
        gain=next((q for q in next_hold if q["side"]==turn["side"] and q["start"]>t),None)
        if not gain and max(q["end"]for q in next_hold)<end:
            continue
        observed=turn["status"]=="regained"
        check.append((observed,gain is not None))
        if observed and gain:
            evidence.append(int(turn["regainPlayer"]==gain["track"] and abs(turn["regain"]-gain["start"])<=.600001))
    out.update(regainInFive=binary(check),regainIdentity=sum(evidence))
    return out


def tactics(data,refs,pred,pairs,raw):
    routes={q["id"]:q for q in data["board"]["routes"]}
    if len(routes)!=len(data["board"]["routes"]):
        raise ValueError("duplicate route")
    visible=[(routes.get(pred[i]["id"]),refs[j])for i,j in pairs]
    usable=[(q,r)for q,r in visible if q and q["valid"]]
    dist=[round(q["length"]-r["metres"],4)for q,r in usable if r.get("metres") is not None]
    calls=[e for e in pred if e["id"] in routes and routes[e["id"]]["valid"]]
    board=dict(ledger= rates(len(usable),len(calls),len(refs)),routes=len(routes),
               length=describe(dist),lengthErrors=dist,
               incompleteRoute=dict(collections.Counter((q["reason"] if q else "미등록")for q,r in visible if not q or not q["valid"])))
    if "wings" not in raw:
        return board
    predicted=data["board"]["wings"]
    labels=raw["wings"]
    wing_matches=wing(predicted,labels)
    board.update(wing=rate(predicted,labels,wing_matches),
                 wingInside=rate(predicted,labels,wing(predicted,labels,tol=0)),
                 wingRunnerOnly=rate(predicted,labels,wing(predicted,labels,runner_only=True)),
                 wingPair=rate(predicted,labels,wing(predicted,labels,exact=False)),
                 wingReference=breakdown(labels,wing_matches,"kind"),
                 wingCarrierMissing=sum(q["other"]is None for q in labels),
                 wingCount=dict(collections.Counter(q["kind"]for q in predicted)))
    known=[r for r in refs if r["line"] is not None]
    matched_label=sum(r["line"]is not None for _,r in visible)
    considered=[(q,r)for q,r in usable if r["line"] is not None and q["breaks"] is not None]
    agree=binary((len(q["breaks"])>0,r["line"]) for q,r in considered)
    # The vendor reports a net (possibly negative) number. Compare only forward
    # passes with both values available. A nonzero count need not break a line.
    gaps=[q["bypass"]-r["bypass"] for q,r in usable if q["bypass"]is not None
          and r["bypass"]is not None and r["direction"]=="forward"]
    types=[int(r["lineType"]in q["breaks"])for q,r in considered if q["breaks"]and r["lineType"]]
    board.update(line=agree,lineKnown=len(known),lineMatched=matched_label,linePositive=sum(q["line"]for q in known),
                 lineCalls=sum(bool(q["breaks"])for q in routes.values()),lineTypeFound=sum(types),lineTypeN=len(types),
                 bypass=describe(gaps),bypassErrors=gaps)
    return board


def score(meta,data,raw):
    pred=[e for e in data["events"] if e["type"]=="pass"]
    refs=raw["passes"]
    m=meta["source"]=="metrica"
    times=("from","t")if m else ("from",)
    matched={tol:pair(pred,refs,tol=tol,times=times)for tol in DOUBLES}
    pairs=matched[.6]
    if m and measure(data["events"],refs)["matched"]!=len(pairs):
        raise ValueError("pass count disagrees with existing scorer")
    if len({q["id"]for q in pred})!=len(pred):
        raise ValueError("event ID must be unique")
    release=timing(pred,refs,pairs,"from")
    relaxed=timing(pred,refs,matched[3.],"from")
    labels={"summary":raw["summary"],"total":len(refs)}
    out=dict(key=meta["key"],title=meta["title"],source=meta["source"],counts=data["counts"],rate=data["rate"],
             visible=data["visible"],reference=labels,primary=rate(pred,refs,pairs),
             byTolerance={str(k):rate(pred,refs,p)for k,p in matched.items()},
             release=describe(release),releaseErrors=release,nearby=describe(relaxed),
             nearbyMedian=statistics.median(relaxed)if relaxed else None,
             releaseOnly=rate(pred,refs,pair(pred,refs)),**recoveries(meta,data,raw))
    if m:
        err=timing(pred,refs,pairs,"t")
        out.update(reception=describe(err),receptionErrors=err)
    if meta["source"]=="dfl":
        off=raw["summary"]["kickoffOffsets"]
        aligned=[{**r,"from":r["from"]-off[r["scene"]-1]} for r in refs]
        out["kickoffOnly"]=rate(pred,refs,pair(pred,aligned))
    out["aliasMatches"]=sum(refs[j].get("alias",False) for i,j in pairs)
    if data["board"]:
        out.update(tactics(data,refs,pred,pairs,raw))
    out["recallBy"]={k:breakdown(refs,pairs,k)for k in ("side","scene","height","distance","kind","openPlay","direction","hand","phase","matched")}
    diag=[dict(row,metresBand=("under5" if row["metres"]<5 else "5–15" if row["metres"]<15 else "15–30" if row["metres"]<30 else "30–51" if row["metres"]<51 else "51+"))if row.get("metres") is not None else row for row in refs]
    out["recallBy"]["metresBand"]=breakdown(diag,pairs,"metresBand")
    # Preserve the whole relation so denominators and timing can be audited after a run.
    evidence={"labels":refs,"pairs":pairs,"predictions":pred}
    return out,evidence


def run(keys,rates_to_test):
    revision=versions()
    for k in keys:
        meta=load(BASE/(k+".json"))
        raw=read(meta)
        for hz in rates_to_test:
            if hz>meta["rate"]:
                continue
            for vis in ([True,False] if meta["source"]=="skill"else [False]):
                folder=variant(meta,hz,vis)
                data=load(path(k,hz,vis))
                if data["version"]["impl"]!=revision or (data["key"],data["visible"],data["rate"])!=(k,vis,hz):
                    raise ValueError(k)
                row,evidence=score(meta,data,raw)
                save(CACHE/"evidence"/folder/(k+".json"),evidence)
                save(OUT/TAG/folder/(k+".json"),row)
                q=row["primary"]
                print(folder,k,q["tp"],q["pred"],q["ref"],q["precision"],q["recall"],row["nearbyMedian"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("keys",nargs="*")
    parser.add_argument("--rates",nargs="+",type=int,default=[10])
    args=parser.parse_args()
    run(args.keys or games(),args.rates)

