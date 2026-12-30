"""Common soccer players in official annotations before and after re-registration."""
from __future__ import annotations

import argparse
import math
import tarfile

import numpy as np

from common import CACHE, OUT, file_hash, load, save
from football.pitch import project
from mot import FILE, length, members
import remap
import score_broadcast
import decision_trace
from score_field import quantile

TAG=remap.TAG
CELLS=remap.CELLS


def feet(ids,boxes):
    return np.array([[boxes[k][0]+boxes[k][2]*.5,boxes[k][1]+boxes[k][3]] for k in ids],dtype=float)


def mapped(camera,points,key="matrix"):
    result=project(np.asarray(camera[key],dtype=float),points)
    if result is None or not np.isfinite(result).all():
        raise ValueError("nonfinite projected positions")
    return result


def centre(values):
    return float(np.median(np.linalg.norm(values,axis=1)))


def transition(a,b,states,images,gt):
    # The full study uses adjacent frames. For a previously diagnosed rejection,
    # two direct observations may span additional frames. In that case the
    # update contrast is only the contribution of the final frame.
    u,v=states[a],states[b]
    i,j=u["i"],v["i"]
    previous,current=images[a],images[b]
    dt=v["t"]-u["t"]
    row=dict(i=i,j=j,dt=dt,t=v["t"],step=b-a,same=u["scene"]==v["scene"],mapped=u["mapped"] and v["mapped"],
             updated=v["updated"],checked=v["checked"],old=v["moving"] is not None,
             shared=len(gt[i].keys() & gt[j].keys()))
    if not row["same"] or not row["mapped"]:
        return row
    ball=previous["b"],current["b"]
    direct=all(len(q)>=6 and q[3] not in ("flow","air") for q in ball)
    if direct:
        x,y=ball
        row.update(screen=math.dist(x[:2],y[:2]),ball=math.dist(x[4:6],y[4:6]),
                   limit=3+40*dt,leap=math.dist(x[4:6],y[4:6])>3+40*dt)
        if row["old"]:
            frame=np.array([y[:2]])
            old=mapped(v,frame,"moving")[0]
            fresh=mapped(v,frame)[0]
            row.update(ballUpdate=math.dist(old,fresh),viaMotion=math.dist(old,x[4:6]))
    if row["shared"]<4:
        return row
    ids=sorted(gt[i].keys() & gt[j].keys())
    last,now=feet(ids,gt[i]),feet(ids,gt[j])
    xy0=mapped(u,last)
    xy1=mapped(v,now)
    delta=xy1-xy0
    row.update(pixel=centre(now-last),position=centre(delta),
               dx=float(np.median(delta[:,0])),dy=float(np.median(delta[:,1])))
    if row["old"]:
        motion=mapped(v,now,"moving")
        diff=xy1-motion
        if not row["updated"] and np.max(np.abs(diff))>1e-6:
            raise ValueError("unmarked registration change")
        row.update(registration=centre(diff), motion=centre(motion-xy0))
    return row


def score_cell(cell,seq,gt,signature,rules):
    path=remap.base(cell,seq)
    result=load(CACHE/TAG/cell/(seq+".json"))
    if (result["seq"],result["cell"],result["input"],result["revision"])!=(seq,cell,file_hash(path),signature):
        raise ValueError("camera trace mismatch")
    raw=load(path)
    pipeline=result["cameras"]
    images=[]
    for cam,(i,f) in zip(pipeline,raw["frames"],strict=True):
        if (cam["i"],cam["t"],cam["scene"],cam["mapped"])!=(i,f["t"],f["scene"],f["map"]):
            raise ValueError("camera clock conflict")
        images.append(f)
    ticks={round(q["t"],6):i for i,q in enumerate(pipeline)}
    if len(ticks)!=len(pipeline):
        raise ValueError("duplicate timestamps")
    data=[transition(i-1,i,pipeline,images,gt) for i in range(1,len(images))]
    cases=[]
    for r in rules["rows"]:
        if r["decision"]!="continuity":
            continue
        q=r["candidate"]
        a,b=(ticks[round(q[k],6)] for k in ("jumpFrom","jumpTo"))
        step=transition(a,b,pipeline,images,gt)
        if not step.get("leap") or abs(step["ball"]-q["jump"])>1e-7:
            raise ValueError("did not reproduce discontinuity")
        cases.append(dict(start=r["start"],end=r["end"],clip=rules["clip"],**step))
    save(OUT/TAG/cell/(seq+".json"),dict(seq=seq,cell=cell,samples=len(pipeline),
         events=len(result["events"]),frames=data,cases=cases))


def evaluate(limit=15):
    revision=remap.revision()
    if file_hash(FILE)!=score_broadcast.verify()[0]["archiveSha256"]:
        raise ValueError("changed films")
    with tarfile.open(FILE,"r:") as z:
        for seq in members()["soccer"][:limit]:
            n=length(z,seq)
            gt=score_broadcast.annotations(z,seq,n)
            for cell in CELLS:
                rules=load(OUT/decision_trace.TAG/cell/(seq+".json"))
                if rules["seq"]!=seq or rules["cell"]!=cell or rules["seal"]!=score_broadcast.SEAL_SHA:
                    raise ValueError("source mismatch")
                score_cell(cell,seq,gt,revision,rules)



def summary(turns):
    ranks=[p for p in turns if "position" in p]
    camera=[p for p in ranks if "registration" in p]
    changed=[p for p in camera if p["updated"]]
    gaps=[p for p in ranks if not p["old"]]
    same=[p for p in camera if not p["updated"]]
    hops=[p for p in ranks if p.get("leap")]
    def describe(group):
        moves=[p["position"] for p in group]
        observed=[p["motion"] for p in group if p.get("motion") is not None]
        update=[p["registration"] for p in group if p.get("registration") is not None]
        return dict(n=len(moves), median=quantile(moves), p90=quantile(moves,.9),
                    above={str(k):sum(d>k for d in moves) for k in (3,5,10)},
                    prior=quantile(observed), priorLarge=sum(d>5 for d in observed),
                    difference=quantile(update), shift=sum(d>5 for d in update),
                    aboveAndShift=sum(q["position"]>5 and q.get("registration",0)>5 for q in group),
                    jump=sum(bool(q.get("leap")) for q in group),
                    direct=sum("ball" in q for q in group))
    if len(same)+len(changed)+len(gaps)!=len(ranks):
        raise ValueError("missing camera status")
    return dict(pairs=len(turns),sameScene=sum(p["same"] for p in turns),
                mapped=sum(p["same"] and p["mapped"] for p in turns),commonPlayers=sum(p["shared"] for p in ranks),
                usable=describe(ranks), updated=describe(changed), carried=describe(same),
                reset=describe(gaps), leaps=describe(hops))


def documents(cell,limit=15):
    for seq in members()["soccer"][:limit]:
        q=load(OUT/TAG/cell/(seq+".json"))
        if q["seq"]!=seq or q["cell"]!=cell or len(q["frames"])+1!=q["samples"]:
            raise ValueError("incorrect sample accounting")
        yield q


def collect(limit=15):
    cells={}
    for name in CELLS:
        docs=list(documents(name,limit))
        result=summary([r for q in docs for r in q["frames"]])
        samples=sum(q["samples"]for q in docs)
        cases=[s for q in docs for s in q["cases"]]
        if limit==15:
            checks=decision_trace.combine(name)
            if checks["summary"]["continuity"]!=len(cases):
                raise ValueError("different rule data")
        cells[name]=dict(samples=samples,cases=cases,**result)
    return cells


def csv_rows():
    for name in CELLS:
        for i,q in enumerate(documents(name)):
            for p in q["frames"]:
                yield dict(cell=name,clip=i,seq=q["seq"],**p)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--limit",type=int,choices=range(1,16),default=15)
    args=cli.parse_args()
    evaluate(args.limit)
    for key,d in collect(args.limit).items():
        print(key,d["samples"],d["usable"]["above"],d["updated"]["n"],d["updated"]["above"],len(d["cases"]))

