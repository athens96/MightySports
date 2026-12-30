import json,subprocess,sys,os,cv2,numpy as np,csv
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
R = Path(__file__).resolve().parents[2]
g=sys.argv[1];out=f'/tmp/proto/ball/{g}';os.makedirs(out,exist_ok=True)
def frames(first,n):
    a=['ffmpeg','-nostdin','-v','error','-ss',str(max(0,first/30-2)),'-copyts','-i',f'{R}/data/broadcast/{g}.webm','-an','-sn','-threads','2','-fps_mode','passthrough','-frames:v',str(n),'-vf',f'fps=30,trim=start_pts={first},setpts=PTS-STARTPTS,scale=960:540','-pix_fmt','bgr24','-f','rawvideo','pipe:1']
    b=subprocess.run(a,capture_output=True).stdout
    return np.frombuffer(b,np.uint8).reshape(-1,540,960,3)
jobs=[];labels={}
if g=='lmbp':
    ev=json.load(open(f'{R}/out/broadcast/{g}-auto.json'))['analysis']['vision']['events']
    for e in ev:
        b=e.get('ball') or []
        if len(b)<4 or e['kind'] not in('pitch','return','contact','throw','flight'):continue
        fr=[round(p['ms']*.03) for p in b]
        for f,p in zip(fr,b): labels[f]=(p['x'],p['y'],e['kind'])
        pre=14 if e['kind']=='pitch' else 2
        jobs.append((max(0,min(fr)-pre),max(fr)-min(fr)+pre+3))
else:
    for f in ('marineros-centers','marineros-holdout-centers'):
        for r in list(csv.reader(open(f'{R}/docs/broadcast/{f}.csv')))[1:]: labels[int(r[2])]=(int(r[3]),int(r[4]),'mark')
    s=sorted(labels);k=0
    while k<len(s):
        j=k
        while j+1<len(s) and s[j+1]-s[j]<40:j+=1
        jobs.append((s[k]-30,s[j]-s[k]+34));k=j+1
def run(j):
    fs=frames(*j)
    for i,im in enumerate(fs): cv2.imwrite(f'{out}/{j[0]+i}.jpg',im,[1,94])
    return len(fs)==j[1]
with ThreadPoolExecutor(4) as p: ok=list(p.map(run,jobs))
json.dump({'labels':labels,'spans':jobs},open(f'/tmp/proto/ball/{g}.json','w'));print(g,len(labels),'labels',len(jobs),'spans',sum(j[1] for j in jobs),'frames',ok.count(False),'short')
