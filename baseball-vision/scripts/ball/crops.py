import json,cv2,random,numpy as np
from concurrent.futures import ThreadPoolExecutor
D='/tmp/proto/ball/';S=352;random.seed(0)
d=json.load(open(D+'lmbp.json'));L={int(k):v for k,v in d['labels'].items()}
items=[]
for a,n in d['spans']:
    fr=[f for f in range(a,a+n) if f in L]
    if not fr: continue
    for f in fr:
        if f-1<a or f+1>=a+n: continue
        x,y,_=L[f];items.append((f,min(960-S,max(0,x-random.randint(40,S-40))),min(540-S,max(0,y-random.randint(40,S-40))),x,y))
        if random.random()<.45:
            for _ in range(6):
                cx,cy=random.randint(0,960-S),random.randint(0,540-S)
                near=[L[g] for g in(f-1,f,f+1) if g in L]
                if all(not(cx-12<q[0]<cx+S+12 and cy-12<q[1]<cy+S+12) for q in near) : 
                    items.append((f,cx,cy,-1,-1));break
    for f in range(a+1,fr[0]-6):
        items.append((f,random.randint(0,960-S),random.randint(0,540-S),-1,-1))
random.shuffle(items);N=len(items)
X=np.lib.format.open_memmap(D+'x.npy','w+',np.uint8,(N,3,S,S,3));Y=np.zeros((N,2),np.float32)
def run(i):
    f,cx,cy,x,y=items[i]
    for t in range(3):
        im=cv2.imread(f'{D}lmbp/{f-1+t}.jpg');X[i,t]=im[cy:cy+S,cx:cx+S]
    Y[i]=(x-cx,y-cy) if x>=0 else (-1,-1)
with ThreadPoolExecutor(6) as p: list(p.map(run,range(N)))
X.flush();np.save(D+'y.npy',Y);print(N,(Y[:,0]>=0).sum())
