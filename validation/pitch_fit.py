"""Ground-plane solutions from noisy point and partial straight-line observations.

A correspondence for a cut-off line constrains only the direction normal to it.
The measured endpoints do not have to be pitch corners. The robust re-fit uses
pixel residuals, analytic derivatives and bounded iterative reweighting.
"""
from __future__ import annotations

import ast
from dataclasses import dataclass
from functools import lru_cache

import cv2 as cv
import numpy as np

from camera_inventory import require
from common import RAW,OUT,load
from fetch import is_valid

# Normalized coordinates for the inverse map from image to field.
CENTER=np.array([480.,270.])
SIZE=480.
UNIT=35.
PITCH=np.array([52.5,34.])
SCREEN=np.array([[1,0,-480],[0,1,-270],[0,0,480.]])/480
BOARD=np.array([[UNIT,0,52.5],[0,UNIT,34.],[0,0,1.]])
ELEVATED=(12,15,16,19)
NOT_LINES={7,8,9,10,11,12}
TURN=np.array([[-1.,0,105],[0,-1.,68],[0,0,1.]])
BASIS=np.eye(3)[None,:2,:]


@lru_cache(maxsize=1)
def layout():
    name="pnl-layout/utils/utils_calib.py"
    ref=load(OUT/"pnl-layout-inputs.json")[name]
    require(is_valid(RAW/name,ref["size"],ref["digest"])and ref["size"]<250_000,"layout reference")
    # Source is data only: no import, eval, exec or remote repository classes.
    tree=ast.parse((RAW/name).read_text(encoding="utf-8"))
    keys={"keypoint_world_coords_2D","line_world_coords_3D"}
    arrays={}
    for item in tree.body:
        if isinstance(item,ast.Assign)and isinstance(item.value,ast.List)and isinstance(item.targets[0],ast.Name):
            field=item.targets[0].id
            if field in keys:
                require(field not in arrays,"ambiguous landmarks")
                arrays[field]=np.array(ast.literal_eval(item.value),dtype=float)
    xy,uv=arrays["keypoint_world_coords_2D"],arrays["line_world_coords_3D"]
    require(xy.shape==(57,2)and uv.shape==(23,2,3)and np.isfinite(xy).all() and
            np.isfinite(uv).all() and np.max(uv[:,:,2])==0,"layout shapes")
    ground=(uv[:,:,2]==0).all(axis=1)
    require(set(np.flatnonzero(~ground)+1)==NOT_LINES,"ground-only mask")
    uv=uv[:,:,:2]
    points=homogeneous((xy-PITCH)/UNIT)
    edges=homogeneous(((uv-PITCH)/UNIT).reshape(-1,2)).reshape(-1,2,3)
    basis=np.cross(edges[:,0],edges[:,1])
    basis/=np.maximum(np.linalg.norm(basis[:,:2],axis=1,keepdims=True),1e-9)
    return points,basis,ground


def homogeneous(xy):
    return np.column_stack((xy,np.ones(len(xy))))


def divide(p):
    if np.any(abs(p[...,2])<1e-9):
        raise FloatingPointError("projection horizon")
    return p[...,:2]/p[...,2,None]


def standardize(h):
    return h/h[2,2]if np.isfinite(h).all()and abs(h[2,2])>1e-8 else None


def convert(g):
    if g is None:return None
    return standardize(BOARD@g@SCREEN)


def invert(h):
    return standardize(np.linalg.inv(BOARD)@h@np.linalg.inv(SCREEN))


@dataclass
class Samples:
    image:np.ndarray
    pitch:np.ndarray
    confidence:np.ndarray
    cut:np.ndarray
    planes:np.ndarray
    weights:np.ndarray

    def spread(self):
        xy=self.pixels()
        if len(xy)<3:return 0.
        return cv.contourArea(cv.convexHull(xy.astype(np.float32)))*SIZE*SIZE/(960*540)

    def pixels(self):
        return np.concatenate((self.image,self.cut[:,:2]))


def observed(row,threshold=.3434,line_min=.68,offset=0.,include_lines=True,without_tangents=False):
    xy,cross,ground=layout()
    key=np.asarray(row["key"],float).reshape(57,3)
    good=key[:,2]>=threshold
    good[np.array(ELEVATED)-1]=False
    if without_tangents:good[36:44]=False
    points=key[good]
    line=np.asarray(row["line"],float).reshape(23,2,3)
    length=np.linalg.norm(line[:,1,:2]-line[:,0,:2],axis=1)
    keep=ground&(line[:,:,2].min(axis=1)>=line_min)&(length>=34)&include_lines
    endpoints=line[keep].reshape(-1,3)
    return Samples((points[:,:2]+offset-CENTER)/SIZE,xy[good],points[:,2],
           homogeneous((endpoints[:,:2]+offset-CENTER)/SIZE),np.repeat(cross[keep],2,axis=0),endpoints[:,2])


def residual(g,d,jacobian=False):
    """Reprojection in pixels. Derivatives wrt inverse normalized map, H[2,2] fixed."""
    inv=np.linalg.inv(g)
    pred=divide(d.pitch@inv.T)
    observed_line=d.planes@g
    norm=np.linalg.norm(observed_line[:,:2],axis=1)
    if np.any(norm<1e-10):
        raise FloatingPointError("line on horizon")
    line=np.einsum("ij,ij->i",d.cut,observed_line)/norm
    r=SIZE*np.r_[(pred-d.image).ravel(),line]
    if not jacobian:return r
    left=pred[:,:,None]*inv[2][None,None,:]-inv[:2][None,:,:]
    jp=np.einsum("cdi,cj->cdij",left,homogeneous(pred)).reshape(-1,9)
    normalized=observed_line/norm[:,None]
    normalized[:,2]=0.
    right=(d.cut-line[:,None]*normalized)/norm[:,None]
    jl=np.einsum("ci,cj->cij",d.planes,right).reshape(-1,9)
    return r,SIZE*np.concatenate((jp,jl))[:,:8]


def seed_points(d):
    if len(d.image)<4:return None
    h,mask=cv.findHomography(d.pitch[:,:2].copy(),d.image,cv.RANSAC,8/SIZE,maxIters=500,confidence=.995)
    if h is None or mask is None or mask.sum()<4:return None
    if not np.isfinite(h).all()or abs(np.linalg.det(h))<1e-10:return None
    return standardize(np.linalg.inv(h))


def seed_lines(d):
    if len(d.cut)<2 or len(d.image)*2+len(d.cut)<8:return None
    rhs=BASIS-d.pitch[:,:2,None]*np.eye(3)[2][None,None,:]
    jp=np.einsum("cdi,cj->cdij",rhs,homogeneous(d.image)).reshape(-1,9)
    jl=np.einsum("ci,cj->cij",d.planes,d.cut).reshape(-1,9)
    design=np.vstack((jp,jl))
    weight=np.r_[np.repeat(d.confidence,2),d.weights]
    _,s,v=np.linalg.svd(design*weight[:,None],full_matrices=len(design)==8)
    if s[7]<1e-5:return None
    return standardize(v[-1].reshape(3,3))


def partition(r,n):
    point=r[:2*n].reshape(-1,2)
    return np.linalg.norm(point,axis=1),r[2*n:]


def support(r,d):
    a,b=partition(r,len(d.image))
    p=a<=10
    q=abs(b)<=10
    return int(p.sum()),int(q.sum())


def robust(r,d,scale):
    p,l=partition(r,len(d.image))
    pc=d.confidence/(1+(p/scale)**2)
    lc=d.weights/(1+(l/scale)**2)
    return np.r_[np.repeat(pc,2),lc]


def objective(r,d,scale):
    p,l=partition(r,len(d.image))
    return (2*np.dot(d.confidence,np.log1p((p/scale)**2))+
            np.dot(d.weights,np.log1p((l/scale)**2)))


def refine(seed,d,steps=8):
    g=seed.copy()
    for iteration in range(steps):
        r,j=residual(g,d,True)
        width=10 if iteration<2 else 5
        w=robust(r,d,width)
        a=j.T*w
        normal=a@j
        normal.flat[::9]+=.0001*np.maximum(1,np.diag(normal))
        step=np.linalg.solve(normal,-a@r)
        if np.linalg.norm(step)<1e-7:break
        loss=objective(r,d,width)
        for factor in (1.,.5,.25,.125):
            proposed=g.copy()
            proposed.flat[:8]+=step*factor
            v=residual(proposed,d)
            if objective(v,d,width)<=loss:
                g=proposed
                break
        else:break
    return g


def sanity(g,d,relax=False):
    if g is None or not np.isfinite(g).all()or np.linalg.cond(g)>3000:return False
    # In the local support area, 10 pixel moves need to represent finite non-collinear steps.
    p=np.median(d.pixels(),axis=0)
    a,b,c=UNIT*divide(homogeneous(p+np.array([[0.,0],[10/SIZE,0],[0,10/SIZE]]))@g.T)
    dx=b-a
    dy=c-a
    turn=abs(dx[0]*dy[1]-dy[0]*dx[1])
    return bool(np.max(np.abs(a))<68 and .02<np.linalg.norm(dx)<5 and .02<np.linalg.norm(dy)<8
                and .001<turn<25 and (relax or 0<dx[0]*dy[1]-dy[0]*dx[1]))


def report(g,d,kind):
    if not sanity(g,d):return None
    r=residual(g,d)
    npair,nline=support(r,d)
    used=len(r)
    ok=npair*2+nline
    if ok<8 or ok<.52*used:return None
    h=convert(g)
    if h is None:return None
    _,j=residual(g,d,True)
    s=np.linalg.svd(j*np.sqrt(robust(r,d,5))[:,None],compute_uv=False)
    if len(s)<8 or s[-1]<1e-8:return None
    return dict(matrix=h.tolist(),method=kind,loss=round(float(objective(r,d,6)/used),7),
                condition=round(float(s[0]/s[-1]),4),inside=ok,points=npair,ends=nline,total=used,
                area=round(d.spread(),6),median=round(float(np.median(np.abs(r))),4),latency=0)


def fit(d,mixed=True):
    if len(d.image)*2+len(d.cut)<8 or d.spread()<.002:return None
    candidates=[]
    for method,solver in (("points",seed_points),("blend",seed_lines)):
        if not mixed and method=="blend":continue
        try:
            g=solver(d)
            if g is None:continue
            if mixed:g=refine(g,d)
            found=report(g,d,method)
            if found is not None:candidates.append(found)
        except (FloatingPointError,np.linalg.LinAlgError,cv.error):
            continue
    return min(candidates,key=lambda q:q["loss"])if candidates else None

