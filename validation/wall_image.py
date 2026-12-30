"""Geometric cues only. This module takes a single application observation, never an annotation."""
from __future__ import annotations

from dataclasses import dataclass
import numpy as np

from common import HERE
from football.pitch import field_xy
from camera_inventory import require

VARIANTS=("screen","pitch")
SHOTS=("wall","corner","direct")
WIDTH,HEIGHT=960.,540.
MAX_ACTORS=30
GROUP_LIMIT=8
WHITE=1000.


def normalize(frame,scale=1.,transform=None):
    """Bring film and photos to the same pixels. Optional matrix is already in 960x540 space."""
    require(scale in (.75,1.),"known screen resolution")
    people=[]
    b=frame["b"]
    remap=frame["state"]=="play"and transform is not None
    for person in frame["p"]:
        x,y,u,v=[float(t*scale)for t in person[3:7]]
        ground=field_xy(transform,[(x+u)/2,v])if remap else person[7:]
        people.append([*person[:3],x,y,u,v,*ground])
    ball=[]
    if b:
        x,y=b[0]*scale,b[1]*scale
        q=field_xy(transform,[x,y])if remap and b[3]!="air"else b[4:]
        ball=[x,y,*b[2:4],*q]
    return dict(t=0.,scene=1,state=frame["state"],p=people,b=ball,map=bool(remap or frame["map"]),
         owner=frame["owner"])


@dataclass
class Cast:
    rect:np.ndarray
    feet:np.ndarray
    width:np.ndarray
    height:np.ndarray
    sides:np.ndarray
    ground:np.ndarray
    visible:np.ndarray
    any_ball:bool
    pixel:np.ndarray
    ball_on:bool
    ball:np.ndarray
    pair:np.ndarray
    physical:np.ndarray
    same:np.ndarray
    n:int


def cast(frame):
    players=[p for p in frame["p"]if p[2]=="player"][:MAX_ACTORS]
    n=len(players)
    r=np.asarray([p[3:7]for p in players],float).reshape(n,4)
    w,h=r[:,2]-r[:,0],r[:,3]-r[:,1]
    require(np.all(w>0)and np.all(h>0),"positive player size")
    feet=np.column_stack([(r[:,0]+r[:,2])*.5,r[:,3]])
    side=np.asarray([{"H":1,"A":-1,"?":0}[p[1]]for p in players],int)
    same=side[:,None]*side[None,:]
    pitch=np.asarray([p[7:]if len(p)==9 else [0.,0.]for p in players],float).reshape(n,2)
    available=np.asarray([len(p)==9 for p in players],bool)
    ball=frame["b"]
    b=np.asarray(ball[:2]or [0.,0.],float)
    plane=len(ball)==6 and ball[3]!="air"
    q=np.asarray(ball[4:]if plane else [0.,0.],float)
    diff=feet[:,None]-feet
    pair=np.linalg.norm(diff,axis=2)/np.sqrt(h[:,None]*h[None,:])
    physical=np.linalg.norm(pitch[:,None]-pitch,axis=2)
    physical[~(available[:,None]&available[None,:])]=WHITE
    return Cast(r,feet,w,h,side,pitch,available,bool(ball),b,plane,q,pair,physical,same,n)


def first(a,n,blank=WHITE):
    return sorted(a)[:n]+[blank]*max(0,n-len(a))


def four(q):
    if not len(q):return [0.]*4
    return [q.min(),q.max(),q.mean(),q.std()]


def floor(v,width):
    return np.minimum(v,width-v)


def band(v,limits):
    return [int(np.sum(v<=n))for n in limits]


def same_side(a):
    return sorted((int((a==1).sum()),int((a==-1).sum())))+[int((a==0).sum())]


def overview(a,frame,pitch):
    edge=floor(a.feet[:,0],WIDTH)
    near=np.linalg.norm(a.feet-a.pixel,axis=1)/a.height if a.any_ball else np.full(a.n,WHITE)
    u=np.triu_indices(a.n,1)
    couple=a.pair[u]
    friends=couple[a.same[u]==1]
    steps=(.4,.6,1.,1.5)
    v=[int(frame["state"]=="play"),a.n,sum(p[2]=="keeper"for p in frame["p"]),
        sum(p[2]=="ref"for p in frame["p"]),*same_side(a.sides),*four(a.height),*four(a.width/a.height),
        *four(edge),*four(a.feet[:,0]),*four(a.feet[:,1]),*band(edge,(100,200)),
        *band(couple,steps),*band(friends,steps),*first(couple,4),*first(friends,4),
        a.any_ball,a.pixel[0],a.pixel[1],floor(a.pixel[0],WIDTH),floor(a.pixel[1],HEIGHT),
        frame["b"][2]if a.any_ball else 0.,*first(near,5),*band(near,(.5,1.,2.,4.,8.))]
    if pitch:
        g=a.ground[a.visible]
        x,y=floor(g[:,0],105.),floor(g[:,1],68.)
        bx,by=floor(a.ball[0],105.),floor(a.ball[1],68.)
        bd=np.linalg.norm(g-a.ball,axis=1)if a.ball_on else np.full(len(g),WHITE)
        xg=np.hypot(x,34.-y)
        xc=np.hypot(x,y)
        dp=a.physical[u]
        v.extend([frame["map"],len(g),*four(x),*four(y),*band(x,(6.,11.,16.5,23.)),
          *first(xg,4),*first(xc,4),*band(xc,(3.,6.,12.)),*band(xg,(7.,12.,17.,23.)),
          *first(dp,4),*band(dp,(.75,1.,1.5,2.5)),*band(dp[a.same[u]==1],(.75,1.,1.5,2.5)),
          a.ball_on,bx,by,np.hypot(bx,by),np.hypot(bx,34.-by),*first(bd,5),*band(bd,(1.,3.5,8.,12.))])
    return np.asarray(v,dtype="f4")


def proposals(a,pitch):
    """Short, deterministic prefixes of each anchor's nearest-neighbour list."""
    pool={}
    for j in range(a.n):pool[(j,)]=None
    for metric,radius in ([(a.pair,1.75),(a.physical,4.5)]if pitch else [(a.pair,1.75)]):
        for row,indices in enumerate(np.argsort(metric,axis=1,kind="stable")):
            for buddies in (False,True):
                chunk=[row]
                for k in indices.tolist():
                    if metric[row,k]>radius:break
                    if row==k or buddies and a.same[row,k]!=1:continue
                    chunk.append(k)
                    pool[tuple(sorted(chunk))]=None
                    if len(chunk)>=GROUP_LIMIT:break
    return list(pool)


def extremes(values,mask):
    # One value per player. Return finite placeholders only when there is no value.
    low=np.min(np.where(mask,values,np.inf),axis=1,initial=np.inf)
    high=np.max(np.where(mask,values,-np.inf),axis=1,initial=-np.inf)
    n=mask.sum(axis=1)
    mid=np.sum(np.where(mask,values,0.),axis=1)/np.maximum(1,n)
    return np.where(n,low,0.),np.where(n,high,0.),mid


def nearest_outside(distance,m):
    # Distance to the first nonmember from any selected member.
    best=np.full(len(m),WHITE)
    for i in range(len(distance)):
        rows=np.flatnonzero(m[:,i])
        if not len(rows):continue
        gap=np.where(m[rows],WHITE,distance[i])
        best[rows]=np.minimum(best[rows],gap.min(axis=1,initial=WHITE))
    return best


def group_features(a,groups,context,pitch):
    n=len(groups)
    m=np.zeros((n,a.n),bool)
    for j,members in enumerate(groups):m[j,list(members)]=True
    count=m.sum(axis=1)
    one=lambda z:np.full(n,z,float)
    plus,minus=m@(a.sides==1).astype(int),m@(a.sides==-1).astype(int)
    # Candidate boxes enclose the complete visible person boxes.
    left,_,_=extremes(a.rect[:,0],m)
    top,_,_=extremes(a.rect[:,1],m)
    _,right,_=extremes(a.rect[:,2],m)
    _,bottom,_=extremes(a.rect[:,3],m)
    rect=np.column_stack([left,top,right,bottom])
    mw,mh=right-left,bottom-top
    x0,x1,cx=extremes(a.feet[:,0],m)
    y0,y1,cy=extremes(a.feet[:,1],m)
    lo,hi,h=extremes(a.height,m)
    raw_area=m@(a.width*a.height)
    small=np.maximum(count,1)
    nearpix=np.linalg.norm(a.feet-a.pixel,axis=1)/a.height if a.any_ball else np.full(a.n,WHITE)
    low,_,_=extremes(nearpix,m)
    next_member=nearest_outside(a.pair,m)
    horizontal=(a.pixel[0]-cx)/h
    vertical=(a.pixel[1]-cy)/h
    out=[count,np.minimum(plus,minus),np.maximum(plus,minus),count-plus-minus,np.maximum(plus,minus)/small,
         mw,mh,mw/mh,cx,cy,floor(cx,WIDTH),lo,hi,h,lo/hi,raw_area/(mw*mh),
         (x1-x0)/h,(y1-y0)/h,(x1-x0)/(h*small),mw/(h*small),next_member,
         m@(a.width/a.height)/small,low,np.abs(horizontal),vertical,np.hypot(horizontal,vertical)]
    if pitch:
        valid=m&a.visible[None]
        dx,ux,gx=extremes(a.ground[:,0],valid)
        dy,uy,gy=extremes(a.ground[:,1],valid)
        depth=floor(gx,105.)
        goal=np.hypot(depth,34.-gy)
        # Along/cross assume the nearer goal. No attack label or inferred result is used.
        ball_goal=np.array([0. if a.ball[0]<52.5 else 105.,34.])-a.ball
        length=np.linalg.norm(ball_goal)
        offset=np.column_stack([gx,gy])-a.ball
        line=offset@(ball_goal/max(length,1.e-6))
        cross=np.abs(offset@np.array([ball_goal[1],-ball_goal[0]])/max(length,1.e-6))
        d=np.linalg.norm(a.ground-a.ball,axis=1)
        low,high,_=extremes(d,valid)
        outside=nearest_outside(a.physical,valid)
        out.extend([valid.sum(axis=1),ux-dx,uy-dy,np.hypot(ux-dx,uy-dy),depth,floor(gy,68.),goal,
            outside,one(length),line,cross,low,high,np.abs(line-9.15),np.abs(length-line),np.linalg.norm(offset,axis=1)])
    matrix=np.column_stack([*out,np.broadcast_to(context,(n,len(context)))]).astype("f4")
    require(np.all(count>=1)and np.all(count<=GROUP_LIMIT)and np.isfinite(matrix).all(),"finite wall features")
    return rect,matrix


def features(frame,variant,with_groups=True):
    require(variant in VARIANTS,"wall input")
    a=cast(frame)
    pitch=variant=="pitch"
    z=overview(a,frame,pitch)
    require(np.isfinite(z).all(),"frame features")
    if not with_groups:return z
    groups=proposals(a,pitch)
    rect,x=group_features(a,groups,z,pitch)
    return z,rect,x


def empty():
    return dict(t=0.,scene=1,state="off",p=[],b=[],map=False,owner=None)

