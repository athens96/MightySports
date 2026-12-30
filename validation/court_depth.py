"""APIDIS calibrated array. Reconstruct only from 2-D inputs, without 3-D references."""
from __future__ import annotations

from itertools import combinations
import math

import cv2 as cv
import numpy as np
from scipy.io import loadmat

from apidis_raw import AP, CAMERAS, checked

CAL=AP/"all/calibration/CalibApidis"
TICKS=np.arange(4500,dtype=np.int64)*40_000
MAX_PIXEL=12
MIN_ANGLE=7.5
WORLD=np.array((.01,.01,-.01))


def fixed_data(path):
    # Read data arrays only, never MATLAB scripts.
    checked(path)
    return {k:v for k,v in loadmat(path,simplify_cells=True).items() if not k.startswith("_")}


class Camera:
    def __init__(self,index):
        m=fixed_data(CAL/f"Cam{index}_calib_court.mat")
        self.id=index
        self.fish=(index in (3,5))
        assert m["Distortion_model"]==("kannala" if self.fish else "toolbox_traditional")
        rotation=m["R"].astype(float)
        assert np.allclose(rotation.T@rotation,np.eye(3),atol=1.e-8,rtol=0)
        assert abs(np.linalg.det(rotation)-1)<1.e-7
        self.rotation=rotation*np.array([1,1,-1])
        self.translation=m["T"].astype(float)*.01
        self.origin=-self.translation@self.rotation
        self.K=m["KK"].astype(float)
        if self.fish:
            p=m["p"]
            self.linear,self.cubic=p[:2]
            self.scale=p[2:4]
            self.principal=p[4:]
            self.limit=m["thetamax"]
            assert self.linear+3*self.cubic*self.limit**2>0
        else:
            self.coeff=m["kc"].astype(float)
            assert np.allclose(self.K[2],[0,0,1]) and m["alpha_c"]==0
            self.scale=np.diag(self.K)[:2]
            self.principal=self.K[:2,2]

    def project(self,points):
        local=points@self.rotation.T+self.translation
        z=local[:,2]
        good=z>1.e-5
        if self.fish:
            scale=np.linalg.norm(local[:,:2],axis=1)
            theta=np.arctan2(scale,z)
            good&=theta<=self.limit
            radius=theta*(self.linear+self.cubic*theta**2)
            uv=local[:,:2]*(radius/np.maximum(scale,1.e-10))[:,None]
        else:
            x,y=(local[:,:2]/np.where(good,z,1)[:,None]).T
            r=x*x+y*y
            k1,k2,a,b,k3=self.coeff
            zoom=1+r*(k1+r*(k2+r*k3))
            # A low-order radial calibration can fold back at angles far beyond
            # the actual sensor. Use only the branch continuous from the axis.
            gradient=2*(k1+2*k2*r+3*k3*r*r)
            xx=zoom+gradient*x*x+2*a*y+6*b*x
            yy=zoom+gradient*y*y+6*a*y+2*b*x
            cross=gradient*x*y+2*a*x+2*b*y
            good&=(xx>0)&(xx*yy>cross*cross)&(zoom>0)
            uv=np.column_stack((zoom*x+2*a*x*y+b*(r+2*x*x),zoom*y+2*b*x*y+a*(r+2*y*y)))
        pixels=uv*self.scale+self.principal
        pixels[~good]=np.nan
        return pixels

    def rays(self,pixels):
        # After inversion, require angular validity and a round trip in the original image.
        out=np.full((len(pixels),3),np.nan)
        keep=np.flatnonzero(np.isfinite(pixels).all(axis=1))
        if not len(keep):
            return out
        xy=np.asarray(pixels[keep],np.float64)
        if self.fish:
            plane=(xy-self.principal)/self.scale
            radius=np.linalg.norm(plane,axis=1)
            theta=radius/self.linear
            for _ in range(6):
                theta-=(self.linear*theta+self.cubic*theta**3-radius)/(self.linear+3*self.cubic*theta**2)
            factor=np.sin(theta)/np.maximum(1.e-10,radius)
            rays=np.column_stack((plane*factor[:,None],np.cos(theta)))
            rays[(theta<0)|(theta>self.limit)]=np.nan
        else:
            plane=cv.undistortPointsIter(xy.reshape((-1,1,2)),self.K,self.coeff,None,None,
                       (cv.TERM_CRITERIA_COUNT|cv.TERM_CRITERIA_EPS,60,1.e-10)).reshape((-1,2))
            rays=np.column_stack((plane,np.ones(len(plane))))
        world=rays@self.rotation
        world/=np.linalg.norm(world,axis=1)[:,None]
        residual=np.linalg.norm(self.project(self.origin+world)-xy,axis=1)
        ok=residual<=.05
        out[keep[ok]]=world[ok]
        return out

    def check(self,world):
        refs=fixed_data(CAL/f"Cam{self.id}_court_points.mat")["Court_ref"]
        assert not any(len(v)for v in refs[len(world):])
        obs=np.array([v if len(v) else [np.nan]*2 for v in refs[:len(world)]])
        known=np.isfinite(obs).all(axis=1)
        x=obs[known]
        y=world[known]
        assert np.all(y[:,2]==0)
        error=np.linalg.norm(self.project(y)-x,axis=1)
        ray=self.rays(x)
        assert np.isfinite(ray).all() and np.all(ray[:,2]<0)
        target=self.origin-ray*(self.origin[2]/ray[:,2])[:,None]
        distance=np.linalg.norm(target-y,axis=1)
        assert np.max(error)<12 and np.median(error)<4
        return dict(camera=self.id,fish=self.fish,n=len(x),median=float(np.median(error)),peak=float(np.max(error)),
                    floor=float(np.median(distance)),maxFloor=float(np.max(distance)))


def feasible(points):
    return ((points>=(-5,-5,-.5))&(points<=(33,20,10))).all(axis=-1)


def inner(a,b):
    return np.einsum("ij,ij->i",a,b)


def pair_points(o,p,a,b):
    """Midpoint of closest approach for well-separated, forward-facing rays."""
    dot=inner(a,b)
    active=np.abs(dot)<=math.cos(math.radians(MIN_ANGLE))
    den=np.where(active,1-dot*dot,1.)
    delta=p-o
    u=a@delta
    v=b@delta
    m=(u-dot*v)/den
    n=(u*dot-v)/den
    mid=.5*(o+m[:,None]*a+p+n[:,None]*b)
    use=active&(m>0)&(n>0)&feasible(mid)
    return np.flatnonzero(use),mid[use]


def refit(origins,directions,support):
    # Orthogonal distance from x to the ray is ||(I-dd') (x-o)||.
    assert len(support)==len(directions)
    assert (support.sum(axis=1)>=2).all()
    unit=np.where(support[:,:,None],directions,0.)
    normal=support[:,:,None,None]*np.eye(3)-unit[:,:,:,None]*unit[:,:,None,:]
    right=np.einsum("nkij,kj->ni",normal,origins)
    return np.linalg.solve(normal.sum(axis=1),right[...,None])[...,0]


class CalibratedArray:
    def __init__(self):
        self.cameras=[Camera(i) for i in CAMERAS]
        self.origins=np.stack([c.origin for c in self.cameras])

    def landmarks(self):
        values=fixed_data(CAL/"ref_court.mat")
        points=values["ref"]
        assert len(points)==values["Number_court_points"]==74
        world=np.array([[q[0],q[1],q[2] if len(q)>2 else 0]for q in points])*WORLD
        assert np.allclose(world.max(axis=0),(27.97,14.989,0))
        results=[c.check(world) for c in self.cameras]
        assert sum(r["n"] for r in results)==154
        return results

    def residual(self,points,observed):
        pixels=np.stack([cam.project(points) for cam in self.cameras],axis=1)
        return np.linalg.norm(pixels-observed,axis=-1)

    def reconstruct(self,observed):
        assert observed.shape[1:]==(len(CAMERAS),2)
        rays=np.stack([cam.rays(observed[:,i])for i,cam in enumerate(self.cameras)],axis=1)
        count=len(observed)
        visible=np.isfinite(rays).all(axis=2)
        positions=np.full((count,3),np.nan)
        backing=np.zeros((count,len(CAMERAS)),bool)
        quality=np.full(count,np.inf)
        strength=np.zeros(count,int)
        for a,b in combinations(range(len(CAMERAS)),2):
            idx,mid=pair_points(self.origins[a],self.origins[b],rays[:,a],rays[:,b])
            if not len(idx):
                continue
            delta=self.residual(mid,observed[idx])
            mask=(delta<=MAX_PIXEL)&visible[idx]
            both=mask[:,a]&mask[:,b]
            if not np.any(both):
                continue
            idx=idx[both];mask=mask[both]
            fits=refit(self.origins,rays[idx],mask)
            errors=self.residual(fits,observed[idx])
            support=mask.sum(axis=1)
            valid=feasible(fits)&np.all(~mask|(errors<=MAX_PIXEL),axis=1)
            err=(np.where(mask,errors,0.)**2).sum(axis=1)/support
            take=valid&((support>strength[idx])|((support==strength[idx])&(err<quality[idx]-1.e-9)))
            keep=idx[take]
            strength[keep]=support[take]
            quality[keep]=err[take]
            positions[keep]=fits[take]
            backing[keep]=mask[take]
        assert np.array_equal(np.isfinite(positions[:,0]),strength>0)
        assert np.array_equal(backing.sum(axis=1),strength)
        return dict(xyz=positions,mask=backing,support=strength,reproject=np.sqrt(quality),
                    rays=visible.sum(axis=1),count=np.isfinite(observed).all(axis=2).sum(axis=1))

