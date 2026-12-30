# Scenes on a regulation field seen by a made-up camera. The bodies are real
# poses from the allowed clips; where they stand comes from the field alone.
import math,numpy as np,random
def norm(p):
    x,y,w,h=p[:4];J=p[5:].reshape(17,3).copy();s=J[:,2]>0
    J[:,0]=np.where(s,(J[:,0]-x-w/2)/h,0);J[:,1]=np.where(s,(J[:,1]-y)/h,0);return w/h,J
class Bodies:
    def __init__(s,data):
        s.k={r:[] for r in('p','b','c','o','far')}
        for c,e,P,l in data:
            if not len(P):continue
            roles={v:'pbc'[i] for i,v in enumerate(l) if v not in(None,-1)}
            for i,p in enumerate(P):
                if p[3]<45 or p[1]+p[3]>531 or p[0]<4 or p[0]+p[2]>956:continue
                if i in roles:s.k[roles[i]].append(norm(p))
                elif l[0] is not None:s.k['far' if p[3]<80 else 'o'].append(norm(p))
        assert all(len(s.k[r])>50 for r in 'pbco'),{r:len(v) for r,v in s.k.items()}
        if len(s.k['far'])<50:s.k['far']=s.k['o']
SW=[0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15]
def scene(B,rng):
    u=rng.uniform
    small=rng.random()<.3 # little league: 14 m to the mound
    M=u(13.6,14.4) if small else u(17,18.6);k=.72 if small else 1;tall=u(.78,1) if small else 1
    side=rng.choice([-1,1]);W=[]
    kind='b' if rng.random()<.86 else rng.choice(['side','noP','field'])
    add=lambda r,x,y,z,h:W.append((r,x,y,z,h*tall))
    if kind!='noP' and kind!='field':add('p',u(-.6,.6),M-u(0,1.6),.25,u(1.45,1.9))
    if kind!='field':
        add('b',side*u(.75,1.35),u(-.6,.7),0,u(1.55,1.85))
        if rng.random()<.96:add('c',u(-.45,.45),-u(1,2.1),0,u(.85,1.25))
        if rng.random()<.92:add('o',u(-.6,.6),-u(2,3.2),0,u(1.25,1.7))
    for x,y,q in[(u(-9,9),u(M+3,40*k),.5),(u(8,15)*k,u(33,44)*k,.6),(-u(8,15)*k,u(33,44)*k,.6),(u(17,23)*k,u(17,26)*k,.6),(-u(17,23)*k,u(17,26)*k,.6),(u(13,19)*k,u(18,21)*k,.35),(-u(13,19)*k,u(18,21)*k,.3),(u(-5,5),u(33,39)*k,.35),(u(8,14),-u(4,10),.3),(-u(8,14),-u(4,10),.3),(u(20,24)*k,u(12,20)*k,.4),(-u(20,24)*k,u(12,20)*k,.4)]:
        if rng.random()<q:add('o',x,y,0,u(1.35,1.88))
    low=rng.random()<.65;level=low and rng.random()<.65
    # People behind the backstop: seated in a stand, or standing at a fence.
    for _ in range(rng.choice([0,0,3,6,10,18])):
        d=u(6,28);add('far',u(-16,16),-d,max(0,(d-7)*u(.05,.5)),u(.9,1.75)/tall)
    if rng.random()<(.7 if low else .2):
        d=u(4,14)
        for _ in range(rng.choice([2,4,6,9])):add(rng.choice(['o','o','far','c']),u(-13,13),-d-u(0,2),u(0,.5),u(1,1.8)/tall)
    slope=rng.gauss(0,.009) # no field is quite level
    W=[(r,x,y,z+slope*y,h) for r,x,y,z,h in W]
    # Behind the mound: from field level at second base up to the centre field stand.
    D=u(M+8,110 if level else 65) if low else u(60,135);H=(u(.6,2.2) if level else u(1.5,5)) if low else u(3,24)
    az=math.radians(rng.gauss(0,9) if kind!='side' else rng.choice([-1,1])*u(50,115));az=az if kind=='side' else max(-.42,min(.42,az))
    cx,cy=D*math.sin(az),D*math.cos(az)
    aim=(u(-1.5,1.5),u(-1,3)) if kind!='field' else (u(-20,20),u(15,45))
    fx,fy=aim[0]-cx,aim[1]-cy;L=math.hypot(fx,fy);fx/=L;fy/=L;rx,ry=-fy,fx
    if rng.random()<.5:rx,ry=rx,ry
    size=math.exp(u(math.log(85),math.log(245)));f=size/1.75*L;x0=480+u(-150,150);y0=u(270,440) # feet of the plate
    H+=slope*cy;hz=y0-f*H/L;out=[]
    for r,x,y,z,h in W:
        dx,dy=x-cx,y-cy;Z=dx*fx+dy*fy
        if Z<4:continue
        X=dx*rx+dy*ry;s=f/Z;ft=hz+s*(H-z);ph=s*h;px=x0+s*X
        if ph<16:continue
        a,J=B.k[r][rng.randrange(len(B.k[r]))];J=J.copy()
        if rng.random()<.5:J[:,0]*=-1;J=J[SW]
        J[:,0]=np.where(J[:,2]>0,J[:,0]*ph+px,0);J[:,1]=np.where(J[:,2]>0,J[:,1]*ph+ft-ph,0)
        l,t,rr,b=px-a*ph/2,ft-ph,px+a*ph/2,ft
        L2,T,R,Bm=max(0,l),max(0,t),min(960,rr),min(540,b)
        if R-L2<.4*(rr-l) or Bm-T<.4*ph:continue
        bad=(J[:,0]<0)|(J[:,0]>960)|(J[:,1]<0)|(J[:,1]>540);J[bad,2]*=.1
        out.append((Z,r,[L2,T,R-L2,Bm-T,0,*J.reshape(-1)]))
    out.sort(key=lambda v:v[0]);keep=[]
    for Z,r,p in out: # someone hidden behind a nearer body is not detected
        c=0
        for _,_,q in keep:
            c=max(c,max(0,min(p[0]+p[2],q[0]+q[2])-max(p[0],q[0]))*max(0,min(p[1]+p[3],q[1]+q[3])-max(p[1],q[1]))/(p[2]*p[3]))
        if c<u(.55,.95):keep.append((Z,r,p))
    if not keep:return scene(B,rng)
    rng.shuffle(keep);P=np.array([p for *_,p in keep],float);at={r:i for i,(_,r,_) in enumerate(keep) if r in 'pbc'}
    none=kind!='b' or 'p' not in at or 'b' not in at
    if none and kind=='b' and rng.random()<.85:return scene(B,rng)
    lab=[None]*3 if none else [at['p'],at['b'],at.get('c')]
    P[:,:2]+=np.random.randn(len(P),2)*2;P[:,2:4]*=np.exp(np.random.randn(len(P),2)*.03);P[:,7::3]*=(np.random.rand(len(P),17)>.05)
    return P,lab
