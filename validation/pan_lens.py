"""Pilot-only mapping alternatives for fixed panoramas. No match events or player trajectories in fitting."""
from __future__ import annotations

import re
import cv2 as cv
import numpy as np
from scipy.interpolate import RBFInterpolator
from scipy.optimize import least_squares

from football.anchors import pitch_transform, validate_views
from football.pitch import project

PATTERN=r"\(([0-9.]+),\s*([0-9.]+)\)"
TARGETS=(
    (0,0),(105,0),(105,68),(0,68),(52.5,0),(52.5,68),
    (16.5,13.84),(16.5,54.16),(88.5,13.84),(88.5,54.16),(52.5,34),
    (0,30.34),(105,37.66),(27.5,68),(77.5,68),(52.5,24.85))


def references(meta, points):
    coords=[]
    for k,v in points.items():
        m=re.fullmatch(PATTERN,k)
        if not m or len(v)!=2:
            raise ValueError("bad coordinate")
        coords.append([*map(float,m.groups()),*map(float,v)])
    a=np.array(coords,dtype=float)
    wh=np.array([meta["width"],meta["height"]],dtype=float)
    if len(a)<24 or not np.isfinite(a).all() or len(np.unique(a[:,2:],axis=0))!=len(a):
        raise ValueError("too few independent markers")
    if len(np.unique(a[:,:2],axis=0))!=len(a) or not np.all((a>=0)&(a<=[105,68,*wh])):
        raise ValueError("outside frame")
    return a[:,:2],a[:,2:]


def spread(field,limit):
    """Equal opportunities to select four corners, sidelines, boxes and the center."""
    sel=[]
    for point in TARGETS:
        dist=np.linalg.norm(field-point,axis=1)
        idx=int(np.argmin(dist))
        if idx not in sel and dist[idx]<.2:
            sel.append(idx)
        if len(sel)==limit:
            break
    if not sel:
        sel.append(int(np.argmin(field.sum(axis=1))))
    if not 4<=limit<=len(field):
        raise ValueError("bad selection size")
    while len(sel)<limit:
        dist=np.linalg.norm(field[:,None,:]-field[None,sel,:],axis=2)
        sel.append(int(np.argmax(dist.min(axis=1))))
    if len(set(sel))!=limit:
        raise ValueError("duplicate landmark")
    return np.array(sel)


def flat(field,pixel,wh):
    pts=np.column_stack((pixel/wh,field))
    try:
        validate_views([dict(t=0,points=pts.tolist())],1.)
        real=pitch_transform(pts)
    except ValueError:
        return None
    return lambda p:project(real,p/wh)


def direct(field,pixel):
    h,_=cv.findHomography(field,pixel,0)
    if h is None:
        raise ValueError("invalid reference homography")
    inv=np.linalg.inv(h)
    return lambda p:project(inv,p)


def tps(field,pixel):
    transform=RBFInterpolator(pixel*[1.,3.],field,kernel="thin_plate_spline",smoothing=0.)
    def apply(q):
        x=np.asarray(q)
        return transform((x*[1.,3.]).reshape(-1,2)).reshape(x.shape)
    return apply


def axes(p):
    yaw,pitch,roll=p[3:6]
    cy,cp,cr=np.cos([yaw,pitch,roll])
    sy,sp,sr=np.sin([yaw,pitch,roll])
    right=np.array([cy,sy,0.])
    down=np.array([-sy*sp,cy*sp,-cp])
    front=np.array([sy*cp,-cy*cp,-sp])
    return np.stack([cr*right-sr*down,sr*right+cr*down,front])


def to_image(field,p,kind):
    """Equal angle and cylindrical lens hypotheses. Camera height is in metres."""
    xyz=np.column_stack((field,np.zeros(len(field))))-p[:3]
    x,y,z=(xyz@axes(p).T).T
    if kind=="angular":
        radius=np.maximum(1.e-9,np.hypot(x,y))
        angle=np.arctan2(radius,z)
        scale=angle/radius*(1+p[10]*angle**2)
        image=np.column_stack((x*scale,y*scale))
    elif kind=="cylinder":
        angle=np.arctan2(x,z)
        image=np.column_stack((angle*(1+p[10]*angle**2),np.arctan2(y,np.hypot(x,z))))
    else:
        raise ValueError("camera")
    return image*p[6:8]+p[8:10]


def back(pixel,p,kind):
    points=np.asarray(pixel,dtype=float)
    q=(points.reshape(-1,2)-p[8:10])/p[6:8]
    u,v=q.T
    radius=np.maximum(1e-12,np.hypot(u,v)) if kind=="angular" else u
    angle=radius.copy()
    for _ in range(7):
        angle-=(angle*(1+p[10]*angle**2)-radius)/np.maximum(.15,1+3*p[10]*angle**2)
    if kind=="angular":
        factor=np.sin(angle)/radius
        rays=np.column_stack((u*factor,v*factor,np.cos(angle)))
    elif kind=="cylinder":
        rays=np.column_stack((np.sin(angle)*np.cos(v),np.sin(v),np.cos(angle)*np.cos(v)))
    else:
        raise ValueError("camera")
    world=rays@axes(p)
    scale=np.where(world[:,2]<-1e-8,p[2]/np.maximum(1e-8,-world[:,2]),np.nan)
    result=p[:2]+world[:,:2]*scale[:,None]
    return result.reshape(points.shape)


def fit(field,pixel,wh,kind):
    w,h=wh
    # Fixed geometric penalties stabilize center / tilt for a short landmark list.
    prior=np.array([52.5,85,10.,0.,.37,0.,w*.36,w*.36,w/2,h/2,0.])
    lower=np.array([10.,69.,2.,-.65,-.2,-.25,w*.20,w*.14,w*.35,-h*.1,-.055])
    upper=np.array([95.,160.,50.,.65,1.1,.25,w*.82,w*.90,w*.65,h*1.1,.18])
    weight=np.array([.08,.03,.1,5,4,8,1/w,2/w,9/w,1/h,3.])
    def errors(params):
        residual=to_image(field,params,kind)-pixel
        return np.r_[residual.ravel(),weight*(params-prior)]
    return least_squares(errors,prior,bounds=(lower,upper),max_nfev=200,x_scale="jac",
                         loss="soft_l1",f_scale=5.).x


def inverse(field,pixel,wh,kind):
    params=fit(field,pixel,wh,kind)
    return lambda x:back(x,params,kind)

