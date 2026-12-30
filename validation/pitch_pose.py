"""Square-pixel, centred pinhole variant of the single image solver.

The scaled Jacobian on the terrain at the principal point has principal
directions aligned with the horizon and its perpendicular. Its shorter axis
is parallel to the horizon. Model tilt and zoom via the two scales and the
horizon distance. Nothing here uses player locations or temporal smoothing.
"""
from __future__ import annotations

import math

import cv2 as cv
import numpy as np

import pitch_fit as free

# State u, v, rotation in terrain coordinates, parallel and normal scales,
# inverse horizon distance and signed camera roll.
EXCEPTIONS=(ValueError,FloatingPointError,np.linalg.LinAlgError,cv.error)


def ground(q,derivative=False):
    x,y,p,s,d,c,r=q
    a,b=math.cos(p),math.sin(p)
    u,v=math.cos(r),math.sin(r)
    along=np.array([a,b,0.])
    side=np.array([-b,a,0.])
    centre=np.array([x,y,1.])
    m=s*along
    n=d*side+c*centre
    g=np.array([u*m-v*n,v*m+u*n,centre]).T
    if not derivative:return g
    j=np.zeros((3,3,7))
    z=np.array([-c*v,c*u,1.])
    j[0,:,0]=z
    j[1,:,1]=z
    j[:,0,2]=u*s*side+v*d*along
    j[:,1,2]=v*s*side-u*d*along
    j[:,0,3]=u*along
    j[:,1,3]=v*along
    j[:,0,4]=-v*side
    j[:,1,4]=u*side
    j[:,0,5]=-v*centre
    j[:,1,5]=u*centre
    j[:,0,6]=-g[:,1]
    j[:,1,6]=g[:,0]
    return g,j.reshape(9,7)[:8]


def physical(q):
    _,_,_,s,d,c,_=q
    if s<=0 or d<=s or c<=0:
        raise ValueError("invalid camera")
    vertical=math.sqrt(1-(s/d)**2)
    height=free.UNIT*s*vertical/c
    focal=free.SIZE*d/s*vertical/c
    return height,focal


def valid(q):
    x,y,p,s,d,c,r=q
    if not -4<x<4 or not -3<y<3 or not (.025<s<3.5 and s<d<12 and .015<c<6 and abs(r)<.28):
        return False
    h,f=physical(q)
    return 1<h<125 and 160<f<32_000


def from_seed(g):
    t=g[:2,2]
    w=g[2,:2]
    c=np.linalg.norm(w)
    if c<1e-4 or w[1]<=0:
        raise ValueError("no lower horizon")
    r=math.atan2(-w[0],w[1])
    if abs(r)>.25:r=0.
    jac=g[:2,:2]-np.outer(t,w)
    dx,dy=(jac@np.array([[math.cos(r),-math.sin(r)],[math.sin(r),math.cos(r)]])).T
    if dx[0]*dy[1]<=dx[1]*dy[0]:
        raise ValueError("flipped field")
    s=np.linalg.norm(dx)
    d=np.linalg.norm(dy)
    # The projection normal to the horizon is usually estimated more reliably.
    p=math.atan2(-dy[0]+dx[1],dy[1]+dx[0])
    return np.array([*t,p,s,max(s*1.02,d),c,r])


def prior(q):
    # Soft prior for a level picture. The camera can roll when the data support it.
    return q[6]*90.


def cost(q,obs,band):
    diff=free.residual(ground(q),obs)
    return free.objective(diff,obs,band)*band**2+prior(q)**2


def optimize(seed,obs,steps=10):
    q=seed.copy()
    for i in range(steps):
        band=10 if i<2 else 5
        g,dg=ground(q,True)
        r,dr=free.residual(g,obs,True)
        j=dr@dg
        a=j.T*free.robust(r,obs,band)
        normal=a@j
        normal[-1,-1]+=90.**2
        normal.flat[::8]+=.0001*np.maximum(1,np.diag(normal))
        neg=-a@r
        neg[-1]-=prior(q)*90.
        step=np.linalg.solve(normal,neg)
        if np.linalg.norm(step)<1.e-7:break
        loss=free.objective(r,obs,band)*band**2+prior(q)**2
        for factor in (1.,.5,.25,.125,.0625):
            choice=q+factor*step
            if valid(choice)and cost(choice,obs,band)<loss:
                q=choice
                break
        else:break
    return q


def report(q,d):
    g=ground(q)
    if not valid(q) or not free.sanity(g,d):return None
    err,j=free.residual(g,d,True)
    _,dg=ground(q,True)
    p,l=free.support(err,d)
    ok=p*2+l
    if ok<8 or ok<.52*len(err):return None
    sv=np.linalg.svd((j@dg)*np.sqrt(free.robust(err,d,5))[:,None],compute_uv=False)
    if len(sv)<7 or sv[-1]<1.e-7 or sv[0]/sv[-1]>100_000:return None
    h=free.convert(g)
    if h is None:return None
    height,focal=physical(q)
    return dict(matrix=h.tolist(),method="pose",loss=round(float(free.objective(err,d,6)/len(err)),7),
                condition=round(float(sv[0]/sv[-1]),4),inside=ok,points=p,ends=l,total=len(err),
                area=round(d.spread(),6),median=round(float(np.median(np.abs(err))),4),
                height=round(float(height),5),focal=round(float(focal),5),roll=round(float(q[6]),6))


def limited(d,mixed):
    if mixed is None:return None
    try:
        g=free.invert(np.array(mixed["matrix"]))
        q=from_seed(g)
        if not valid(q):return None
        return report(optimize(q,d),d)
    except EXCEPTIONS:
        return None


def select(base,result):
    if result is None or result["inside"]<base["inside"]-1:return base
    if result["loss"]>base["loss"]+.15:return base
    return result

