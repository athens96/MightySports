"""Prospective angular and ranking tests with preselected observation times."""
from __future__ import annotations

import csv
import math
import time

import numpy as np

from common import OUT, HERE, SOCCER, file_hash, guard, load, save
import desk_batch
import feeds
import playback
import posture_data as pose
from posture_data import require,SLOT
import pose_alignment
import player_scope
import score_options
from reference import yes

TAG="pose-pass"
FILE=OUT/TAG/"observations.json"
TIME=("early","before","receive","exit","send")
AXES=("shoulder","hip","head","travel","goal","back")
APP_MODES=((10,True),(10,False),(5,True),(5,False))
LIMIT={"space":0,"closing":1,"tight":2,"blocked":3,"unknown":4}
RANK=("near","angle","body","safe","reverse","head","hip","travel")
IN_APP=("app","near","body","gated","safe","guard")
BONES={"shoulder":("lShoulder","rShoulder"),"hip":("lHip","rHip"),
       "head":("nose","lEar","rEar")}
LOW={"shoulder":.17,"hip":.08,"head":.04}
HIGH={"shoulder":.65,"hip":.45,"head":.30}


def unit(x):
    n=math.hypot(float(x[0]),float(x[1]))
    if n<1e-8 or not math.isfinite(n):
        return None
    return float(x[0])/n,float(x[1])/n


def cosine(v,w):
    return min(1.,max(-1.,v[0]*w[0]+v[1]*w[1]))


def degrees(v,w):
    return round(math.degrees(math.acos(cosine(v,w))),4)


def extract(points,kind):
    use=[points[SLOT[name]]for name in BONES[kind]]
    if any(not np.isfinite(v).all() or not 0<=v[3]<=25 for v in use):
        return None
    if kind=="head":
        v=use[0][:2]-(use[1][:2]+use[2][:2])/2
    else:
        a,b=use
        v=(a[1]-b[1],b[0]-a[0])
    if not LOW[kind]<=math.hypot(*v)<=HIGH[kind]:
        return None
    return unit(v)


def smooth(points):
    if not points or points[-1] is None:
        return None
    selected=[q for q in points if q is not None]
    if len(selected)<3:
        return None
    x,y=np.mean(selected,axis=0)
    return unit((x,y)) if math.hypot(x,y)>=.8 else None


def orient(deg,sign):
    a=math.radians(deg)
    return math.cos(a)*sign,math.sin(a)*sign


def cutoff(p,k):
    return {"early":p["begin"]-6,"before":p["begin"]-2,"receive":p["begin"],
            "exit":p["stop"]-2,"send":p["stop"]}[k]


def choices(candidates,axes,use_app=False):
    """Ranks depend only on eligible contemporaneous options and the actor's directions."""
    def rank_method(primary,scale=None,keep_status=False):
        v=axes.get(primary)
        if scale is not None and v is None:
            return None
        def compare(r):
            length,addr,idx,mark=r
            status=LIMIT[mark]if keep_status else 0
            if scale is None:
                cost=length
            else:
                cost=(length if scale else 0)-(scale or 1)*cosine(v,addr)
            return status,cost,idx
        return [r[2]for r in sorted(candidates,key=compare)]
    near=rank_method(None)
    body=rank_method("shoulder",12)
    answer=dict(near=near,body=body,safe=near if body is None else body)
    if use_app:
        answer["app"]=[r[2] for r in candidates]
        answer["gated"]=rank_method("shoulder",12,True)
        answer["guard"]=answer["app"] if body is None else answer["gated"]
    else:
        answer["angle"]=rank_method("shoulder",0)
        for key,axis in (("travel","travel"),("head","head"),("hip","hip"),("reverse","back")):
            answer[key]=rank_method(axis,12)
    return answer


def ranks(opts,target):
    if target is None:
        return {k:None for k in opts}
    return {k:(None if values is None else values.index(target)+1 if target in values else 0)
                 for k,values in opts.items()}


def instant(poses,joints,half,frame,player):
    limit=frame*5//2
    samples=[]
    for i in range(limit-4,limit+1):
        if not 0<=i<len(poses["period"]) or poses["period"][i]!=half:
            samples.append(None)
            continue
        index=poses["ix"][i,player]
        if index<0 or poses["detection"][i,player]!=1:
            samples.append(None)
            continue
        samples.append(joints[index])
    return {kind:smooth([extract(s,kind)if s is not None else None for s in samples])for kind in BONES}


class Scene:
    def __init__(self,key):
        self.key=key
        _,self.meta,ticks,self.per,roster,xy,seen=player_scope.tracking(key)
        self.mapping={int(t):j for j,t in enumerate(ticks)}
        self.present=roster & (xy>=0).all(axis=2)&(xy<=[105,68]).all(axis=2)
        self.xy=xy.astype("f8")*[1,-1]+[-52.5,34]
        self.seen=seen&self.present
        self.team={i:p["side"]for i,p in enumerate(self.meta["players"],1)}
        _,self.poses,self.joints,_=pose.read(key)
        self.cached={}

    def heading(self,frame,half,actor,sign):
        cache_key=(frame,half,actor,sign)
        if cache_key in self.cached:
            return self.cached[cache_key]
        axes={"goal":(sign,0)}
        i=self.mapping.get(frame)
        if i is None or self.per[i]!=half or not self.seen[i,actor]:
            return axes
        axes.update(instant(self.poses,self.joints,half,frame,actor))
        if axes["shoulder"] is not None:
            axes["back"]=tuple(-a for a in axes["shoulder"])
        start=self.mapping.get(frame-4)
        if start is not None and i==start+4 and self.per[start]==half and self.seen[start:i+1,actor].all():
            v=self.xy[i,actor]-self.xy[start,actor]
            if math.hypot(*v)>=.45:
                axes["travel"]=unit(v)
        self.cached[cache_key]=axes
        return axes

    def candidates(self,frame,half,actor):
        i=self.mapping.get(frame)
        if i is None or self.per[i]!=half or not self.seen[i,actor]:
            return []
        out=[]
        for j in np.flatnonzero(self.seen[i]):
            if self.team[int(j)]==self.team[actor] and j!=actor:
                vec=self.xy[i,j]-self.xy[i,actor]
                length=math.hypot(*vec)
                if 3<=length<=36:
                    out.append((length,unit(vec),int(j),None))
        return out

    def app_choices(self,stamp,half,actor,candidates):
        i=self.mapping.get(stamp)
        require(i is not None and self.per[i]==half,"application time")
        options=[]
        for target,status,length,_ in candidates:
            vec=self.xy[i,target]-self.xy[i,actor]
            require(status in LIMIT and self.team[target]==self.team[actor] and target!=actor and
                    abs(math.hypot(*vec)-length)<.003,"changed live option")
            options.append((length,unit(vec),target,status))
        return options


def catalog(meta):
    rows=score_options.targets(meta)
    actions={p["id"]:p for p in rows}
    require(len(rows)==len(actions),"duplicate reference")
    with (feeds.SKILL/(meta["key"]+"_dynamic_events.csv")).open(encoding="utf-8-sig",newline="")as f:
        for q in csv.DictReader(f):
            if q["event_type"]!="player_possession" or q["start_type"]!="pass_reception" or q["end_type"]!="pass":
                continue
            p=actions[q["event_id"]]
            sign=meta["directions"][p["scene"]-1]*(1 if p["side"]=="H" else -1)
            require(sign==(1 if q["attacking_side"]=="left_to_right"else -1)
                    and q["attacking_side"] in ("left_to_right","right_to_left"),"attack orientation")
            begin,stop=int(q["frame_start"]),int(q["frame_end"])
            angle=float(q["pass_angle"])if q["pass_angle"]else None
            require(begin/10==p["start"] and stop/10==p["from"] and stop>=begin,"time mismatch")
            require((angle is not None)==(p["outcome"]=="successful"),"angle coverage")
            require(p["other"]!=p["track"] and (angle is None or math.isfinite(angle)),"pass outcome")
            yield dict(p,begin=begin,stop=stop,sign=sign,one=yes(q["one_touch"]),angle=angle,
                    extrapolated=yes(q["fully_extrapolated"]),role=q["player_position"],
                    clock=q["time_start"],zone=q["third_start"])


def path(key,hz,visible):
    return score_options.TARGET/desk_batch.group(key,hz,visible)/(key+".json")


def ledger(key,hz,visible):
    doc=load(path(key,hz,visible))
    version=dict(impl=playback.versions(),adapter=file_hash(HERE/"desk_batch.py"),runner=file_hash(HERE/"options.mjs"),
             playback=file_hash(HERE/"playback.py"),inputs=file_hash(feeds.BASE/(key+".json")),
             xy=file_hash(feeds.BASE/(key+".npz")),radius=playback.contact_radius(hz))
    require(doc["version"]==version and key==doc["key"] and hz==doc["rate"] and visible==doc["visible"],
            "different live options")
    return score_options.Decisions(doc["decisions"])


def errors(axes,angle,sign):
    if angle is None:
        return {}
    v=orient(angle,sign)
    return {k:degrees(v,axes[k]) for k in AXES if axes.get(k) is not None}


def values(scene,p,when):
    frame=cutoff(p,when)
    axes=scene.heading(frame,p["scene"],p["track"],p["sign"])
    others=scene.candidates(frame,p["scene"],p["track"])
    options=choices(others,axes)
    require(sorted(options)==sorted(RANK),"experimental methods")
    return dict(n=len(others),rank=ranks(options,p["other"]),error=errors(axes,p["angle"],p["sign"]),
                shoulder=axes.get("shoulder")is not None)


def app_id(hz,visible,ticks):
    return f"{hz}-"+("seen-" if visible else "all-")+str(ticks)


def online(scene,p,events,ticks):
    status,row=events.at(p,ticks/10)
    if status!="available":
        require(row is None,"owner status")
        return dict(status=status,stamp=None,n=0,rank={k:None for k in IN_APP},shoulder=False)
    half,t,actor,side,app=row
    stamp=round(t*10)
    require(half==p["scene"]and actor==p["track"]and p["begin"]<=stamp<=p["stop"]-ticks and stamp/10==t,
            "future information")
    axes=scene.heading(stamp,half,actor,p["sign"])
    others=scene.app_choices(stamp,half,actor,app)
    options=choices(others,axes,True)
    require(sorted(options)==sorted(IN_APP) and options["app"]==[x[0]for x in app],"live methods")
    return dict(status=status,stamp=stamp,n=len(others),rank=ranks(options,p["other"]),
                shoulder=axes.get("shoulder")is not None)


def evaluate(key):
    scene=Scene(key)
    logs={mode:ledger(key,*mode)for mode in APP_MODES}
    result=[]
    for j,p in enumerate(catalog(scene.meta),1):
        data={k:p[k]for k in ("scene","side","begin","stop","sign","one","phase","outcome",
                               "extrapolated","role","zone","clock")}
        result.append(dict(data,case=j,known=p["other"]is not None,
               times={k:values(scene,p,k)for k in TIME},
               app={app_id(*mode,a):online(scene,p,l,a)for mode,l in logs.items()for a in (0,2)}))
    require(sum(p["outcome"]=="successful" for p in result)=={"1925299":583,"1996435":550}[key],
             "coverage mismatch")
    return dict(key=key,title=scene.meta["title"],passes=result)


def version():
    names=("pose_pass.py","POSE_PASS.md","score_options.py","reference.py","desk_batch.py",
           "options.mjs","options.py","playback.py")
    return dict(code=guard(TAG,[HERE/n for n in names]),sources=pose_alignment.version(),
            check=file_hash(pose_alignment.RESULT),impl=playback.versions(),
            references=[file_hash(feeds.SKILL/(k+"_dynamic_events.csv")) for k in pose.KEYS],
            live=[file_hash(path(k,*mode))for k in pose.KEYS for mode in APP_MODES])


def read():
    data=load(FILE)
    require(data["version"]==version(),"pose rankings changed")
    return data["games"]


def main():
    start=time.monotonic()
    require([r["key"]for r in pose_alignment.read()]==list(pose.KEYS),"alignment")
    games=[]
    for key in pose.KEYS:
        g=evaluate(key)
        games.append(g)
        print(key,len(g["passes"]),round(time.monotonic()-start,2),flush=True)
    save(FILE,dict(games=games,version=version()))


if __name__=="__main__":
    main()

