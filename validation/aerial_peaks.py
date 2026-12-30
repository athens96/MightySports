"""Fixed-camera player proposals for a within-match diagnostic on original pixels."""
from __future__ import annotations
from functools import lru_cache
import cv2 as cv
import numpy as np

from aerial_sensor import setup,TYPES

DRONE="top_view"
MAXIMUM=150


@lru_cache(maxsize=2)
def court(camera,h,w):
    """Static pitch region from published camera calibration, without player or ball data."""
    r=setup(TYPES[camera])[0]
    # Project a sparse grid, avoiding any extrapolated coordinate singularities.
    yy,xx=np.mgrid[:h,:w]
    pixels=np.stack((xx,yy),axis=-1).astype(np.float32)*2+.5
    pos=r(pixels)
    return np.ascontiguousarray((pos[:,:,0]>=-1.4)&(pos[:,:,0]<=106.4)&(pos[:,:,1]>=-1.4)&(pos[:,:,1]<=69.4))


def size_at(camera,y):
    if camera==DRONE:
        h=np.full(len(y),39.)
        return h.copy(),h
    h=np.clip(.25*(y-390),20,132)
    return h*.55,h


def reduce_pixels(pic):
    return cv.resize(pic,(pic.shape[1]//2,pic.shape[0]//2),interpolation=cv.INTER_AREA)


def centers(camera,small):
    h,w=small.shape[:2]
    local=cv.blur(small,(35,35))
    strength=cv.absdiff(small,local).max(axis=2)
    # Texture and shirt contrast provide common seeds for the static and temporal tests.
    response=cv.GaussianBlur(strength.astype(np.float32),(0,0),3.6 if camera==DRONE else 3.)
    location=2*(np.arange(h)+.5)
    _,estimate=size_at(camera,location)
    bottom=np.arange(h)+(0 if camera==DRONE else estimate/4)
    n=np.clip(np.rint(bottom),0,h-1).astype(int)
    active=court(camera,h,w)[n]
    keep=(response>=cv.dilate(response,np.ones((13,13),np.uint8)))&active&(response>=5)
    y,x=np.nonzero(keep)
    selection=np.argsort(-response[y,x],kind="stable")[:MAXIMUM]
    x,y=x[selection]*2+.5,y[selection]*2+.5
    ew,eh=size_at(camera,y)
    boxes=np.column_stack((x-ew/2,y-eh/2,ew,eh))
    return boxes[(boxes[:,:2]>=0).all(1)&((boxes[:,:2]+boxes[:,2:])<=[w*2,h*2]).all(1)]


def tile_coords(w,h):
    return np.meshgrid(np.linspace(-.83,.83,w,dtype=np.float32),np.linspace(-.80,.80,h,dtype=np.float32))


def patches(boxes,field,ny=9,nx=7):
    gx,gy=tile_coords(nx,ny)
    a=boxes[:,None,None].astype(np.float32)
    x=(a[:,:,:,0]-.5+(.5+gx)*a[:,:,:,2])/2
    y=(a[:,:,:,1]-.5+(.5+gy)*a[:,:,:,3])/2
    return cv.remap(field,x.reshape(-1,nx),y.reshape(-1,nx),cv.INTER_LINEAR,
                    borderMode=cv.BORDER_REPLICATE).reshape(len(boxes),ny*nx,-1)


def descriptors(camera,before,now):
    a,b=reduce_pixels(before),reduce_pixels(now)
    seeds=centers(camera,b)
    if len(seeds)==0:
        raise ValueError("no proposals")
    # Use the same locations for the static and temporal classifiers.
    low=cv.GaussianBlur(b,(5,5),1.3)
    gray=cv.cvtColor(low,cv.COLOR_BGR2GRAY)
    residual=cv.absdiff(b,cv.blur(b,(21,21))).max(axis=2)
    normalized=cv.absdiff(gray,cv.blur(gray,(19,19)))
    edge=cv.cvtColor(b,cv.COLOR_BGR2GRAY)
    delta=cv.absdiff(low,cv.GaussianBlur(a,(5,5),1.3)).max(axis=2)
    raw=patches(seeds,low).astype(np.float32)
    blue,green,red=raw.transpose(2,0,1)
    value=(blue+green*2+red)*.25
    light=value-np.mean(value,axis=1,keepdims=True)
    planes=cv.merge([cv.blur(residual,(3,3)),normalized,cv.blur(cv.convertScaleAbs(cv.Laplacian(edge,cv.CV_16S)),(3,3))])
    extra=patches(seeds,planes).astype(np.float32).transpose(2,0,1)
    features=np.hstack([blue-green,red-green,light,*extra])
    motion=patches(seeds,cv.merge([delta,cv.blur(delta,(9,9))])).reshape(len(seeds),-1)
    return seeds,features.astype(np.float32),motion.astype(np.float32)

