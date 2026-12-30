"""Camera-local ball candidates made from current and previous decoded images only."""
from __future__ import annotations
from functools import lru_cache

import cv2 as cv
import numpy as np

from aerial_peaks import DRONE, reduce_pixels
from aerial_sensor import TYPES, setup

K = 180
ANGLES = np.arange(12)*np.pi/6


@lru_cache(maxsize=2)
def region(camera,h,w):
    if camera == DRONE:
        cols = np.arange(w)*2
        return np.broadcast_to((cols>240)&(cols<3660),(h,w))
    if camera != "wide_view":
        raise ValueError("camera")
    # Expand the pitch into the air above its far edge. This is a fixed coarse region.
    y,x = np.mgrid[:h,:w]
    valid_y = y*2 >= 94
    mapped = np.stack((x*2,np.maximum(y*2,501)),axis=2)
    project = setup(TYPES[camera])[0]
    p = project(mapped)
    return valid_y & (p[...,0]>=-16) & (p[...,0]<=121)


def planes(img):
    small = reduce_pixels(img)
    value = cv.cvtColor(small,cv.COLOR_BGR2GRAY)
    return small, value


def spots(camera,gray,before):
    h,w = gray.shape
    kernel = (7,7) if camera == DRONE else (5,5)
    sigma = 1.25 if camera == DRONE else .83
    center = cv.GaussianBlur(gray,kernel,sigma).astype(np.float32)
    high = center-cv.blur(gray,(17,17))
    high += center*.08
    if camera != DRONE:
        broad = cv.GaussianBlur(gray,(15,15),2.8).astype(np.float32)
        high = np.maximum(high,broad-cv.blur(gray,(33,33))+broad*.08)
    active = region(camera,h,w)
    stencil = np.ones((7,7),np.uint8)
    keep = (high>=cv.dilate(high,stencil)) & active & (high>=20)
    y,x = np.nonzero(keep)
    offsets = .46*diameter(camera,2*y)
    xx = np.clip(np.rint(x[:,None]+offsets[:,None]*np.cos(ANGLES)).astype(int),0,w-1)
    yy = np.clip(np.rint(y[:,None]+offsets[:,None]*np.sin(ANGLES)).astype(int),0,h-1)
    strength = high[y,x]+.8*(center[y,x]-np.sort(center[yy,xx],axis=1)[:,-2])
    common = np.argsort(-strength,kind="stable")[:K]
    fixed = y[common]*w+x[common]
    changes = center-cv.GaussianBlur(before,kernel,sigma)
    keep = (changes>=cv.dilate(changes,stencil)) & active & (changes>=6) & (high>=9)
    y,x = np.nonzero(keep)
    motion_score = changes[y,x]+.085*high[y,x]
    dynamic = np.argsort(-motion_score,kind="stable")[:K]
    moving = y[dynamic]*w+x[dynamic]
    indices = np.concatenate((fixed,moving[~np.isin(moving,fixed)]))
    coords = np.column_stack((indices%w*2+.5,indices//w*2+.5))
    return coords,len(fixed)


def diameter(camera,y):
    return np.full(len(y),11.) if camera==DRONE else np.clip(.055*(y-420),6.,32.)



def patches(plane,x,y):
    if x.ndim!=2 or y.shape!=x.shape:
        raise ValueError("invalid samples")
    return cv.remap(plane,x.astype(np.float32),y.astype(np.float32),cv.INTER_LINEAR,
                    borderMode=cv.BORDER_REPLICATE)


def describe(camera,prev,pic):
    colors,gray=planes(pic)
    old=planes(prev)[1]
    xy,k=spots(camera,gray,old)
    if not len(xy):
        raise ValueError("no candidates")
    size=diameter(camera,xy[:,1])[:,None]*.5
    u,v=np.meshgrid(np.linspace(-1.25,1.25,9),np.linspace(-1.25,1.25,9))
    x0,y0=(xy.T[:,:,None]-.5)*.5
    x,y=x0+size*u.ravel(),y0+size*v.ravel()
    brightness=patches(gray,x,y)
    blue,green,red=cv.split(patches(colors,x,y))
    static=[brightness,cv.subtract(green,blue),cv.subtract(green,red)]
    context=[]
    for a in (0.3,0.5,.75,1.2,1.8):
        z=patches(gray,x0+size*a*np.cos(ANGLES),y0+size*a*np.sin(ANGLES))
        context.append(np.sort(z,axis=1)[:,[0,2,6,9,11]])
    foreground=cv.absdiff(brightness,patches(old,x,y))
    trail=patches(cv.absdiff(old,gray),x0+3*size*u.ravel(),y0+3*size*v.ravel())
    return xy,k,np.hstack([*static,*context]),np.hstack([foreground,trail])


STATIC=268
MOTION=162

