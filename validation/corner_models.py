"""Held-out scores and unchanged source checks, with no raw trajectories in output files."""
from __future__ import annotations
from collections import Counter
import time

from common import HERE,OUT,CACHE,save,load,guard,file_hash
import corner_learning as alg
import corner_samples as source
from corner_front import require

TAG="corner-probabilities"
OUTPUT=OUT/TAG/"summary.json"
TARGET=CACHE/TAG/"scores.json"


def version():
    return guard(TAG,[HERE/k for k in ("CORNER_REVIEW.md","corner_models.py","corner_learning.py",
           "corner_samples.py","corner_front.py","common.py","field_play.py")])


def signature(rev):
    return dict(code=rev,source=source.version(),inputs=[file_hash(source.paths(k)[0]) for k,_,_ in source.inputs()])


def read(rev):
    q=load(OUTPUT)
    require(q["signature"]==signature(rev)and file_hash(TARGET)==q["digest"],"same immutable scores")
    groups=load(TARGET)
    counts=Counter(z["scope"]for z in groups)
    count=len(alg.TARGETS)*len(alg.TIMES)
    require(all(counts[k]==n*count for k,n in dict(val=6,test=7,dfl=7,game=64,teams=64).items())and
          set(counts)==set(q["totals"])and counts==q["totals"],"per-game outputs")
    require(len(groups)==len({(z["scope"],z["game"],z["target"],z["offset"])for z in groups}),"unique contrasts")
    return groups


def run():
    start=time.monotonic()
    rev=version()
    if not OUTPUT.exists():
        sig=signature(rev)
        data=alg.read()
        result=[]
        for i,(sample,train,test)in enumerate(alg.folds(data)):
            rows=alg.evaluate(data,train,test,sample)
            result.extend(rows)
            if i%8==0:print(sample,i,len(rows),round(time.monotonic()-start,1),flush=True)
        require(rev==version()and sig==signature(rev),"same features")
        save(TARGET,result)
        save(OUTPUT,dict(signature=sig,digest=file_hash(TARGET),totals=Counter(e["scope"]for e in result)))
    print("Out-of-sample",len(read(rev)),round(time.monotonic()-start,1))


if __name__=="__main__":run()

