"""Match screen observations to people before looking at shirts or ground coordinates."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import math

import numpy as np
from scipy.optimize import linear_sum_assignment

from tools.court_audit import _overlap
import gs_reference as ref
import gs_source as src

DIRECT = ("joint", "expert", "zoom", "detail")
AUX = ("flow", "air")
SIDES = ("left","right")
PLAYERS = ("player","goalkeeper")
SCALE = 1920 / src.W
if SCALE != 1080 / src.H:
    raise RuntimeError("invalid scaling")


@dataclass
class Frame:
    number: int
    label: dict
    observed: dict
    athletes: list
    candidates: list
    pairs: dict
    allowed: list
    scores: list

    def track(self,pred):
        return self.observed["scene"],pred[0]


def actor_box(person):
    _,side,role,x,y,r,b=person[:7]
    if side not in ("H","A","?") or role not in ("player","keeper") or x>=r or y>=b:
        raise ValueError(("invalid athlete",person[:7]))
    return [v*SCALE for v in (x,y,r-x,b-y)]


def pair(number,label,frame):
    players=[v for v in label["objects"] if v["role"] in PLAYERS]
    visible=[v for v in frame["p"] if v[2]!="ref"]
    boxes=[actor_box(p)for p in visible]
    if any(p[2] not in ("ref","player","keeper")for p in frame["p"]):
        raise ValueError("unknown actor")
    if any(len(p)==9 and not frame["map"] for p in visible):
        raise ValueError("coordinate without registration")
    pairs={}
    allowed=[]
    scores=[]
    if players and boxes:
        iou=_overlap([a["box"] for a in players],boxes)
        good=iou>=.5
        # Lexicographic maximum of valid pair count and the sum of valid IoUs.
        rows,cols=linear_sum_assignment(good*(1+min(iou.shape)+iou),maximize=True)
        for i,j in zip(rows,cols,strict=True):
            if good[i,j]:
                pairs[players[i]["id"]]=visible[j]
                scores.append(float(iou[i,j]))
        allowed=[(players[i]["id"],visible[j])for i,j in zip(*np.where(good),strict=True)]
    return Frame(number,label,frame,players,visible,pairs,allowed,scores)


def align(game,run):
    ids=set()
    matches=[]
    for i,h,_,q in run["rows"]:
        if i in ids or h!=game["frames"][i]:
            raise ValueError("different frame")
        ids.add(i)
        matches.append(pair(i,game["rows"][i],q))
    return matches


def same_inputs(a,b):
    def samples(run):
        return {i:(h,pix) for i,h,pix,_ in run["rows"]}
    x,y=samples(a),samples(b)
    same=set(x)&set(y)
    if not same or any(x[i]!=y[i] for i in same):
        raise ValueError("different images for matched ticks")
    return same


def directions(film):
    votes=Counter()
    for t in film:
        for actor in t.athletes:
            pred=t.pairs.get(actor["id"])
            if pred is None or pred[1]=="?":
                continue
            votes[actor["side"],pred[1]]+=1
    a=votes["left","H"]+votes["right","A"]
    b=votes["left","A"]+votes["right","H"]
    return dict(left="H" if a>=b else "A",right="A" if a>=b else "H"),[a,b]


def eligible(t,actor):
    return bool(t.label["camera"] and ref.on_pitch(actor["point"]))


def metres(actor,pred):
    if len(pred)!=9:
        return None
    dx,dy=(a-b for a,b in zip(pred[7:],actor["point"],strict=True))
    if not math.isfinite(dx+dy):
        raise ValueError("invalid ground point")
    return math.hypot(dx,dy),abs(dx),abs(dy)


def ball(t):
    known=[v["box"] for v in t.label["objects"] if v["role"]=="ball"]
    b=t.observed["b"]
    method=None
    if b:
        if b[3] in DIRECT:
            method="direct"
        elif b[3] in AUX:
            method="aux"
        else:
            raise ValueError(("unknown ball origin",b[3]))
    normal=len(known)==1
    strict=relaxed=False
    if normal and b:
        x,y,w,h=known[0]
        u,v=b[0]*SCALE,b[1]*SCALE
        strict=x<=u<=x+w and y<=v<=y+h
        m=5*SCALE
        relaxed=x-m<=u<=x+w+m and y-m<=v<=y+h+m
    return dict(ball=int(normal),ballGiven=int(normal and bool(b)),ballHit=int(strict),
                ball5=int(relaxed),noBall=int(not known),multiBall=int(len(known)>1),
                noBallGiven=int(not known and bool(b)),multiGiven=int(len(known)>1 and bool(b)),
                direct=int(normal and method=="direct"),directHit=int(strict and method=="direct"),
                aux=int(normal and method=="aux"),auxHit=int(strict and method=="aux"))


def identity(film):
    truth={}
    reported={}
    counts=Counter()
    for t in film:
        for a in t.athletes:
            truth.setdefault(a["id"],len(truth))
        for p in t.candidates:
            reported.setdefault(t.track(p),len(reported))
        for ident,p in t.allowed:
            counts[truth[ident],reported[t.track(p)]]+=1
    weights=np.zeros((len(truth),len(reported)),dtype=np.int32)
    for (i,j),n in counts.items():
        weights[i,j]=n
    matched=int(weights[linear_sum_assignment(weights,maximize=True)].sum())
    return dict(ident=matched,truthIDs=len(truth),outputIDs=len(reported)),truth,reported

