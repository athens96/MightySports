import sys;sys.path.insert(0,'/tmp/proto/ball')
import json,cv2,numpy as np,torch,os
from net import Net
D='/tmp/proto/ball/'
CL={'pitching':{99:(582,147),100:(650,168),101:(724,199),102:(801,227),103:(884,262),318:(578,137),320:(650,165),322:(728,195),325:(810,225)},
    'batting':{114:(284,250),115:(316,253),116:(333,250),120:(438,279),121:(462,286),122:(481,294),123:(502,308),124:(522,322),126:(476,290)}}
net=Net();net.load_state_dict(torch.load(D+(sys.argv[1] if len(sys.argv)>1 else 'net.pt'),map_location='cpu'));net.eval().to('mps')
def look(path,f):
    a=[cv2.imread(f'{path}/{f+t}.jpg') for t in(-1,0,1)]
    if any(i is None for i in a): return []
    x=torch.from_numpy(np.concatenate(a,2).transpose(2,0,1)).float()[None]/255;x=torch.nn.functional.pad(x,(0,0,0,4))
    with torch.no_grad(): h=torch.sigmoid(net(x.to('mps')))
    m=torch.nn.functional.max_pool2d(h,5,1,2);h=h[0,0].cpu().numpy();m=m[0,0].cpu().numpy();o=[]
    for y,x in zip(*np.where((h==m)&(h>.1))):
        w=h[max(0,y-1):y+2,max(0,x-1):x+2];gy,gx=np.mgrid[max(0,y-1):max(0,y-1)+w.shape[0],max(0,x-1):max(0,x-1)+w.shape[1]]
        o.append((float(h[y,x]),float((w*gx).sum()/w.sum()*2+.5),float((w*gy).sum()/w.sum()*2+.5)))
    return sorted(o,reverse=True)
def score(name,path,L,tol):
    P={f:look(path,f) for f in L}
    for th in(.2,.35,.5):
        hit=top=n=0;er=[]
        for f,(x,y) in L.items():
            p=[q for q in P[f] if q[0]>th];d=[np.hypot(q[1]-x,q[2]-y) for q in p];n+=len(p)
            if d and min(d)<=tol:hit+=1;er.append(min(d))
            if d and d[0]<=tol:top+=1
        print(f'{name} th{th}: found {hit}/{len(L)} top1 {top} peaks/frame {n/len(L):.2f} err {np.mean(er) if er else 0:.1f}')
    return P
m=json.load(open(D+'marineros.json'));L={int(k):v[:2] for k,v in m['labels'].items()}
score('marineros',D+'marineros',L,5)
neg=[f for a,n in m['spans'] for f in range(a+1,a+10,3)];N=[look(D+'marineros',f) for f in neg]
for th in(.2,.35,.5):print(f'  no-ball frames th{th}: {sum(sum(q[0]>th for q in p) for p in N)/len(neg):.2f} peaks/frame ({len(neg)} frames)')
for k in CL:
    P=score(k,D+'clips/'+k,CL[k],14)
    if '-v' in sys.argv:
        for f in P: print(f,CL[k][f],[tuple(round(v,2) for v in q) for q in P[f][:4]])
