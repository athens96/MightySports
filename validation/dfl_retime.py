"""Paired, post-hoc DFL clock audit. External labels never enter the detector."""
from __future__ import annotations

from datetime import timezone
import math

import duckdb
import numpy as np

from common import CACHE,HERE,RAW,OUT,guard,load,save
from feeds import BASE,games,source
from reference import dfl
from matchers import pair,rate,describe

KINDS={"pass","cross","throw_in","goalkick","freekick_short","corner_crossed","corner_short","freekick_crossed"}
TOL=(.2,.6,1.,3.)
HZ=(10,5,25)
TAG="elastic"
SIDES={"A":"away","H":"home"}
JOINS={"clock":["scene","side"],"sender":["scene","side","track"]}


def events(path):
    with duckdb.connect(config={"threads":1})as db:
        cursor=db.execute("select * from read_parquet(?)",[str(path)])
        fields=[v[0] for v in cursor.description]
        return [dict(zip(fields,r,strict=True)) for r in cursor.fetchall()]


def connect(meta,original,external):
    """Check in source order, including records without an assigned frame."""
    clocks=meta["clocks"]
    zero=clocks[0]["utc"]
    by_time=sorted(original,key=lambda q:(q["scene"],q["from"]))
    if len({q["id"]for q in original})!=len(original) or len({(q["scene"],q["from"])for q in original})!=len(original):
        raise ValueError("ambiguous source event")
    independent=all("utc_timestamp" in x for x in external)
    selected=[x for x in external if x["spadl_type"]in KINDS and x["success"]]
    pairs=[]
    for a,b in zip(by_time,selected,strict=True):
        person=meta["players"][a["track"]-1]
        expected=f'{SIDES[a["side"]]}_{person["number"]}'
        if b["player_id"]!=expected or b["period_id"]!=a["scene"] or person["side"]!=a["side"]:
            raise ValueError(("shirt / period disagreement",a["id"]))
        if independent:
            stamp=b["utc_timestamp"]
            if stamp is None or stamp.tzinfo is not None or (
                round((stamp.replace(tzinfo=timezone.utc).timestamp()-zero)*1000)!=round(a["from"]*1000)
            ):
                raise ValueError(("UTC mismatch",a["id"]))
        frame=b["frame_id"]
        if frame is None:
            continue
        clock=clocks[a["scene"]-1]
        if not clock["first"]<=frame<=clock["last"] or frame!=int(frame):
            raise ValueError(("invalid external index",frame))
        t=round(clock["utc"]-zero+(frame-clock["first"])/25,3)
        pairs.append((a,{**a,"from":t}))
    return independent,pairs


def distances(meta,tracks,pairs):
    # Map through the same actual 25 Hz feed that generated the input stream.
    starts={c["period"]:int(np.flatnonzero(tracks["period"]==c["period"])[0])for c in meta["clocks"]}
    xy,times,period=tracks["xy"],tracks["t"],tracks["period"]
    scale=np.array(meta["pitch"])/np.array([105.,68.])
    def nearest(q):
        h=q["scene"]
        start=starts[h]
        i=start+round(25*(q["from"]-times[start]))
        if not 0<=i<len(times) or period[i]!=h or abs(times[i]-q["from"])>.020001:
            return None,None
        d=np.linalg.norm((xy[i,0]-xy[i,q["track"]])*scale)
        return i,float(d)if math.isfinite(d)else None
    output=[]
    for a,b in pairs:
        _,p=nearest(a)
        k,q=nearest(b)
        if k is None or abs(b["from"]-times[k])>1e-6:
            raise ValueError("external frame not on coordinate clock")
        if p is not None and q is not None:
            output.append([p,q])
    return output


def assess(pred,pairs,full):
    result={}
    caught=[]
    for j,clock in enumerate(("utc","aligned")):
        refs=[p[j]for p in pairs]
        mt=pair(pred,refs)
        caught.append({refs[i]["id"]for _,i in mt})
        q=rate(pred,refs,mt)
        if full:
            q["byWindow"]={str(round(1000*d)):len(pair(pred,refs,tol=d))if d!=.6 else q["tp"]for d in TOL}
            q.update({k:len(pair(pred,refs,fields=v))for k,v in JOINS.items()})
            assert q["clock"]>=q["sender"]>=q["tp"]
        result[clock]=q
    a,b=caught
    return dict(**result,both=len(a&b),utcOnly=len(a-b),alignedOnly=len(b-a),neither=len(pairs)-len(a|b))


def compare(key):
    meta=load(BASE/(key+".json"))
    original=dfl(meta)["passes"]
    direct,pairs=connect(meta,original,events(RAW/"sportec"/(key+".parquet")))
    assert (key=="J03WR9")== (not direct)
    offsets=[round(b["from"]-a["from"],3)for a,b in pairs]
    with np.load(BASE/(key+".npz"))as tracks:
        checks=distances(meta,tracks,pairs)
    start={c["period"]:c["utc"]-meta["clocks"][0]["utc"]for c in meta["clocks"]}
    def outside(q):
        return q["from"]>=start[q["scene"]]+303
    def evaluation(hz):
        doc=load(CACHE/"evidence"/f"dfl-{hz}-all"/(key+".json"))
        if doc["labels"]!=original:
            raise ValueError("unexpected reference drift")
        pred=doc["predictions"]
        return dict(all=assess(pred,pairs,True),
                    later=assess([x for x in pred if outside(x)],[x for x in pairs if outside(x[0])],False))
    return dict(key=key,direct=direct,original=len(original),available=len(pairs),missing=len(original)-len(pairs),
                shifts=offsets,distances=checks,byRate={str(h):evaluation(h) for h in HZ})


def run():
    guard(TAG,[HERE/f for f in ("ELASTIC.md","dfl_retime.py","feeds.py","reference.py","matchers.py")])
    found=[]
    for key in games():
        if source(key)!="dfl":
            continue
        game=compare(key)
        found.append(game)
        save(OUT/TAG/(key+".json"),game)
        p=game["byRate"]["10"]["all"]
        print(key,game["original"],game["missing"],describe(game["shifts"])["medianAbs"],
              p["utc"]["tp"],p["aligned"]["tp"],p["aligned"]["sender"],p["aligned"]["clock"],flush=True)
    assert len(found)==7 and sum(x["missing"]for x in found)==38 and sum(x["available"]for x in found)==4693


if __name__=="__main__":
    run()

