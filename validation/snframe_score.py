"""Screen identifications and joint opportunities. No raw boxes are published."""
from __future__ import annotations

from collections import Counter,defaultdict
from itertools import combinations
import math
import time
import numpy as np
from scipy.optimize import linear_sum_assignment

from common import HERE,OUT,guard,save,load,file_hash
import snframe_index as index
import snframe_run as run
from camera_inventory import require

TAG="spatial-screen"
KEEPS=index.VALID[2:]
LEFT=index.VALID[::2]
REF=("Main referee","Side referee")
WALL="Wall of players"
BALL="Ball"
CANDIDATES=("joint","special","any","top","final")


def version():
    return guard(TAG,[HERE/n for n in ("SPATIAL_ROUND.md","SPATIAL_SCORE.md","SPATIAL_RUN.md","SPATIAL_LABELS.md","snframe_index.py",
                                "snframe_run.py","snframe_score.py","camera_inventory.py","common.py")])


def path(part):return OUT/TAG/f"{part}.json"


def inputs(part,code):
    return dict(code=code,part=part,actual=run.version(),app=file_hash(run.CHECK),
                index=index.version(),table=file_hash(index.REPORT))


def pair(a,b,limit=.5):
    if not a or not b:return {}
    x,y=np.asarray(a,float),np.asarray(b,float)
    areas=lambda p:np.prod(p[:,2:]-p[:,:2],axis=1)
    for boxes in (x,y):
        require(boxes.shape[1]==4 and np.all(boxes[:,2:]>boxes[:,:2]) and np.isfinite(boxes).all(),"positive rectangles")
    lo=np.maximum(x[:,None,:2],y[None,:,:2])
    hi=np.minimum(x[:,None,2:],y[None,:,2:])
    intersection=np.prod(np.maximum(0.,hi-lo),axis=2)
    iou=intersection/(areas(x)[:,None]+areas(y)[None,:]-intersection)
    ok=iou>=limit
    first,next_=linear_sum_assignment(ok*(min(iou.shape)+1+iou),maximize=True)
    return {int(i):int(j)for i,j in zip(first,next_,strict=True)if ok[i,j]}


def sides(labels,persons,assignment):
    c=Counter(pairs=math.comb(len(labels),2),linked=math.comb(len(assignment),2))
    for i,j in combinations(assignment,2):
        a=persons[assignment[i]][1]
        b=persons[assignment[j]][1]
        if a not in ("H","A")or b not in ("H","A"):continue
        same=(labels[i][0]in LEFT)==(labels[j][0]in LEFT)
        c.update(votes=1,correct=int((a==b)==same),together=int(same),same=int(same and a==b),
                 split=int(not same),unequal=int(not same and a!=b))
    return c


def contains(box,p,extra=0):
    x,y,u,v=box
    return x-extra<=p[0]<=u+extra and y-extra<=p[1]<=v+extra


def evidence(rects,pred):
    f=pred["frame"]
    actual=f["b"]
    joint=pred["joint"]or []
    expert=[b for options in pred["special"]for b in options]
    candidates=joint+expert
    best=[max(candidates,key=lambda q:q[2])]if candidates else []
    present=[actual]if actual else []
    source=dict(joint=joint,special=expert,any=candidates,top=best,final=present)
    one=len(rects)==1
    s=Counter(none=int(not rects),noneOut=int(not rects and bool(actual)),multiple=int(len(rects)>1),
          multipleOut=int(len(rects)>1 and bool(actual)),one=int(one),positions=len(rects),
          totalFinal=int(bool(actual)),tried=int(pred["joint"]is not None),second=int(bool(pred["special"])))
    require(len(rects)==0 or all(x<u and y<v for x,y,u,v in rects),"ball box format")
    for method,choices in source.items():
        q=dict(calls=int(bool(choices)),candidates=len(choices),offered=int(one and bool(choices)))
        for m,k in ((0,"hit"),(5,"loose")):
            q[k]=int(one and any(contains(rects[0],p,m)for p in choices))
        s.update({method+"_"+k:v for k,v in q.items()})
    s.update(lost=int(s["any_hit"]and not s["final_hit"]),new=int(s["final_hit"]and not s["any_hit"]))
    return s


def near_wall(refs,chosen,assignment,walls,ball):
    inside=[]
    for x in walls:
        crew=[i for i,(_,a,b,u,v)in enumerate(refs)if contains(x,((a+u)/2,(b+v)/2))]
        detected=[chosen[assignment[j]]for j in crew if j in assignment]
        known=[p for p in detected if p[1]in ("H","A")]
        inside.append((len(crew),len(detected),len(known)))
    supported=any(b>=3 for a,b,c in inside)
    colour=any(c>=3 for a,b,c in inside)
    return dict(walls=len(inside),wall=int(bool(inside)),trio=int(any(a>=3 for a,b,c in inside)),
        found=int(supported),labelled=int(colour),withBall=int(colour and ball["final_hit"]),
        wallBall=int(bool(inside)and ball["one"]),wallHit=int(bool(inside)and ball["final_hit"]))


def humans(labels,pred):
    players=[l for l in labels if l[0]in index.VALID]
    officials=[l for l in labels if l[0]in REF]
    c=Counter(people=len(players),refs=len(officials),keepers=sum(q[0]in KEEPS for q in players),
          outside=sum(min(x,y)<0 or u>960.000001 or v>540.000001 for _,x,y,u,v in players))
    raw=[[None,"?",k,*rect]for k,p,*rect in pred["people"]or []]
    rounded=[[None,"?",p[2],*np.rint(p[3:]).tolist()]for p in raw]
    for label,people in (("raw",raw),("rounded",rounded),("final",pred["frame"]["p"])):
        current=[q for q in people if q[2]!="ref"]
        others=[q for q in people if q[2]=="ref"]
        a=pair([g[1:]for g in players],[p[3:7]for p in current])
        b=pair([g[1:]for g in officials],[p[3:7]for p in others])
        counts=dict(out=len(current),linked=len(a),officialOut=len(others),officialHit=len(b),
                    keepOut=sum(p[2]=="keeper"for p in current),
                    keepBox=sum(players[i][0]in KEEPS for i in a),
                    keepHit=sum(players[i][0]in KEEPS and current[j][2]=="keeper"for i,j in a.items()))
        c.update({label+"_"+k:v for k,v in counts.items()})
    teams=sides(players,current,a)
    return players,current,a,c,teams


def photo(doc,pred):
    labels=doc["boxes"]
    players,chosen,linked,c,teams=humans(labels,pred)
    balls=evidence([p[1:]for p in labels if p[0]==BALL],pred)
    wall=near_wall(players,chosen,linked,[p[1:]for p in labels if p[0]==WALL],balls)
    c.update(balls)
    c.update(wall)
    c.update({"team_"+k:v for k,v in teams.items()})
    c.update(images=1,playing=int(pred["frame"]["state"]=="play"),mapped=int(pred["frame"]["map"]),
             strong=int(bool(doc["same"]["matched"])))
    return c



def valid(c):
    require(c["one"]+c["none"]+c["multiple"]==c["images"]>=c["playing"]>=c["mapped"]and
           c["wall"]>=c["trio"]>=c["found"]>=c["labelled"]>=c["withBall"]and
           c["walls"]>=c["wall"]>=c["wallBall"]>=c["wallHit"]>=c["withBall"],"group counts")
    for k in ("raw","rounded","final"):
        require(c[k+"_linked"]<=min(c["people"],c[k+"_out"])and
               c[k+"_officialHit"]<=min(c["refs"],c[k+"_officialOut"])and
               c[k+"_keepHit"]<=min(c[k+"_keepOut"],c[k+"_keepBox"])and
               c[k+"_keepBox"]<=min(c[k+"_linked"],c["keepers"]),"actor population")
    require(c["raw_out"]==c["rounded_out"]and c["raw_keepOut"]==c["rounded_keepOut"]and
            c["raw_officialOut"]==c["rounded_officialOut"],"same model candidates")
    require(c["team_pairs"]>=c["team_linked"]>=c["team_votes"]>=c["team_correct"]and
       c["team_together"]+c["team_split"]==c["team_votes"]and c["team_same"]+c["team_unequal"]==c["team_correct"],
        "same-picture team evidence")
    require(c["final_calls"]==c["noneOut"]+c["multipleOut"]+c["final_offered"]and
            c["final_hit"]-c["any_hit"]==c["new"]-c["lost"],"one observed ball")
    for k in CANDIDATES:
        require(c[k+"_candidates"]>=c[k+"_calls"]>=c[k+"_offered"]>=c[k+"_loose"]>=c[k+"_hit"]and
                c[k+"_offered"]<=c["one"],"ball windows")
    return c


def aggregate(labels,predictions):
    s=defaultdict(Counter)
    for label,p in zip(labels,predictions,strict=True):
        c=valid(photo(label,p))
        part=label["image"]
        for key in (("total","all"),("source",part),("fixture",label["game"]),("subset",label["source"][0]),
               ("anchors","shared"if c["strong"]else"weak"),("type",label["kind"]),
               ("wall","yes"if c["wall"]else"no"),("wall-"+part,"yes"if c["wall"]else"no"),
               ("scene",p["frame"]["state"]),("event-"+part,label["kind"])):
            s[key].update(c)
    return [dict(dimension=tag,group=name,stats=valid(q))for (tag,name),q in sorted(s.items())]


def read(part,code):
    q=load(path(part))
    require(inputs(part,code)==q["identity"],"unchanged inputs")
    rows=q["rows"]
    total=next(Counter(e["stats"])for e in rows if e["dimension"]=="total")
    require((total["images"],sum(e["dimension"]=="fixture"for e in rows))==index.cam.GROUPS[part],"image and match scope")
    broad=[e for e in load(index.REPORT)["rows"]if e["part"]==part]
    for k,a in (("people","players"),("wall","marked"),("walls","walls"),("positions","balls"),("strong","anchors")):
        require(total[k]==sum(z[a]for z in broad),"original counts")
    for dimensions in (("source",),("subset",),("fixture",),("wall",),("wall-actions","wall-replays"),
                 ("anchors",),("type",),("scene",),("event-actions","event-replays")):
        tallies=Counter()
        for row in rows:
            if row["dimension"]in dimensions:tallies.update(valid(Counter(row["stats"])))
        require(total==tallies,"same populations in each breakdown")
    return rows


def main():
    started=time.monotonic()
    code=version()
    for part in run.PARTS:
        if not path(part).exists():
            sig=inputs(part,code)
            reports=run.read(part,sig["actual"])
            records=index.read(part,sig["index"])
            rows=aggregate(records,reports)
            require(sig==inputs(part,code)and code==version(),"same scoring code")
            save(path(part),dict(identity=sig,rows=rows))
        result=read(part,code)
        total=next(e["stats"]for e in result if e["dimension"]=="total")
        print(part,{key:total[key]for key in ("images","people","final_out","final_linked","one","any_hit","final_hit",
              "wall","found","withBall")},round(time.monotonic()-started,2),flush=True)


if __name__=="__main__":main()

