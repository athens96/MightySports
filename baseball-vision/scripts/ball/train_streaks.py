import sys;sys.path.insert(0,'/tmp/proto/ball')
import numpy as np,cv2,torch,random,time,math
from torch.utils.data import Dataset,DataLoader
from net import Net
D='/tmp/proto/ball/';C=256
def draw(im,x,y,vx,vy,r,shutter,col,alpha,op=1):
    # antialiased motion-blurred disc
    n=max(1,int(math.hypot(vx,vy)*shutter));h,w=im.shape[:2]
    x0,x1=int(x-abs(vx)*shutter/2-r-3),int(x+abs(vx)*shutter/2+r+4);y0,y1=int(y-abs(vy)*shutter/2-r-3),int(y+abs(vy)*shutter/2+r+4)
    x0,y0,x1,y1=max(0,x0),max(0,y0),min(w,x1),min(h,y1)
    if x1<=x0 or y1<=y0:return
    gx,gy=np.meshgrid(np.arange(x0,x1),np.arange(y0,y1));m=np.zeros(gx.shape,np.float32)
    for k in range(n):
        s=((k+.5)/n-.5)*shutter;d=np.hypot(gx-x-vx*s,gy-y-vy*s);m+=np.clip(r-d+.5,0,1)
    m=(np.minimum(1,m) if n==1 else np.minimum(1,m/max(1,min(n,2*r))*op))*alpha
    shade=np.clip(1-.28*(gy-y)/max(r,1),.55,1.1)[...,None]
    im[y0:y1,x0:x1]=np.clip(im[y0:y1,x0:x1]*(1-m[...,None])+np.array(col)*shade*m[...,None],0,255)
class S(Dataset):
    def __init__(s): s.X=None;s.Y=np.load(D+'y.npy')
    def __len__(s): return len(s.Y)
    def __getitem__(s,i):
        cv2.setNumThreads(0)
        if s.X is None: s.X=np.load(D+'x.npy',mmap_mode='r')
        R=random.Random();X=np.array(s.X[i]);x,y=s.Y[i];pos=x>=0;W=X.shape[2]
        k=math.exp(R.uniform(math.log(.62),math.log(1.7)));out=int(math.ceil(C/k));out=min(out,W);k=C/out
        lo=lambda v:(max(0,int(v)-out+14),min(W-out,int(v)-14))
        if pos:
            a,b=lo(x),lo(y);cx=R.randint(min(a),max(a)) if a[0]<=a[1] else a[1];cy=R.randint(*sorted(b));cx=min(max(cx,0),W-out);cy=min(max(cy,0),W-out)
        else: cx,cy=R.randint(0,W-out),R.randint(0,W-out)
        pan=(R.uniform(-22,22),R.uniform(-7,7)) if R.random()<.35 else (0,0)
        F=[]
        for t in range(3):
            M=np.float32([[k,0,-cx*k+(t-1)*pan[0]],[0,k,-cy*k+(t-1)*pan[1]]])
            F.append(cv2.warpAffine(np.ascontiguousarray(X[t]),M,(C,C),flags=cv2.INTER_LINEAR if k>1 else cv2.INTER_AREA,borderMode=cv2.BORDER_REFLECT))
        pts=[((x+.5-cx)*k-.5,(y+.5-cy)*k-.5)] if pos else []
        if (not pos and R.random()<.75) or (pos and R.random()<.2):
            fast=R.random()<.45;v=R.uniform(35,95) if fast else R.uniform(1.5,46)*R.random()**.5;th=R.uniform(0,2*math.pi) if R.random()<.5 else R.choice([0,math.pi])+R.gauss(0,.35);vx,vy=v*math.cos(th),v*math.sin(th)
            r=R.uniform(2.2,8) if fast else R.uniform(1.6,5.5)+(R.uniform(0,4) if R.random()<.2 else 0);px,py=R.uniform(6,C-6),R.uniform(6,C-6);g=R.uniform(165,255);col=(g*R.uniform(.82,1),g*R.uniform(.92,1),g)
            sh=R.uniform(.15,.75);op=R.uniform(.5,1.15);al=R.uniform(.7,1)
            for t in range(3): f=F[t].astype(np.float32);draw(f,px+(t-1)*vx,py+(t-1)*vy,vx,vy,r,sh,col,al,op);F[t]=f.astype(np.uint8)
            pts.append((px,py))
        if R.random()<.35: # static bright marks must not fire
            for _ in range(R.randint(1,4)):
                q=(R.uniform(0,C),R.uniform(0,C));r=R.uniform(1.5,5)
                for t in range(3): f=F[t].astype(np.float32);draw(f,q[0]+(t-1)*pan[0],q[1]+(t-1)*pan[1],0,0,r,.1,(235,238,240),.95);F[t]=f.astype(np.uint8)
            pts=[p for p in pts]
        a=np.concatenate(F,2).astype(np.float32)
        if R.random()<.8:
            a=(a/255)**math.exp(R.gauss(0,.22));a=a*np.tile([R.uniform(.82,1.18) for _ in range(3)],3)*R.uniform(.75,1.2);a=np.clip(a,0,1)*255
        if R.random()<.3: a=cv2.GaussianBlur(a[...,:],(0,0),R.uniform(.4,1.1)) if a.shape[2]<=4 else np.concatenate([cv2.GaussianBlur(a[...,j:j+3],(0,0),sg) for sg in[R.uniform(.4,1.1)] for j in(0,3,6)],2)
        if R.random()<.4:
            q=R.randint(35,85);a=np.concatenate([cv2.imdecode(cv2.imencode('.jpg',np.clip(a[...,j:j+3],0,255).astype(np.uint8),[1,q])[1],1) for j in(0,3,6)],2).astype(np.float32)
        a+=np.random.normal(0,R.uniform(0,4),a.shape)
        if R.random()<.5: a=a[:,::-1];pts=[(C-1-p[0],p[1]) for p in pts]
        if R.random()<.3: a=np.concatenate([a[...,6:],a[...,3:6],a[...,:3]],2)
        G=np.zeros((C//2,C//2),np.float32);gx,gy=np.meshgrid(np.arange(C//2)*2+.5,np.arange(C//2)*2+.5)
        for p in pts:
            G=np.maximum(G,np.exp(-((gx-p[0])**2+(gy-p[1])**2)/(2*2.6**2)))
            if G.max()>.5: pass
            iy,ix=int(round((p[1]-.5)/2)),int(round((p[0]-.5)/2))
            if 0<=iy<C//2 and 0<=ix<C//2:G[iy,ix]=1
        return torch.from_numpy(np.ascontiguousarray(a.transpose(2,0,1))).float()/255,torch.from_numpy(G.astype(np.float32))[None]
def loss(z,g):
    p=torch.sigmoid(z).clamp(1e-5,1-1e-5);one=(g>=.999).float()
    return -(one*(1-p)**2*torch.log(p)+(1-one)*(1-g)**4*p**2*torch.log(1-p)).sum()/one.sum().clamp(min=1)
if __name__=='__main__':
    if sys.argv[1]=='show':
        ds=S();o=[]
        for i in range(400):
            x,g=ds[i]
            if g.max()<.99:continue
            y,xx=divmod(int(g[0].argmax()),C//2);im=(x[3:6].numpy().transpose(1,2,0)*255).clip(0,255).astype(np.uint8);im=cv2.copyMakeBorder(im,48,48,48,48,0)[2*y:2*y+96,2*xx:2*xx+96];o.append(cv2.resize(im,(144,144)))
            if len(o)==60:break
        cv2.imwrite(D+'syn.png',np.vstack([np.hstack(o[i:i+12]) for i in range(0,60,12)]));sys.exit()
    steps=int(sys.argv[1]);B=32;dev='mps';torch.manual_seed(0);net=Net();net.load_state_dict(torch.load(D+'net4k.pt',map_location='cpu'));net.to(dev)
    opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=1e-3);sch=torch.optim.lr_scheduler.OneCycleLR(opt,2e-3,steps,pct_start=.1)
    n=0;t=time.time();run=0;ds=S()
    dl=DataLoader(ds,B,True,num_workers=4,drop_last=True,persistent_workers=True)
    while n<steps:
        for x,g in dl:
            l=loss(net(x.to(dev)),g.to(dev));opt.zero_grad();l.backward();torch.nn.utils.clip_grad_norm_(net.parameters(),5);opt.step();sch.step();run+=l.item();n+=1
            if n%(20 if steps<200 else 100)==0: print(n,round(run/(20 if steps<200 else 100),3),round(time.time()-t),'s',flush=True);run=0
            if n%1000==0 or n==steps: torch.save(net.state_dict(),D+'net2.pt')
            if n>=steps:break
