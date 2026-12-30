"""Audit actual PlayLog control-transfer candidates, using Python return events.

Collect locals only on returns from the installed step method. Do not patch
production functions. Check that tracing neither changes any emission nor
creates candidates and that all recorded passes/turnovers are accounted for.
The adjudicator and labels are not present during the event replay.
"""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
from itertools import pairwise
from math import dist
import sys
import tarfile

from common import CACHE, OUT, file_hash, load, save
import broadcast_controls as ctl
from football.game import PlayLog
from mot import FILE, TAG as MOT, members
from mot_detail import DETAIL
import score_broadcast as review
import score_controls as grid

TAG = "decision-trace"
CATEGORIES = ("linked", "team", "time", "samples", "gap", "length", "speed", "displacement",
              "shot", "continuity", "dribble", "roll", "otherRule", "noCandidate")
# A refused transfer is further separated by its actual returned explanation.
REASONS = {
    "공의 추정 위치가 연속되지 않음":"continuity",
    "한 선수의 드리블과 구분할 근거 부족":"dribble",
    "공의 출발·도착 위치 근거 부족":"samples",
    "출발 전후 공이 두 선수의 발에서 떨어진 채 그대로 통과":"roll",
    "공이 수신자 발에서 떨어진 채 같은 방향으로 통과":"roll",
    "수신 전후 공의 속력과 방향이 유사한 고속 통과":"roll",
}


def gate(row):
    # Order here mirrors the short-circuit gate in PlayLog, excluding
    # transfer_issue(), whose return value is read verbatim in inspect_step().
    if not .08-1e-6 <= row["span"] <= 2.6:
        return "time"
    if row["points"] < 3 or not row["ends"]:
        return "samples"
    if row["maxGap"]>.5:
        return "gap"
    if not 2.1<=row["length"]<51:
        return "length"
    if row["length"]/(row["span"]+.24)>=38:
        return "speed"
    if row["travel"]<=(1.55 if row["same"] else 2.5):
        return "displacement"
    if row["afterShot"]:
        return "shot"
    return None


def inspect_step(v):
    before=v["prev"]
    log=v["self"]
    start=before["end"]
    arrival=start+v["span"]
    tail=v["tail"]
    row=dict(scene=log.scene, track=before["id"], other=v["idx"], known=v["t"],
             same=v["side"]==before["side"], span=v["span"], length=v["length"],
             points=len(tail), ends=bool(tail and tail[0][0]==start and abs(tail[-1][0]-arrival)<1e-7),
             maxGap=max((b[0]-a[0] for a,b in pairwise(tail)),default=0.),
             travel=dist(tail[0][1],tail[-1][1]) if tail else 0.,afterShot=log.last_shot>=start,
             why=v.get("why"), **{"from":start,"t":arrival})
    primary=gate(row)
    if ("why" in v) != (primary is None):
        raise ValueError("predicate and actual transfer test disagree")
    if row["why"]=="공의 추정 위치가 연속되지 않음":
        samples=[f for f in log.recent if start<=f["t"]<=log.touch["t"]
                 and len(f["b"])>=6 and f["b"][3] not in ("flow","air")]
        jumps=[(dist(p["b"][4:6],q["b"][4:6]),3+40*(q["t"]-p["t"]),p["t"],q["t"])
               for p,q in pairwise(samples)]
        # Only inspect the first jump rejected by the product.
        length,allowed,left,right=next(x for x in jumps if x[0]>x[1])
        row.update(jump=length, allowed=allowed, jumpFrom=left, jumpTo=right)
    row["emitted"]=primary is None and not row["why"]
    row["rule"]=("team" if not row["same"] else primary or
                 (REASONS.get(row["why"],"otherRule") if row["why"] else "linked"))
    return row


def capture(frames):
    log=PlayLog()
    candidates=[]
    confirmed={}
    def observe(f,what,value):
        if what=="return" and f.f_code is PlayLog.step.__code__ and "tail" in f.f_locals:
            candidates.append(inspect_step(f.f_locals))
    previous=sys.getprofile()
    try:
        sys.setprofile(observe)
        for i,f in frames:
            log.step(deepcopy(f))
            if log.controls and log.controls[-1][0]==f['t']:
                _,who,side,at=log.controls[-1]
                if (who,side,at)!=(log.touch['id'],log.touch['side'],log.touch['t']) or log.touch['n']<2:
                    raise ValueError('invalid control')
                confirmed[f['t']]=(who,side,at,log.touch['n'],log.scene)
    finally:
        sys.setprofile(previous)
    emitted=[c for c in candidates if c["emitted"]]
    actual=[e for e in log.events if e["type"] in ("pass","turnover")]
    for turn,record in zip(emitted,actual,strict=True):
        same=record["type"]=="pass"
        first,second=(record["track"],record["other"]) if same else (record["other"],record["track"])
        if ((turn["scene"],turn["known"],turn["track"],turn["other"],turn["same"])!=(
                record["scene"],record["known"],first,second,same)
                or any(abs(record[k]-turn[k])>=1e-7 for k in review.TIMES)):
            raise ValueError("tracing changed emission")
    return candidates, log.events, confirmed


def disjoint(audit, traces):
    refs = audit["reviewed"]
    calls = [c for c in traces if c["rule"]=="linked"]
    for trace,record in zip(calls,audit["inferred"],strict=True):
        if any(trace[k]!=record[k] for k in ("first","last","passer","receiver","track","other","known")):
            raise ValueError("candidate output differs")
    remaining=[(i,q) for i,q in enumerate(refs) if q["match"] is None]
    blocked=[q for q in traces if q["rule"]!="linked"]
    matches = review.treatments(blocked, [r for i,r in remaining])
    paired = {remaining[j][0]:blocked[index] for j,index in matches.items()}
    rows=[]
    for i,r in enumerate(refs):
        mark = r["match"]
        found = calls[mark] if mark is not None else paired.get(i)
        fail = next((name for name in review.STAGES if not r["both"][name]), "chain")
        rows.append(dict(start=r["start"],end=r["end"],grade=r["quality"],
                         passer=r["passer"],receiver=r["receiver"],narrow=fail,
                         decision=found["rule"] if found else "noCandidate",candidate=found))
    count = Counter(r["decision"]for r in rows)
    if count["linked"]!=audit["counts"]["linked"] or len(rows)!=audit["counts"]["labels"]:
        raise ValueError("audit linkage")
    return dict(rows=rows,summary=dict(count),examined=len(traces),candidates=dict(Counter(c["rule"] for c in traces)))



def signals(rows,frames,confirmed,index,hz):
    def sample(f,event):
        if not f["map"] or f["state"]!="play":
            return "."
        ball=f["b"]
        if not ball:
            return "x"
        if len(ball)<6 or ball[3] in ("air","flow"):
            return "~"
        owner=f.get("owner")
        if owner is None:
            return "o"
        who=index[round(f["t"]*hz)][1].get(owner)
        token = ("s" if who==event["passer"] else "r" if who==event["receiver"]
                 else "p" if who is not None else "u")
        return token.upper() if f["t"] in confirmed else token

    for row in rows:
        a,b=(row["start"]-1)/25,(row["end"]-1)/25
        view=[f for i,f in frames if a-.600001<=f["t"]<=b+1.100001]
        codes="".join(sample(f,row) for f in view)
        if len(codes)!=round((view[-1]["t"]-view[0]["t"])*hz)+1:
            raise ValueError("grid not contiguous")
        release=set()
        reception=set()
        for t,(actor,side,at,n,scene) in confirmed.items():
            if abs(t-a)<=.600001 and index[round(t*hz)][1].get(actor)==row["passer"]:
                release.add((scene,side))
            if abs(at-b)<=.600001 and n==2 and index[round(at*hz)][1].get(actor)==row["receiver"]:
                reception.add((scene,side))
        if row["decision"]=="linked" and not release&reception:
            raise ValueError("successful pass without both controls")
        row.update(strip=codes,clockStart=round(view[0]["t"]*hz),sent=bool(release),got=bool(reception),
                   confirmedTogether=bool(release&reception))


def measure(cells):
    meta,refs,notes=review.verify()
    if file_hash(FILE)!=meta["archiveSha256"]:
        raise ValueError("changed archive")
    with tarfile.open(FILE,"r:") as z:
        for cell in cells:
            mode,hz=ctl.config(cell)
            if cell in ctl.BASELINES:
                root = CACHE/(DETAIL if mode=="detail" else f"{MOT}-soccer")
            else:
                root = CACHE/ctl.TAG/cell
            validated=grid.combine(cell)
            for clip,seq in enumerate(members()["soccer"]):
                doc=load(root/(seq+".json"))
                outcome=validated["clips"][clip]
                if ((doc["seq"],doc["signature"],doc["digest"],doc["n"])!=(
                        seq,outcome["model"],meta["archiveSha256"],outcome["n"])):
                    raise ValueError("different predictions")
                frames=doc["frames"]
                traces,events,confirmed=capture(frames)
                if "events" in doc:
                    if events!=doc["events"]:
                        raise ValueError("different events")
                else:
                    repeat=PlayLog()
                    for idx,f in frames:
                        repeat.step(deepcopy(f))
                    if events!=repeat.events:
                        raise ValueError("profile affected PlayLog")
                # Map both touches only after the analysis has completed.
                gt=review.annotations(z,seq,doc["n"])
                index={round(frame["t"]*hz):(i,review.identify(frame,gt[i]))for i,frame in frames}
                if len(index)!=len(frames):
                    raise ValueError("conflicting trace time")
                for q in traces:
                    a,b=(index[round(q[k]*hz)] for k in review.TIMES)
                    if any(abs(round(q[k]*hz)-q[k]*hz)>1e-6 for k in review.TIMES):
                        raise ValueError("trace time outside clock grid")
                    q.update(first=a[0],last=b[0],passer=a[1].get(q["track"]),receiver=b[1].get(q["other"]))
                result=disjoint(outcome,traces)
                signals(result['rows'],frames,confirmed,index,hz)
                save(OUT/TAG/cell/(seq+".json"),dict(cell=cell,seq=seq,clip=clip,seal=review.SEAL_SHA,**result))
            print(cell,combine(cell)["summary"],flush=True)


def merge(items,field):
    totals=Counter()
    for s in items:
        totals.update(s[field])
    if not set(totals)<=set(CATEGORIES):
        raise ValueError("unknown diagnostic")
    return {k:totals[k] for k in CATEGORIES}


def combine(cell):
    cells=[load(OUT/TAG/cell/(seq+".json")) for seq in members()["soccer"]]
    _,refs,_=review.verify()
    for clip,q in enumerate(cells):
        if (q["cell"],q["clip"],q["seq"],q["seal"])!=(cell,clip,members()["soccer"][clip],review.SEAL_SHA):
            raise ValueError("wrong decision trace")
        for item,ref in zip(q["rows"],refs[clip],strict=True):
            if any(item[k]!=ref[k] for k in ("start","end","passer","receiver")):
                raise ValueError("wrong label")
    summary=merge(cells,"summary")
    total=merge(cells,"candidates")
    unlinked=Counter(r["narrow"] for q in cells for r in q["rows"] if r["decision"]=="noCandidate")
    if (sum(summary.values())!=78 or sum(unlinked.values())!=summary["noCandidate"] or
            sum(total.values())!=sum(v["examined"]for v in cells)):
        raise ValueError("bad diagnostic denominators")
    gates=Counter()
    for q in cells:
        for r in q["rows"]:
            if r["decision"]!="noCandidate":
                continue
            if not r["sent"] and not r["got"]:
                gates["none"]+=1
            elif not r["sent"]:
                gates["noSend"]+=1
            elif not r["got"]:
                gates["noReceive"]+=1
            elif not r["confirmedTogether"]:
                gates["different"]+=1
            else:
                gates["separate"]+=1
    if sum(gates.values())!=summary["noCandidate"]:
        raise ValueError("control count")
    return dict(summary=summary,examined=total,earliest=dict(unlinked),controls=dict(gates),clips=cells)


def collect():
    data={key:combine(key) for key in grid.ORDER}
    changes=[]
    for left,right in grid.PAIRS:
        lost,gained=Counter(),Counter()
        for x,y in zip(data[left]["clips"],data[right]["clips"],strict=True):
            for u,v in zip(x["rows"],y["rows"],strict=True):
                if u["decision"]=="linked" and v["decision"]!="linked":
                    lost[v["decision"]]+=1
                if u["decision"]!="linked" and v["decision"]=="linked":
                    gained[u["decision"]]+=1
        changes.append(dict(left=left,right=right,lost=dict(lost),gained=dict(gained)))
    return dict(cells=data,changes=changes)


def csv_rows(data):
    for key in grid.ORDER:
        mode,hz=ctl.config(key)
        for clip in data["cells"][key]["clips"]:
            for r in clip["rows"]:
                details=r["candidate"]or {}
                yield dict(cell=key,mode=mode,hz=hz,clip=clip["clip"],seq=clip["seq"],
                           **{k:v for k,v in r.items()if k not in ('candidate','strip','clockStart')},
                           **{"candidate_"+k:v for k,v in details.items()})


if __name__=="__main__":
    import argparse
    cli=argparse.ArgumentParser()
    cli.add_argument("--cells",nargs="+",choices=grid.ORDER,default=grid.ORDER)
    measure(cli.parse_args().cells)

