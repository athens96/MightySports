"""Audit every unusually long 40ms displacement against its original source records."""
from __future__ import annotations

from collections import defaultdict
import argparse
import mmap
import re
import time
import numpy as np

from common import HERE, OUT, load, save, guard, file_hash
import feeds
import field_metrics as m
import field_play as p
import field_score as s
import field_clock as clock
from field_play import require

TAG="field-shifts"
SCOPES=("between","common","fast","turn")
DISTANCES=("around","other")
EPS=2.e-5
RADIUS=5


def version():
    files=["MOTION_QUALITY.md","field_changes.py","feeds.py","field_play.py","field_metrics.py","field_score.py",
           "field_hist.py","field_clock.py","common.py"]
    return guard(TAG,[HERE/f for f in files])


def result(key,h):
    return OUT/TAG/(key+"-"+str(h)+".json")


def signature(key,h,rev):
    return dict(version=rev,feed=file_hash(feeds.BASE/(key+".json")),
                trials=[file_hash(s.path(key,hz,h))for hz in p.SPEEDS])


def first(meta,h):
    return 1+sum(meta["halves"][:h-1])if meta["source"]=="metrica"else meta["clocks"][h-1]["first"]


def flags(truth):
    require(truth.ndim==3 and truth.shape[-1]==2,"whole pitch")
    inside=m.valid(truth)
    ok=inside[1:]&inside[:-1]
    steps=m.length(truth[1:]-truth[:-1])
    limit=np.ones(steps.shape[1])
    limit[0]=4.
    marked=ok&(steps>limit+EPS)
    neighborhood=np.zeros_like(inside)
    for tick,player in zip(*np.nonzero(marked)):
        neighborhood[max(0,tick-RADIUS):tick+2+RADIUS,player]=True
    return steps,ok,marked,neighborhood


def reciprocal(truth,i,slot,players):
    require(i>=1 and slot>0,"player displacement")
    a,b=truth[i-1,1:],truth[i,1:]
    eligible=m.valid(a)&m.valid(b)
    eligible[slot-1]=False
    pair=eligible&(m.length(a-b[slot-1])<=.5)&(m.length(b-a[slot-1])<=.5)
    side=players[slot-1]["side"]
    found={players[j]["side"]==side for j in np.flatnonzero(pair)}
    return True in found,False in found


def metrica(meta,match,tracking,requests):
    # Reconstruct the active register directly, at the exact frames we need.
    doc=feeds.tree(match)
    roster={q["key"]:i for i,q in enumerate(meta["players"],1)}
    channels={c.get("id"):(roster[c.get("playerId")],c.get("channelId"))for c in doc.iter("PlayerChannel")}
    segments=[]
    for table in doc.iter("DataFormatSpecification"):
        slots={}
        for index,xy in enumerate(table.find("SplitRegister")):
            (j,x),(k,y)=[channels[z.get("playerChannelId")]for z in xy]
            require(j==k and (x,y)==("x","y") and j not in slots,"unique Metrica channels")
            slots[j]=index
        require(len(slots)==22,"active players")
        segments.append((int(table.get("startFrame")),int(table.get("endFrame")),slots))
    points={}
    wanted=defaultdict(list)
    for n,j in requests:
        wanted[n].append(j)
    with tracking.open("rb")as f:
        for line in f:
            label,players,ball=line.rstrip().split(b":")
            n=int(label)
            if n not in wanted:continue
            positions=players.split(b";")
            row,=[row for start,end,row in segments if start<=n<=end]
            for j in wanted[n]:
                pair=positions[row[j]] if j else ball
                require((n,j)not in points,"unique Metrica position")
                points[n,j]=np.array(pair.split(b","),dtype=float)*[105.,68.]
    return points


def dfl(meta,h,tracking,requests):
    parts=defaultdict(set)
    for n,j in requests:
        parts[j].add(n)
    seek=meta["clocks"][h-1]
    section=("firstHalf","secondHalf")[h-1]
    scale=np.array([105.,-68.])/meta["pitch"]
    roster={q["key"]:i for i,q in enumerate(meta["players"],1)}
    points={}
    with tracking.open("rb")as handle,mmap.mmap(handle.fileno(),0,access=mmap.ACCESS_READ)as xml:
        for hit in re.finditer(rb'<FrameSet [^>]+>',xml):
            tag=feeds.xml.fromstring(hit[0][:-1]+b"/>")
            team=tag.get("TeamId")
            if tag.get("GameSection")!=section or team=="referee":continue
            j=0 if team=="BALL"else roster[tag.get("PersonId")]
            if j not in parts:continue
            require(j==0 or meta["sides"][team]==meta["players"][j-1]["side"],"team identity")
            stop=xml.find(b"</FrameSet>",hit.end())
            require(stop>hit.end(),"FrameSet end")
            # Do not parse millions of unrelated frame elements a second time.
            pos=hit.end()
            for n in sorted(parts[j]):
                target=b'<Frame N="'+str(n).encode()+b'"'
                found=xml.find(target,pos,stop)
                if found<0:continue
                end=xml.find(b"/>",found,stop)
                require(found<end<found+1024,"one original frame")
                element=feeds.xml.fromstring(xml[found:end+2])
                expect=seek["utc"]+(n-seek["first"])/25
                require(int(element.get("N"))==n and abs(feeds.iso(element.get("T").encode())-expect)<.002 and
                        (n,j)not in points,"DFL frame and time")
                points[n,j]=np.array([float(element.get(k))for k in ("X","Y")])*scale+[52.5,34.]
                pos=end+2
    return points


def verify(key,h,truth,meta,marked):
    start=first(meta,h)
    todo={(start+int(n)+d,int(j))for n,j in zip(*np.nonzero(marked))for d in (0,1)}
    info,tracking=feeds.inputs(key)
    values=metrica(meta,info,tracking,todo)if key=="M3"else dfl(meta,h,tracking,todo)
    require(set(values)==todo,"all flagged endpoints recovered")
    for (n,j),point in values.items():
        require(point.shape==(2,)and float(m.length(point-truth[n-start,j]))<=EPS,"original endpoint")
    return values


def describe(key,h,truth,meta,steps,ok,marked,near,verified):
    start=first(meta,h)
    items=[]
    overview={}
    for kind,sl in (("person",slice(1,None)),("ball",slice(0,1))):
        idx=marked[:,sl]
        peaks=steps[:,sl][ok[:,sl]]
        overview[kind]=dict(adjacent=len(peaks),shifts=int(idx.sum()),ticks=int(idx.any(axis=1).sum()),
            peak=float(peaks.max())if len(peaks)else None,around=int((near[:,sl]&m.valid(truth[:,sl])).sum()),
            close=0,same=0,other=0)
    for t,slot in zip(*np.nonzero(marked)):
        j,i=int(slot),int(t)+1
        n=start+i
        kind="person" if j else "ball"
        player=meta["players"][j-1]if j else None
        same,other=reciprocal(truth,i,j,meta["players"])if j else (False,False)
        z=overview[kind]
        z["same"]+=int(same)
        z["other"]+=int(other)
        z["close"]+=int(same or other)
        raw=float(m.length(verified[n,j]-verified[n-1,j]))
        require(abs(steps[t,j]-raw)<=EPS*2,"original displacement")
        items.append(dict(kind=kind,frame=n,second=i*.04,side=player["side"]if j else None,
                          shirt=player["number"]if j else None,step=round(raw,6),same=int(same),other=int(other)))
    return overview,items


def count(estimate,scope,ref):
    valid=scope&ref["known"]
    match=scope&estimate["covered"]
    x=estimate["error"][match]
    return dict(reference=int(valid.sum()),covered=len(x),at25=int((x<=.25).sum()),
           at100=int((x<=1).sum()),over10=int((x>10).sum()),sumMM=float(x.sum()*1000))


def partition(estimate,scope,ref,near,total):
    a=count(estimate,scope&near,ref)
    b=count(estimate,scope&~near,ref)
    require(all(a[k]+b[k]==total[k]for k in ("reference","covered","at25","at100"))and
            abs(a["sumMM"]+b["sumMM"]-total["sumMM"])<.001,"same full sample")
    return {DISTANCES[0]:a,DISTANCES[1]:b}


def errors(key,h,hz,truth,data,near,rev):
    score=s.read(key,hz,h,rev)[0]
    src=p.identity(key,p.version())
    original=p.read(key,hz,h,data,src)[1]
    corrected=clock.read(key,hz,h,data,clock.version())[1]
    grid,a,b,visible,common,_=m.clock_info(data["clock"],hz)
    hold,straight=m.standard(np.round(truth,3),data["clock"],a,b)
    series=dict(hold=hold,straight=straight,**{w:original[:,i]for i,w in enumerate(p.ARMS)},fixed=corrected)
    splits={}
    for kind,sl,speed in (("person",slice(1,None),4.),("ball",slice(0,1),12.)):
        x=truth[:,sl]
        ref=m.references(x,speed)
        scopes=m.selectors(ref,visible,common)
        splits[kind]={q:{}for q in SCOPES}
        for arm,points in series.items():
            z=m.distances(x,ref,points[:,sl])
            for q in SCOPES:
                pair=partition(z,scopes[q],ref,near[:,sl],score["placement"][kind][q][arm])
                splits[kind][q][arm]=pair
    return splits


def read(key,h,rev):
    doc=load(result(key,h))
    require(doc["signature"]==signature(key,h,rev)and doc["key"]==key and doc["half"]==h,"saved shifts")
    for kind,q in doc["stats"].items():
        z=[r for r in doc["items"]if r["kind"]==kind]
        require(len(z)==q["shifts"]and len(set(r["frame"]for r in z))==q["ticks"]and
                sum(max(r["same"],r["other"])for r in z)==q["close"] and
                q["close"]<=q["shifts"]<=q["adjacent"],"reference flags")
    return doc


def run(keys):
    rev,baseline=version(),s.version()
    began=time.monotonic()
    for key in keys:
        require(key in p.keys(),"complete high-rate game")
        feeds.build(key)
        meta=load(feeds.BASE/(key+".json"))
        for h in p.HALVES:
            if not result(key,h).exists():
                stamp=signature(key,h,rev)
                data=p.records(key,h)
                truth=data["reference"].astype("f8")
                steps,ok,marked,near=flags(truth)
                points=verify(key,h,truth,meta,marked)
                stats,items=describe(key,h,truth,meta,steps,ok,marked,near,points)
                splits={str(hz):errors(key,h,hz,truth,data,near,baseline)for hz in p.SPEEDS}
                require(version()==rev and stamp==signature(key,h,rev),"snapshot changed")
                save(result(key,h),dict(key=key,half=h,stats=stats,items=items,verified=len(points),
                                      splits=splits,signature=stamp))
            out=read(key,h,rev)
            print(key,h,len(out["items"]),out["verified"],round(time.monotonic()-began,2),flush=True)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--key",action="append")
    args=cli.parse_args()
    run(args.key or p.keys())

