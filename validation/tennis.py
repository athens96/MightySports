"""RacketVision tennis: freeze the actual desktop file pipeline before scoring."""
from __future__ import annotations
import argparse
import collections
import math
import statistics
import time
import traceback
from common import CACHE, OUT, RAW, STUDIO, SOCCER, file_hash, guard, load, save, rates
from fetch import OLD_RACKET, hf_files
from courts.geometry import Settings
from courts.session import Networks, analyse_clip
from courts.weights import installed
from tools.racket_audit import compare,labels
import cv2 as cv

TAG='rv-auto'
def clip_ids():
    import re
    ids=[int(m[1]) for _,name,_,sig in hf_files('rack') if (m:=re.fullmatch(r'tennis/videos/match(\d+)_000.mp4',name))]
    assert len(set(ids))==len(ids) and OLD_RACKET.issubset(ids)
    return sorted(set(ids)-OLD_RACKET)

def score_predictions(record,truth,width,height):
    if width!=1920 or height!=1080:raise ValueError((width,height))
    checked={}
    for r in (6,12,24):
        q=compare(record,truth,r)
        checked[str(r)]=rates(q["hits"],q["detected"],sum(int(bool(v[0]))for v in truth.values()))
    fps=record['fps']
    predicted={round(f['t']*fps):f for f in record['frames']}
    if len(predicted)!=len(record['frames']):raise ValueError("duplicate indices")
    rows=[]
    for k,(v,x,y) in sorted(truth.items()):
        f=predicted.get(k)
        b=f and f['ball']
        err=math.hypot(b['u']*width-x,b['v']*height-y) if b and v else None
        rows.append({'n':k,'v':v,'used':f is not None,'err':round(err,4)if err is not None else None,'call':bool(b),'match':bool(err is not None and err<=12),'source':b and b['source'],'zone':min(2,int(y*3/height))if v else None})
    assert sum(int(r['match'])for r in rows)==checked['12']['tp']
    return dict(**checked['12'],thresholds=checked,covered=q['covered'],labels=q['annotated'],
                hidden=q['hidden'],hiddenCalls=q['hiddenCalls'],tests=rows)

def predict(i,cfg,nets,signature):
    path=RAW/'rack'/f'{i:04}.mp4'
    target=CACHE/TAG/(str(i)+'.json')
    digest=file_hash(path)
    if target.exists():
        rec=load(target)
        if rec['digest']==digest and rec['impl']==signature:return rec
        raise ValueError("mismatched cached predictions")
    cap=cv.VideoCapture(str(path))
    n,w,h=map(lambda key:int(cap.get(key)),(cv.CAP_PROP_FRAME_COUNT,cv.CAP_PROP_FRAME_WIDTH,cv.CAP_PROP_FRAME_HEIGHT))
    cap.release()
    record=analyse_clip(path,cfg,nets=nets)
    frames=record['frames']
    if not (n and frames):raise ValueError('empty video')
    # Source time stamps must agree with the declared frame index before comparison.
    residual=max(abs(f['t']*record['fps']-j) for j,f in enumerate(frames))
    if residual>0.15 or n!=len(frames):
        raise ValueError(f'Timing mismatch {n} {len(frames)} {residual:.4f}')
    result=dict(digest=digest,impl=signature,id=i,fps=record['fps'],duration=record['duration'],width=w,height=h,frames=n,
            residual=round(residual,6),state=dict(collections.Counter(q['status']for q in frames)),sport='tennis',
            stream=[dict(t=f['t'],ball=f['ball'])for f in frames])
    save(target,result)
    return result

def run(items):
    cp=STUDIO/'courts'
    signature=guard(TAG,[*cp.glob("*.py"),STUDIO/'models/tennis-ball.onnx', STUDIO/'tools/racket_audit.py', SOCCER/'src/football/pose.py'])
    cfg=Settings.from_dict({'sport':'tennis','mode':'auto','fps':60,'camera':'follow'})
    cv.setNumThreads(1)
    nets=Networks()
    totals=collections.Counter()
    start=time.monotonic()
    for i in items:
        if not all((RAW/'rack'/f'{i:04}.{ext}').is_file()for ext in ['mp4','csv']):
            print("UNAVAILABLE",i);totals['unavailable']+=1;continue
        try:
            record=predict(i,cfg,nets,signature)
            # Only read reference labels at this point.
            data={'frames':record.pop('stream'),'fps':record['fps'],'sport':'tennis'}
            truth_path=RAW/'rack'/f'{i:04}.csv'
            truth=labels(truth_path)
            if any(k<0 or k>=record['frames'] for k in truth):raise ValueError("label outside video")
            vals=score_predictions(data,truth,record['width'],record['height'])
            save(OUT/TAG/f'{i}.json',dict(**record,**vals,annotationHash=file_hash(truth_path)))
            totals.update({k:vals[k]for k in ['tp','pred','ref','covered','hidden','hiddenCalls']})
            totals['clips']+=1
            totals['frames']+=record['frames']
            if totals['clips']%4==0 or totals['clips']<=3:
                print('through',i,dict(totals),round(time.monotonic()-start,1),flush=True)
        except Exception as ex:
            print('ERROR',i,repr(ex),flush=True)
            traceback.print_exc(limit=3)
            totals['failed']+=1
            if totals["failed"]>=3 and totals['clips']==0:raise
    print('complete',dict(totals),flush=True)
    if totals['failed']or totals['unavailable']:raise SystemExit(1)

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--ids',type=int,nargs='+')
    ap.add_argument('--slice',type=int,nargs=2,default=[0,1])
    args=ap.parse_args()
    ids=clip_ids()
    if args.ids:
        if not set(args.ids).issubset(ids):raise ValueError('unexpected ids')
        ids=args.ids
    run(ids[args.slice[0]::args.slice[1]])

