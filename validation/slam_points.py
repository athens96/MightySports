"""Validate and join point streams without consulting their final results."""
from __future__ import annotations

from collections import Counter
from itertools import groupby
import re

import slam_index as data
from slam_rules import Point, Board, compare, display, finish

KEY=re.compile(r"([1-9]\d*)_([1-9]\d*)_([1-9]\d*)_([12])")
PAIRINGS=(("beats","hawk"),("chart","hawk"),("chart","beats"))
CODES=("server","key","range","score","noScore","tiebreak","side","attempt","winner")


def court_rows(h,raw):
    ids=(h["player1_id"],h["player2_id"])
    if len(set(ids))!=2 or ""in ids:
        raise ValueError("missing competitors")
    stats=Counter(rows=len(raw),invalid=0,firstFault=0,repeated=0,secondOnly=0,noDecision=0)
    usable=[]
    prior=None
    for r in raw:
        key=KEY.fullmatch(r["point_ID"])
        if not key:
            stats["invalid"]+=1
            if r["point_ID"]!="NA"or r["is_track_avail"]!="False":
                raise ValueError("unresolved tracking ID")
            continue
        fields=tuple(map(int,key.groups()))
        if (tuple(map(int,(r[k+"_num"]for k in ("set","game","point","serve"))))!=fields
                or {r["server_id"],r["returner_id"]}!=set(ids)or prior is not None and fields<=prior):
            raise ValueError("unpaired point")
        usable.append((fields,r))
        prior=fields
    points=[]
    for ordering,rows in groupby(usable,lambda p:p[0][:3]):
        series=list(rows)
        steps=tuple((p[-1],int(q["is_fault"]))for p,q in series)
        if steps[0][0]==2:
            stats["secondOnly"]+=1
        if steps[0]==(1,1):
            stats["firstFault"]+=1
            initial=series[0][1]
            if len(series)==1:
                stats["noDecision"]+=1
                continue
            stats["repeated"]+=initial["point_winner_id"]!=""
            if series[1][1]["server_id"]!=initial["server_id"]:
                raise ValueError("different servers on two attempts")
        elif len(series)!=1:
            raise ValueError("extra attempt")
        fields,r=series[-1]
        server=ids.index(r["server_id"])
        winner=ids.index(r["point_winner_id"])
        if (r["is_doublefault"]!=r["is_fault"]or r["is_fault"]=="1"and fields[-1]!=2):
            raise ValueError("invalid final attempt")
        points.append(Point(server,winner,fields[-1],int(r["is_ace"]),int(r["is_doublefault"]),r))
    if len(points)+stats["invalid"]+stats["firstFault"]!=len(raw):
        raise ValueError("more than one point per attempt")
    return points,dict(stats)


def beat_points(rows):
    points=[]
    for i,r in enumerate(rows,1):
        if i!=int(r["PointNumber"]):
            raise ValueError("missing tournament point")
        s=r["PointServer"]
        points.append(Point(int(s)-1,int(r["PointWinner"])-1,int(r["ServeNumber"]),
                  int(r["P"+s+"Ace"]),int(r["P"+s+"DoubleFault"]),r))
    return points


def chart_points(rows):
    points=[]
    for i,r in enumerate(rows,1):
        if i!=int(r["Pt"]):
            raise ValueError("missing chart point")
        code=(r["2nd"]or r["1st"]).strip()
        known=bool(re.match(r"^c*[0456]",code))
        points.append(Point(int(r["Svr"])-1,int(r["PtWinner"])-1,
                            1+int(bool(r["2nd"]))if known else None,None,None,r))
    return points


def precheck(board,p,name):
    w=board
    s=w.server
    key=w.key
    tie=w.target is not None
    r=p.row
    errors=Counter()
    errors["server"]=p.server!=s
    errors["winner"]=bool(p.ace and p.winner!=p.server or p.double and p.winner==p.server)
    errors["attempt"]=bool(p.double and p.attempt!=2)
    if name=="hawk":
        actual=tuple(map(int,r["point_ID"].split("_")[:3]))
        errors["key"]=key!=actual
        errors["tiebreak"]=tie!=bool(int(r["is_tiebreak"]))
        errors["side"]=(r["court_side"]=="DeuceCourt")!=(sum(w.points)%2==0)
        raw=(w.points[s],w.points[1-s])
        if not r["server_score"]or not r["returner_score"]:
            errors["noScore"]=True
        else:
            errors["score"]=raw!=(int(r["server_score"]),int(r["returner_score"]))
    elif name=="beats":
        errors["key"]=int(r["SetNo"])!=key[0]or int(r["GameNo"])!=w.games_done+1
    elif name=="chart":
        errors["key"]=(int(r["Gm#"].split()[0])!=w.games_done+1 or
                        (int(r["Set1"]),int(r["Set2"]))!=tuple(w.sets)or
                        (int(r["Gm1"]),int(r["Gm2"]))!=tuple(w.games))
        a,b=display(w.points,tie)
        errors["score"]=r["Pts"]!=("-".join((b,a)if s else (a,b)))
    else:
        raise ValueError(name)
    return errors


def replay(match,name,points):
    raw=match["reference"]
    side=match["order"][name]
    if not points:
        return None,{}
    b=Board(match["edition"][1],int(raw["best_of"]),points[0].server)
    log={}
    errors=Counter(dict.fromkeys(CODES,0))
    first=None
    for p in points:
        if b.winner is not None:
            errors["range"]=len(points)-b.count
            first=first or b.count+1
            break
        key=b.key
        issue=precheck(b,p,name)
        # Compare the score after a point only away from end-of-game conventions.
        played=b.step(p)
        if name=="beats"and not played:
            issue["score"]=(p.row["P1Score"],p.row["P2Score"])!=display(b.points,b.target is not None)
        if any(issue.values()):
            first=first or b.count
        errors.update(issue)
        if key in log:
            raise ValueError("duplicate replay key")
        log[key]=p
    flow=not any(errors[k]for k in ("key","server","range"))
    clean=not any(errors.values())
    decision=compare(b,raw,side)
    eligible=flow and decision["terminal"]and finish(raw)=="regular"
    return dict(n=len(points),used=b.count,errors=dict(errors),first=first,flow=flow,clean=clean,eligible=eligible,verified=eligible and clean,
                **decision),log


def common(left,right,flip):
    keys=sorted(left.keys()&right.keys())
    server=winner=known=same_attempt=links=plays=0
    for k in keys:
        a,b=left[k],right[k]
        good=a.server==b.server^flip
        who=a.winner==b.winner^flip
        server+=good
        winner+=who
        if good and who:
            links+=1
            if a.attempt and b.attempt:
                known+=1
                same_attempt+=a.attempt==b.attempt
                plays+=a.attempt==b.attempt and not (a.double or b.double)
    return dict(keys=len(keys),server=server,winner=winner,same=links,known=known,attempt=same_attempt,legal=plays)


def build(match,cat):
    raw=match["reference"]
    names=match["order"]
    scans={"beats":beat_points(match["raw"]),"chart":chart_points(match["book"])}
    metadata={}
    if "hawk"in names:
        k=match["hawk"]
        h=cat[k]
        out,stats=court_rows(h,list(data.rows(data.sheet_path(k))))
        metadata=dict(stats=stats,sourceStatus=h["match_status"])
        scans["hawk"]=out
    evaluated={}
    points={}
    for name,values in scans.items():
        if values:
            evaluated[name],points[name]=replay(match,name,values)
    compared={}
    for x,y in PAIRINGS:
        if x not in evaluated or y not in evaluated:
            continue
        a,b=evaluated[x],evaluated[y]
        q=common(points[x],points[y],names[x]^names[y])
        exact=a["flow"]and b["flow"]and q["same"]==a["n"]==b["n"]
        finished=exact and a["eligible"]and b["eligible"]
        compared[x+"_"+y]=dict(**q,flow=a["flow"]and b["flow"],exact=exact,regular=finished,
            clean=finished and a["clean"]and b["clean"],left=a["n"],right=b["n"])
    return dict(key=match["key"],edition=match["edition"],status=finish(raw),available=list(names),**metadata,
                scores=evaluated,links=compared),points

