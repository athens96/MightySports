"""Independent timestamp scorer, and screen-space gates of the unmodified application."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import math

import numpy as np

from common import RAW, load, rates
from courts.detector import Box
from courts.geometry import Settings
from courts.tracking import Seen, ball_contact, _unit

SOURCE = RAW / "rallybench"
PARIS = RAW / "paris25"
REMOVE = frozenset(("dead", "far", "offscreen", "replay", "serve", "toss"))
SPLITS = {"train":slice(0,187),"dev":slice(187,250),"test":slice(250,313)}
KINDS = ("H","B")
GATES = ("ball","contact","screen","before","after")


@dataclass
class Observations:
    key: str
    frame: np.ndarray
    xy: np.ndarray
    fps: float | None
    segments: list
    boxes: list | None

    def __post_init__(self):
        assert len(self.frame) == len(self.xy)
        assert self.xy.ndim == 2 and self.xy.shape[1] == 2
        assert np.all(np.diff(self.frame)>0)
        assert np.array_equal(np.isfinite(self.xy[:,0]),np.isfinite(self.xy[:,1]))
        assert self.boxes is None or len(self.frame)==len(self.boxes)
        self.visible = np.isfinite(self.xy[:,0])
        self.frames = len(self.frame)


@dataclass
class Exemplar:
    track: Observations
    events: list
    meta: dict


def parts(frame):
    return [s for s in np.split(np.arange(len(frame)),np.where(np.diff(frame)!=1)[0]+1) if len(s)]


def parse_point(key, data, no_decimal=False):
    original=list(map(int,data))
    times=np.array(sorted(original),int)
    points=np.full((len(times),2),np.nan)
    events=[]
    fmt=Counter()
    categories={"air":None,"bounce":"B","hit":"H"}
    for i,t in enumerate(times):
        q=data[str(t)]
        label=categories[q["action"]]
        if label:
            events.append(dict(frame=int(t),label=label))
        x,y=q["x"],q["y"]
        assert isinstance(q["visible"],bool)
        if not q["visible"]:
            assert x is None and y is None
            fmt[("event" if label else "other")+"Absent"]+=1
            continue
        assert 0<=x<=1920 and 0<=y<=1080
        fractional=isinstance(x,float) or isinstance(y,float)
        fmt[("event" if label else "other")+("Decimal" if fractional else "Int")]+=1
        if not no_decimal or not fractional:
            points[i]=round(x),round(y)
    segments=parts(times)
    singles=set(int(times[s[0]]) for s in segments if len(s)==1)
    track=Observations(str(key),times,points,None,segments,None)
    return Exemplar(track,events,dict(fmt=dict(fmt),unordered=original!=times.tolist(),runs=len(segments),
             isolated=sum(q["frame"] in singles for q in events),start=int(times[0]),end=int(times[-1])))


def point_files():
    items=sorted((int(p.stem.split("_")[-1]),p) for p in PARIS.glob("ball_data_*.json"))
    assert len(items)==len(set(i for i,_ in items))==313
    return items


def by_time(group, no_decimal=False):
    items=point_files()[SPLITS[group]]
    prior=-1
    for n,path in items:
        value=parse_point(n,load(path),no_decimal)
        assert value.meta["start"]>prior
        prior=value.meta["end"]
        yield value


def manifest(split):
    assert split in ("dev","test")
    d=load(SOURCE/"eval/manifest.json")
    rows=[q["clip"] for q in d["clips"] if q["split"]==split]
    assert len(rows)==len(set(rows))==4
    return rows


def external(key):
    d=load(SOURCE/f"data/fixtures/{key}_event.json")
    header=load(SOURCE/f"data/fixtures/{key}.meta.json")
    gt=load(SOURCE/f"data/gt/{key}.events_gt.json")
    n=header["frames"]
    fps=d["fps"]
    assert header["clip"]==key and gt["frame_offset"]==0
    assert all((r["width"],r["height"])==(1920,1080) and abs(fps-r["fps"])<.01 for r in (d,gt,header))
    centers=d["kalman_centers"]
    measured=d["kalman_is_real"]
    people=d["players_per_frame"]
    assert len(people)==len(centers)==len(measured)==n and n<=gt["n_frames"]
    xy=np.full((n,2),np.nan)
    boxes=[]
    for t,(q,b,ok) in enumerate(zip(people,centers,measured,strict=True)):
        players=[tuple(p["box"]) for p in q or []]
        assert all(len(r)==4 and r[0]<r[2] and r[1]<r[3] and all(map(math.isfinite,r)) for r in players)
        boxes.append(players)
        if ok and b and 0<=b[0]<1920 and 0<=b[1]<1080:
            xy[t]=np.rint(b)
    assert all(0<=r["frame"]<n and r["label"] in KINDS and (r.get("tag") or "") in REMOVE|{""} for r in gt["events"])
    track=Observations(key,np.arange(n),xy,float(fps),[np.arange(n)],boxes)
    return Exemplar(track,gt["events"],dict(n=n,policy=gt["policy_version"],
               events=len(gt["events"]),source=gt["n_frames"],marked=int(sum(map(bool,measured)))))


def frozen(key):
    source=load(SOURCE/f"eval/preds/{key}.pred.json")
    if "events" in source:
        return [dict(frame=e["frame"],label={"HIT":"H","BOUNCE":"B"}[e["label"]])for e in source["events"]]
    return [dict(frame=x["frame"],label=code) for group,code in (("bounces","B"),("shots","H")) for x in source[group]]


def assignment(prediction,reference,radius):
    """One nearest-first assignment across the two labels. Tag removal is later."""
    proposals=[]
    for i,p in enumerate(prediction):
        for j,r in enumerate(reference):
            distance=abs(p["frame"]-r["frame"])
            if distance<=radius:
                proposals.append((distance,p["label"]!=r["label"],p["frame"],r["frame"],i,j))
    by_call={}
    reserved=set()
    for *_,i,j in sorted(proposals):
        if i not in by_call and j not in reserved:
            by_call[i]=j
            reserved.add(j)
    assert len(by_call)==len(reserved)
    return by_call


def score(prediction,reference,radius,restrict=True):
    assert all(p["label"] in KINDS for p in [*prediction,*reference])
    mapping=assignment(prediction,reference,radius)
    ignored={i for i,r in enumerate(reference)if restrict and r.get("tag") in REMOVE}
    bypass={i for i,j in mapping.items() if j in ignored}
    joint=Counter((prediction[i]["label"],reference[j]["label"]) for i,j in mapping.items() if i not in bypass)
    extra=len(prediction)-len(mapping)
    result=dict(ignored=len(bypass),spurious=extra,hitAtBounce=joint["H","B"],bounceAtHit=joint["B","H"])
    for label in KINDS:
        a=sum(i not in bypass and r["label"]==label for i,r in enumerate(prediction))
        b=sum(i not in ignored and r["label"]==label for i,r in enumerate(reference))
        result[label]=rates(joint[label,label],a,b)
    assert result["H"]["fp"]+result["B"]["fp"]==extra+joint["H","B"]+joint["B","H"]
    return result


def crosscheck(split):
    items={key:external(key) for key in manifest(split)}
    for restrict,view in ((True,"rally_only"),(False,"raw")):
        expected=load(SOURCE/f"eval/expected/{split}_{view}.json")
        assert set(expected["exclude_tags"] or [])==(REMOVE if restrict else set())
        assert [z["clip"] for z in expected["clips"]]==list(items)
        for z in expected["clips"]:
            key=z["clip"]
            r=items[key]
            radius=round(.15*r.track.fps)
            q=score(frozen(key),r.events,radius,restrict)
            h,b=q["H"],q["B"]
            assert z["tol"]==radius
            # Reference reports name confusions in the order truth → prediction.
            counts=dict(b_tp=b["tp"],b_fp=b["fp"],b_fn=b["fn"],h_tp=h["tp"],h_fp=h["fp"],h_fn=h["fn"],
                        n_gt_b=b["ref"],n_gt_h=h["ref"],spurious=q["spurious"],ignored=q["ignored"],
                        conf_HtoB=q["bounceAtHit"],conf_BtoH=q["hitAtBounce"])
            if counts!=z["counts"]:
                raise ValueError((key,view,counts,z["counts"]))
    return items


def around(ticks,j):
    """Conservative necessary time checks. Court range and directional tests remain unverified."""
    if j<2 or ticks[j]-ticks[j-2]>.37 or max(np.diff(ticks[j-2:j+1]))>.145:
        return 0,None
    for k in range(j+1,len(ticks)):
        dt=ticks[k]-ticks[j]
        if dt>.34 or ticks[k]-ticks[k-1]>.145:
            break
        if k>j+1 and dt>=.066:
            return 2,k
    return 1,None


def gate_stage(boxes, xy, score, config):
    players=[Seen(Box("player",r,1.,"fixture"),None,None,1.,label=f"r{j}") for j,r in enumerate(boxes)]
    x,y=map(float,xy)
    # Only the center enters ball_contact, never the marker dimensions.
    b=Box("ball",(x-.5,y-.5,x+.5,y+.5),score,"fixture")
    c=ball_contact(players,b,config)
    if not c or c["q"]<.4:
        return 0
    p,=[v.packet(1920,1080) for v in players if v.label==c["id"]]
    if not p["h"] or not p["w"]:
        return 1
    dx=abs(_unit(x/1920)-p["u"])
    dy=(p["v"]-_unit(y/1080))/p["h"]
    return 2 if dx<=max(2.65*p["w"],.53*p["h"]) and .09<=dy<=1.38 else 1


def preconditions(track,rate=None,confidence=1.):
    assert track.boxes is not None
    cfg=Settings.from_dict(dict(sport="tennis",mode="auto",camera="fixed",fps=30))
    ids=np.arange(track.frames)
    if rate is not None:
        buckets=np.floor(ids*rate/track.fps+1e-6)
        ids=ids[np.r_[True,np.diff(buckets)>0]]
    present=ids[track.visible[ids]]
    ticks=np.array([round(t/track.fps,4) for t in present.tolist()])
    outcome=np.zeros(track.frames,dtype=np.int8)
    known=np.full(track.frames,-1,dtype=int)
    for j,t in enumerate(present):
        level=gate_stage(track.boxes[t],track.xy[t],confidence,cfg)
        if level==2:
            more,index=around(ticks,j)
            if index is not None:
                known[t]=present[index]
            level+=more
        outcome[t]=1+level
    assert np.array_equal(outcome==5,known>=0)
    return outcome,known


def stage_records(clip,stage,radius):
    length=clip.track.frames
    flags=[]
    for item in clip.events:
        idx=item["frame"]
        window=slice(max(0,idx-radius),min(length,idx+radius+1))
        nearby=stage[window]
        flags.append(dict(index=idx,kind=item["label"],tag=item.get("tag"),retained=item.get("tag") not in REMOVE,
                          at=int(stage[idx]),best=int(nearby.max())))
    return flags


def coverage(rows,label,nearest="best",group=True):
    items=[q[nearest]for q in rows if q["kind"]==label and (not group or q["retained"])]
    return {"n":len(items),**{name:sum(v>=j for v in items)for j,name in enumerate(GATES,1)}}


def diagnostics(clip):
    flags={}
    radius=round(.15*clip.track.fps)
    for k,rate,value in (("full",None,1.),("low",None,.2),("fifteen",15,1.),("ten",10,1.),("five",5,1.)):
        level,when=preconditions(clip.track,rate,value)
        rows=stage_records(clip,level,radius)
        flags[k]=dict(visible=int((level>=1).sum()),reach=int((level>=2).sum()),window=int((level>=5).sum()),
                      zero={j:coverage(rows,j,"at")for j in KINDS},rally={j:coverage(rows,j)for j in KINDS},
                      raw={j:coverage(rows,j,group=False)for j in KINDS})
        if k=="full":
            records=rows
            evidence=level,when
    return flags,records,evidence

