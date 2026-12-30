"""Train the network that names the pitcher, the batter and the catcher.

    train.py HOLD STEPS OUTDIR

HOLD is a venue that stays out of training and is scored afterwards; ALL trains
on every allowed clip. Clips under NC or ND terms, or without a licence, are
never trained on (OUT below).
"""
import collections,json,math,pathlib,pickle,random,sys
import numpy as np,torch,torch.nn as nn,torch.nn.functional as F
import synth
DATA=pathlib.Path(__file__).parents[2]/'data/broadcast/roles/scenes.pkl'
OUT={'CAPE','OAX','NWLL','CLARE','US4'}
N=16;NF=8+51
FOLD={}
for k,v in dict(VEN1='lmbp cacgue cendel delcac guesen leyendas cenlid monum',VEN2='marineros senmar marcen margue samcen samdel',CAPE='cape1 cape2 cape3',OAX='oax1 oax2 oax3 oax4 oax5 oax6 oax7 oax8 oax9 oax10 oax12 oax13 oax14 oax15',NWLL='us1 us3',CLARE='us2 us5',US4='us4',JP='hanshin2 orix ito yoshikawa',SIDE='bhs15').items():
    for c in v.split():FOLD[c]=k
SWAP=[0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15]
def feats(P):
    # P: n x (5+51) array x,y,w,h,official,joints -> n x NF
    x,y,w,h,o=P[:,0],P[:,1],P[:,2],P[:,3],P[:,4];J=P[:,5:].reshape(-1,17,3)
    m=h.max();cx=x+w/2
    c=J[...,2]>.14
    jx=np.where(c,(J[...,0]-cx[:,None])/h[:,None],0);jy=np.where(c,(J[...,1]-y[:,None])/h[:,None],0)
    base=np.stack([cx/960-.5,(y+h)/540-.7,y/540-.4,h/540,np.minimum(w/h,2),np.log(h/m),((y+h)>531).astype(float),o*0],1)
    return np.concatenate([base,jx,jy,c.astype(float)],1).astype(np.float32)
class Net(nn.Module):
    def __init__(s,d=48,heads=4,layers=2):
        super().__init__();s.d,s.h=d,heads
        s.inp=nn.Linear(NF,d);s.none=nn.Parameter(torch.zeros(1,1,d))
        s.L=nn.ModuleList([nn.ModuleDict(dict(n1=nn.LayerNorm(d),q=nn.Linear(d,3*d),o=nn.Linear(d,d),n2=nn.LayerNorm(d),a=nn.Linear(d,2*d),b=nn.Linear(2*d,d))) for _ in range(layers)])
        s.r1=nn.Linear(5,24);s.r2=nn.Linear(24,heads*layers);s.n=nn.LayerNorm(d);s.out=nn.Linear(d,3)
        s.drop=nn.Dropout(.1)
    def forward(s,x,m):
        B,n,_=x.shape
        # how far apart two people stand, measured with their own size
        cx,ft,h=(x[...,0]*960),(x[...,1]*540),(x[...,3]*540).clamp(min=8)
        g=(h[:,:,None]*h[:,None]).sqrt();dx=(cx[:,None]-cx[:,:,None])/g;dy=(ft[:,None]-ft[:,:,None])/g
        rel=torch.stack([dx.clamp(-6,6)/3,dx.abs().clamp(max=6)/3,dy.clamp(-3,3),dy.abs().clamp(max=3),(h[:,None]/h[:,:,None]).log()],-1)
        rb=F.pad(s.r2(F.relu(s.r1(rel))).permute(0,3,1,2),(1,0,1,0)).view(B,len(s.L),s.h,n+1,n+1)
        z=torch.cat([s.none.expand(B,1,-1),F.relu(s.inp(x))],1)
        m=torch.cat([torch.ones(B,1,dtype=torch.bool,device=m.device),m],1)
        for li,l in enumerate(s.L):
            q,k,v=l['q'](l['n1'](z)).view(B,n+1,3,s.h,-1).permute(2,0,3,1,4)
            a=(q@k.transpose(-1,-2))/math.sqrt(q.shape[-1])+rb[:,li];a=a.masked_fill(~m[:,None,None],-1e9).softmax(-1)
            z=z+s.drop(l['o']((a@v).transpose(1,2).reshape(B,n+1,-1)));z=z+s.drop(l['b'](F.relu(l['a'](l['n2'](z)))))
        return s.out(s.n(z)).masked_fill(~m[...,None],-1e9)   # B x (n+1) x 3, index 0 = nobody
def aug(P,lab,rng,pool):
    P=P.copy();lab=list(lab);J=P[:,5:].reshape(-1,17,3)
    if rng.random()<.5:
        P[:,0]=960-P[:,0]-P[:,2];J[...,0]=np.where(J[...,2]>0,960-J[...,0],0);J[:]=J[:,SWAP]
    # another lens, height or framing
    s=math.exp(rng.uniform(-.45,.35));t=math.exp(rng.uniform(-.06,.06));dx,dy=rng.uniform(-130,130),rng.uniform(-90,80)
    P[:,0]=(P[:,0]-480)*s+480+dx;P[:,1]=(P[:,1]-330)*s*t+330+dy;P[:,2]*=s;P[:,3]*=s*t
    J[...,0]=(J[...,0]-480)*s+480+dx;J[...,1]=(J[...,1]-330)*s*t+330+dy
    P[:,:2]+=np.random.randn(len(P),2)*3;P[:,2:4]*=np.exp(np.random.randn(len(P),2)*.03)
    J[...,2]*=(np.random.rand(*J.shape[:2])>.06)
    cut=rng.choice([.05,.15,.6])
    keep=[i for i in range(len(P)) if i in lab or rng.random()>cut]
    if rng.random()<.12 and lab[2] not in(None,-1):keep=[i for i in keep if i!=lab[2]]
    idx={o:k for k,o in enumerate(keep)};P=P[keep];lab=[idx.get(l) if l not in(None,-1) else l for l in lab]
    for _ in range(rng.choice([0,0,1,2,5])):
        q=pool[rng.randrange(len(pool))];q=q[rng.randrange(len(q))].copy();d=rng.uniform(-200,200);q[0]+=d;q[5::3]+=d
        P=np.concatenate([P,q[None]])
    return P,lab
def pack(S):
    X=np.zeros((len(S),N,NF),np.float32);M=np.zeros((len(S),N),bool);Y=np.zeros((len(S),3),np.int64)
    for i,(P,lab) in enumerate(S):
        if not len(P):continue
        o=np.argsort(-P[:,3])[:N];f=feats(P[o]);X[i,:len(o)]=f;M[i,:len(o)]=1
        for k,l in enumerate(lab):
            if l==-1:Y[i,k]=-100
            elif l is not None and l in o:Y[i,k]=1+int(np.where(o==l)[0][0])
    return torch.tensor(X),torch.tensor(M),torch.tensor(Y)
def fit(data,steps=8000,seed=0,bs=192,made=.5):
    data=[d[:4] for d in data]
    torch.manual_seed(seed);np.random.seed(seed);rng=random.Random(seed);net=Net();net.train()
    ev=collections.defaultdict(list)
    for c,e,P,l in data:ev[(FOLD[c],l[0] is not None)].append((c,e,P,l))
    by={k:collections.defaultdict(list) for k in ev}
    for k,v in ev.items():
        for c,e,P,l in v:by[k][(c,e)].append((P,l))
    keys=list(by);evs={k:list(by[k]) for k in keys};wt=[min(len(evs[k]),25)*(1 if k[1] else .8) for k in keys]
    pool=[P for _,_,P,_ in data if len(P)]
    B=synth.Bodies(data) if made else None
    opt=torch.optim.AdamW(net.parameters(),2e-3,weight_decay=.02);sch=torch.optim.lr_scheduler.OneCycleLR(opt,3e-3,steps)
    for i in range(steps):
        S=[]
        for k in rng.choices(keys,wt,k=bs):
            if rng.random()<made:S.append(synth.scene(B,rng));continue
            P,l=rng.choice(by[k][rng.choice(evs[k])]);S.append(aug(P,l,rng,pool))
        X,M,Y=pack(S);o=net(X,M);loss=sum(F.cross_entropy(o[...,k],Y[:,k],label_smoothing=0) for k in range(3))
        opt.zero_grad();loss.backward();nn.utils.clip_grad_norm_(net.parameters(),1);opt.step();sch.step()
        if i%1000==999:print(seed,i+1,round(loss.item(),3),flush=True)
    return net.eval()
def save(net,p):json.dump({k:dict(s=list(v.shape),d=[round(x,5) for x in v.flatten().tolist()]) for k,v in net.state_dict().items()},open(p,'w'))
def score(net,te,name):
    """Share of scenes, averaged over events, where pitcher and batter are right."""
    ev=collections.defaultdict(list);X,M,Y=pack([(d[2],d[3]) for d in te])
    with torch.no_grad():p=net(X,M).softmax(1)
    for i,(c,e,P,l,*_) in enumerate(te):
        o=np.argsort(-P[:,3])[:N];g=[int(p[i,:,k].argmax()) for k in range(3)];g=[None if a==0 else int(o[a-1]) for a in g]
        battery=l[0] is not None and l[1] is not None;shown=g[0] is not None and g[1] is not None
        ev[(e,battery)].append(shown and g[0]==l[0] and l[1] in(-1,g[1]) if battery else not shown)
    for b in(True,False):
        E=[np.mean(v) for k,v in ev.items() if k[1]==b]
        if E:print(name,'battery' if b else 'nobody',len(E),'%.3f'%np.mean(E))
if __name__=='__main__':
    torch.set_num_threads(1);hold,steps,out=sys.argv[1],int(sys.argv[2]),sys.argv[3]
    D=pickle.load(open(DATA,'rb'));net=fit([d for d in D if FOLD[d[0]] not in OUT|{hold}],steps);save(net,f'{out}/{hold}.json')
    te=[d for d in D if FOLD[d[0]]==hold]
    if te:score(net,te,hold)
