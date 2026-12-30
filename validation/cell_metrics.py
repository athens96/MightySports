"""All conditions use the same original-frame definitions for the remote soccer cameras."""
from __future__ import annotations
import numpy as np

from common import rates
from matchers import assign
from tools.court_audit import _overlap
from score_aerial import valid


def spatial(rects,boxes):
    p=np.asarray(rects,float)[:,:4]if len(rects)else np.empty((0,4))
    if not valid(p).all():
        raise ValueError("bad predicted box")
    ids=np.flatnonzero(valid(boxes))
    q=boxes[ids]
    if not len(p)or not len(q):
        return [],[],[]
    iou=_overlap(p,q)
    first=assign(np.where(iou>=.5,1-iou,np.inf))
    pc=p[:,:2]+p[:,2:]*.5
    qc=q[:,:2]+q[:,2:]*.5
    radius=np.linalg.norm(q[:,2:],axis=1)*.5
    d=np.linalg.norm(pc[:,None]-qc,axis=2)
    secondary=assign(np.where(d<=radius,d,np.inf))
    return [int(ids[j])for _,j in first],[int(ids[j])for _,j in secondary],[
        float(d[i,j]) for i,j in first]


def evaluate(proposal,ref):
    people=proposal["people"]
    a,b,errors=spatial(people,ref[:22])
    truth=int(valid(ref[:22]).sum())
    bv=bool(valid(ref[-1]))
    candidates=proposal["balls"]
    test=[]
    dist=None
    if bv and candidates:
        x,y,w,h=ref[-1]
        for u,v,*_ in candidates:
            test.append(bool(x<=u<=x+w and y<=v<=y+h))
        px,py=candidates[0][:2]
        dist=float(np.hypot(x+w/2-px,y+h/2-py))
    return dict(player=rates(len(a),len(people),truth),half=rates(len(b),len(people),truth),
                ids=a,halfIds=b,centerResidual=errors,
                reference=bv,ball=bool(candidates),candidates=len(candidates),
                first=bool(test and test[0]),any=any(test),near=dist is not None and dist<=12,dist=dist)


def standard(f,w,h):
    rects=[]
    for p in f["players"]:
        rects.append([(p["u"]-p["w"]*.5)*w,(p["v"]-p["h"])*h,p["w"]*w,p["h"]*h])
    ball=f["ball"]
    return dict(people=rects,balls=[]if not ball else [[ball["u"]*w,ball["v"]*h]])

