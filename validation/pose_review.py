"""Hold candidates and the observation clock apart. Export short rounded tactical diagrams."""
from __future__ import annotations

from collections import Counter
import math

import numpy as np

from common import OUT, HERE, file_hash, guard, save, load
import player_scope
import pose_pass as pose
import pose_score as score
from pose_pass import require

TAG="pose-review"
RESULT=OUT/TAG/"steps.json"
TWO=("before","exit")
MODES=("nearOld","oldOld","oldNew","nearNew","newOld","newNew")
TYPES=("earned","lost","same","neither")


def point(xy,sign):
    return [round((52.5+sign*xy[0])*2)/2,round((34-sign*xy[1])*2)/2]


def bearing(axis,sign):
    if axis is None:
        return None
    return round(math.degrees(math.atan2(-axis[1]*sign,axis[0]*sign)))%360


def timed(scene,p,when):
    t=pose.cutoff(p,when)
    others=scene.candidates(t,p["scene"],p["track"])
    axes=scene.heading(t,p["scene"],p["track"],p["sign"])
    return others,axes


def test(scene,p,event):
    if p["stop"]-p["begin"]<5 or p["outcome"]!="successful":
        return None
    if not all(score.eligible(event["times"][k],"four")for k in TWO):
        return None
    target=p["other"]
    (a,start),(b,end)=[timed(scene,p,k)for k in TWO]
    merged={}
    for phase,options in (("Old",a),("New",b)):
        for time,axes in (("Old",start),("New",end)):
            ranks=pose.ranks(pose.choices(options,axes),target)
            merged[phase.lower()+time]=ranks["body"]
            merged["near"+phase]=ranks["near"]
            if phase==time:
                ref=event["times"]["before"if phase=="Old"else"exit"]
                require(ref["rank"]==ranks and ref["n"]==len(options),"different observed candidates")
    first={q[2]for q in a}
    last={q[2]for q in b}
    require(len(merged)==6 and all(r is not None for r in merged.values()),"paired opportunity")
    return dict(rank=merged,shared=len(first&last),same=first==last,
               joined=target in last-first,left=target in first-last,
               change=pose.degrees(start["shoulder"],end["shoulder"]))


def compare(rows):
    summary={}
    ranks=[r["rank"]for r in rows]
    for m in MODES:
        baseline="nearOld"if m in ("oldOld","nearOld","oldNew")else"nearNew"
        counter=[sum(bool(r[m])for r in ranks)]
        for k in (1,3):
            counter+=score.pair(ranks,m,baseline,k)
        summary[m]=counter
    return dict(n=len(rows),shared=sum(r["shared"]for r in rows),same=sum(r["same"]for r in rows),
                joined=sum(r["joined"]for r in rows),left=sum(r["left"]for r in rows),summary=summary,
                refresh=score.pair(ranks,"newNew","newOld",3))


def kind(a,b):
    return ("same"if b else "lost")if a else("earned"if b else"neither")


def prepare(i,p,event,scene,ball_seen,live,category):
    actor,half,sgn,other=p["track"],p["scene"],p["sign"],p["other"]
    aliases={actor:1}
    def player(q):
        if q not in aliases:
            aliases[q]=len(aliases)+1
        return aliases[q]
    pointAt=lambda j,k:point(scene.xy[j,k],sgn)
    status,row=live.at(p,.2)
    require(status=="available","missing live options")
    stamp=round(row[1]*10)
    ordered=row[-1]
    require(stamp==event["app"]["10-seen-2"]["stamp"],"app decision time")
    frames=[]
    for frame in range(p["begin"]-10,p["stop"]+1):
        j=scene.mapping.get(frame)
        if j is None or scene.per[j]!=half:
            continue
        axes=scene.heading(frame,half,actor,sgn)
        points=[[player(int(k)),int(scene.team[k]==p["side"]),*pointAt(j,k)]
                for k in np.flatnonzero(scene.seen[j])]
        markers=scene.candidates(frame,half,actor)
        def shortlist(s):
            return [player(q)for q in s] if s is not None else None
        choices=pose.choices(markers,axes)
        ball=pointAt(j,0) if ball_seen[j] else None
        if ball and not(0<=ball[0]<=105 and 0<=ball[1]<=68):
            ball=None
        q=dict(at=frame-p["begin"],p=points,ball=ball,
               body=bearing(axes.get("shoulder"),sgn),move=bearing(axes.get("travel"),sgn),
               near=shortlist(choices["near"]),blend=shortlist(choices["body"]))
        if frame==stamp:
            online=pose.choices(scene.app_choices(frame,half,actor,ordered),axes,True)
            # The app can include a player outside the diagram boundary.
            q["live"]={m:shortlist(online[m]) for m in ("app","near","body","gated")}
            q["status"]={str(player(k)):label for k,label,_,_ in ordered}
            require(pose.ranks(online,other)==event["app"]["10-seen-2"]["rank"],"live shortlist")
        for k in pose.TIME:
            if frame==pose.cutoff(p,k):
                require(pose.ranks(choices,other)==event["times"][k]["rank"],"wrong diagram")
        frames.append(q)
    duration=p["stop"]-p["begin"]
    require(other in aliases and duration==frames[-1]["at"] and
           len({q["at"]for q in frames})==duration+11 and sum("live"in q for q in frames)==1,"story continuity")
    return dict(case=i,category=category,half=half,clock=p["clock"],duration=duration,
                side=p["side"],role=p["role"],target=player(other),frames=frames,at=stamp-p["begin"])


def examples(scene,events):
    key=scene.key
    ball_seen=player_scope.tracking(key)[-1][:,0]
    live=pose.ledger(key,10,True)
    sets=[]
    eligible=Counter()
    clips=[]
    for i,(p,ev) in enumerate(zip(pose.catalog(scene.meta),events,strict=True),1):
        require(ev["case"]==i and all(p[k]==ev[k]for k in ("scene","begin","stop","side","outcome","clock")),
                "event match")
        trial=test(scene,p,ev)
        if trial is None:
            continue
        sets.append(trial)
        rank=trial["rank"]
        if (p["stop"]-p["begin"]>50 or not rank["nearOld"]or not rank["nearNew"] or
            not ev["app"]["10-seen-2"]["n"]):
            continue
        category=kind(score.hit(rank["nearNew"]),score.hit(rank["newNew"]))
        eligible[category]+=1
        if eligible[category]<=3:
            clips.append(prepare(i,p,ev,scene,ball_seen,live,category))
    return sets,dict(cases=clips,eligible=dict(eligible))


def summary(tests):
    return dict(all=compare(tests),static=compare([r for r in tests if r["same"]]),
            changed=compare([r for r in tests if not r["same"]]),
            small=compare([r for r in tests if r["change"]<=45]),
            large=compare([r for r in tests if r["change"]>45]))


def version():
    return dict(code=guard(TAG,[HERE/"pose_review.py",HERE/"POSE_REVIEW.md"]),
            scores=score.version(),checks=file_hash(score.RESULT))


def read():
    data=load(RESULT)
    require(version()==data["version"],"review version")
    return data["groups"],data["clips"]


if __name__=="__main__":
    tests={}
    clips={}
    for g in pose.read():
        key=g["key"]
        tests[key],clips[key]=examples(pose.Scene(key),g["passes"])
        print(key,len(tests[key]),clips[key]["eligible"],flush=True)
    tests["both"]=[v for rows in tests.values()for v in rows]
    data={k:summary(v)for k,v in tests.items()}
    print(data["both"]["all"],flush=True)
    save(RESULT,dict(version=version(),groups=data,clips=clips))

