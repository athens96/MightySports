"""Locate an excerpt without using tagged completed passes or receptions. See PAN_LINKS.md."""
from __future__ import annotations

import argparse
from collections import Counter
import time
import numpy as np

from common import RAW, OUT, CACHE, SOCCER, HERE, file_hash, guard, load, save
import panorama_media as media
import pan_lens as lens
import pan_nodes as src
from pan_nodes import require

TAG="pan-links"
PILOT="118576"
MOTION=(-60,-30,-1,0,1,30,60)
LABELS=("flat4","flat6","flat16","plane","spline","angular","cylinder")


def version():
    return guard(TAG,[HERE/n for n in ("pan_links.py","pan_lens.py","pan_nodes.py","PAN_LINKS.md",
                    "panorama_media.py","panorama_bas.py")]+
                    [SOCCER/"src/football"/n for n in ("anchors.py","pitch.py")])


def statistics(values):
    arr=np.asarray(values,dtype=float)
    finite=arr[np.isfinite(arr)]
    quantile=lambda q:round(float(np.quantile(finite,q)),5) if len(finite)else None
    return dict(n=len(arr),answered=len(finite),withinOne=int(np.sum(finite<=1)),
                withinThree=int(np.sum(finite<=3)),median=quantile(.5),p90=quantile(.9),
                mean=round(float(finite.mean()),5) if len(finite)else None)


def projections(xy,uv,wh):
    idx=lens.spread(xy,16)
    test=np.setdiff1d(np.arange(len(uv)),idx)
    transform={}
    for n in (4,6,16):
        subset=idx[:n]
        transform["flat"+str(n)] = lens.flat(xy[subset],uv[subset],wh)
    transform.update(plane=lens.direct(xy[idx],uv[idx]),spline=lens.tps(xy[idx],uv[idx]))
    for camera in ("angular","cylinder"):
        transform[camera]=lens.inverse(xy[idx],uv[idx],wh,camera)
    output={}
    for k,model in transform.items():
        prediction=model(uv[test]) if model else np.full((len(test),2),np.nan)
        distance=np.linalg.norm(prediction-xy[test],axis=1)
        lines=[None if not np.isfinite(z).all()else np.round(z,4).tolist()for z in prediction]
        output[k]=dict(**statistics(distance),example=lines)
    return dict(labels=xy[idx].tolist(),test=xy[test].tolist(),total=len(xy),results=output)


def coordinates(meta):
    field,image=lens.references(meta,load(src.paths(meta["seq"])[0]))
    wh=np.array([meta["width"],meta["height"]])
    ref=media.table(meta)
    points=ref[...,:2]+ref[...,2:]*[.5,1.]
    xy=lens.tps(field,image)(points)
    require(xy.shape==(meta["n"],22,2) and np.isfinite(xy).all(),"unexpected warp")
    return xy, projections(field,image,wh)


def frames(rows):
    times=np.array([(q["ms"]+20)//40 for q in rows],dtype=int)
    positions=np.array([q["point"]for q in rows],dtype=float).reshape(-1,2)
    require(np.all(np.diff(times)>=0),"unsorted event clock")
    return times,positions


def candidates(half,events,players,through):
    pts=[q for q in events if not q["hide"]]
    times,xy=frames(pts)
    last=through//40-len(players)+1
    if last<0 or len(times)<20:
        return []
    steps=np.arange(0,last+1,25)
    start=np.searchsorted(times,steps)
    end=np.searchsorted(times,steps+len(players))
    found=[]
    for j in np.flatnonzero(end-start>=20):
        idx=slice(start[j],end[j])
        native=times[idx]-steps[j]
        d=players[native]-xy[idx,None,:]
        gap2=np.sum(d*d,axis=2).min(axis=1)
        value=float(np.exp(-gap2/18.).mean())
        found.append(dict(half=half,second=int(j),samples=len(native),score=value))
    return found


def locate(parts,players,through):
    trials=[u for half,events in parts.items()for u in candidates(half,events,players,through[half])]
    trials.sort(key=lambda q:(-q["score"],q["half"],q["second"]))
    best=trials[0]if trials else None
    alt=next((r for r in trials if r["half"]!=best["half"]or abs(r["second"]-best["second"])>10),None)
    gap=best["score"]-alt["score"]if alt else None
    clear=gap is not None and best["score"]>=.40 and gap>=.10
    return dict(tested=len(trials),best=best,alt=alt,gap=gap,clear=clear)


def nearest(frame,points,players):
    require(((frame>=0)&(frame<len(players))).all(),"invalid match")
    dist=np.linalg.norm(players[frame]-points[:,None,:],axis=2)
    order=np.argsort(dist,axis=1,kind="stable")
    rank=np.take_along_axis(dist,order[:,:2],axis=1)
    return rank[:,0],rank[:,1],order[:,0]


def motion(test,offset,players):
    times,xy=frames(test)
    original=times-25*offset
    require(np.all((original>=0)&(original<len(players))),"held window exceeds clip")
    ref,second,ids=nearest(original,xy,players)
    shifts=[]
    for diff in MOTION:
        moved=original+25*diff
        both=(moved>=0)&(moved<len(players))
        changed,_,after=nearest(moved[both],xy[both],players)
        shifts.append(dict(delta=diff,before=statistics(ref[both]),after=statistics(changed),
                           same=int((after==ids[both]).sum())))
    assignments={}
    for q,r,t,a,b in zip(test,original,ids,ref,second,strict=True):
        assignments[q["index"]]=dict(frame=int(r),track=int(t),distance=float(a),margin=float(b-a))
    require(len(assignments)==len(test),"row collision")
    return shifts,assignments


def connections(matches,index):
    count=dict.fromkeys(("both","start","end","near","distinct","clear","fused","ambiguous"),0)
    for a,b in matches:
        if a["index"] in index:
            count["start"]+=1
        if b["index"] in index:
            count["end"]+=1
        if a["index"]not in index or b["index"]not in index:
            continue
        x,y=index[a["index"]],index[b["index"]]
        count["both"]+=1
        if max(x["distance"],y["distance"])>3:
            continue
        count["near"]+=1
        if x["track"]==y["track"]:
            count["fused"]+=1
        else:
            count["distinct"]+=1
            if min(x["margin"],y["margin"])>=1.:
                count["clear"]+=1
            else:
                count["ambiguous"]+=1
    require(count["clear"]+count["ambiguous"]==count["distinct"] and
            count["fused"]+count["distinct"]==count["near"]<=count["both"]<=min(count["start"],count["end"]),
            "link counts")
    return count


def expose(parts,players,through,paired):
    z=locate(parts,players,through)
    if not z["best"]:
        return dict(**z,reliable=False)
    head=z["best"]
    window=parts[head["half"]]
    clock,_=frames(window)
    offset=head["second"]
    selected=(clock>=25*offset)&(clock<25*offset+len(players))
    rows=[r for i,r in enumerate(window) if selected[i]]
    active=[q for q in rows if not q["hide"]]
    hidden=[q for q in rows if q["test"]]
    require(len(active)==head["samples"] and not {v["ms"]for v in hidden}&{v["ms"]for v in active},
            "holdout timestamps")
    controls,related=motion(hidden,offset,players)
    measured=controls[MOTION.index(0)]["before"]
    proof=measured["n"]>=10 and measured["withinThree"]*5>=measured["n"]*3
    return dict(**z,reliable=bool(z["clear"] and proof),hidden=len(rows)-len(active),
                checked=measured,comparisons=controls,passes=connections(paired,related))


def assess(meta,records):
    k=meta["seq"]
    have_points,have_rows=src.edition(k,records)
    row=dict(key=k,pilot=k==PILOT,markers=have_points,actions=have_rows,split=meta["split"],
             width=meta["width"],height=meta["height"],n=meta["n"])
    if have_rows:
        raw=src.read_nodes(k)
        actions=src.action_table(k)
        rule,paired=src.link_receivers(raw)
        status,parts={},{}
        for half in (1,2):
            status[str(half)],parts[half]=src.sync(raw,actions,half)
        through={j:max(r["stamp"] for r in actions if r["half"]==j) for j in (1,2)}
        row.update(halves=status,receivers=rule,total=len(raw),bas=len(actions))
    if have_points:
        players,projection=coordinates(meta)
        row["projection"]=projection
        if have_rows:
            row["alignment"]=expose(parts,players,through,paired)
    return row


def records_list():
    d=load(OUT/"panlinks-inputs.json")
    require(set(d)<={str(p.relative_to(RAW))for k in media.GAMES for p in src.paths(k)}and d,"input files")
    return d


def run():
    code=version()
    records=records_list()
    media.verify("panorama",15)
    media.verify("pitchwide",15)
    games=[]
    for k,meta in media.media().items():
        q=assess(meta,records)
        games.append(q)
        print(k,q["markers"],q["actions"],q.get("alignment",{}).get("reliable"),flush=True)
    save(OUT/TAG/"scores.json",dict(games=games,code=code,records=records))


if __name__=="__main__":
    run()

