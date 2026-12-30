"""Join the frozen motion votes, conditional probes and time-aligned source labels."""
from __future__ import annotations

import argparse
import time

from common import CACHE, OUT, HERE, file_hash, guard, load, save
import block_inputs as inp
from block_inputs import check
import block_learning as league
import block_metrics as measures
import block_field as static
import block_live as stream
import phase_overlap as phase

TAG="block-score"


def version():
    return guard(TAG,[HERE/k for k in ("BLOCKS.md","block_inputs.py","block_learning.py","block_metrics.py",
                                       "block_live.py","block_field.py","block_score.py","fifa_metrics.py",
                                       "phase_overlap.py","score_style.py")])


def path(key):
    return OUT/TAG/(key+".json")


def fold_for(key):
    chosen=[m for m in league.classifiers.folds() if key in m["test"]]
    check(len(chosen)==1,"one held group")
    return chosen[0]


def signature(key,fold,rev):
    return dict(study=rev,game=key,input=file_hash(inp.receipt(inp.TAG,key)),
            votes=[file_hash(inp.receipt(league.TAG,league.name(v,fold)))for v in inp.VIEWS],
            previous=[file_hash(CACHE/phase.score_style.TAG/f"{key}-{v}.json")for v in inp.VIEWS])


def readers(key,fold):
    ballots={}
    train=[]
    for view in inp.VIEWS:
        doc,fields=league.read(view,fold,league.version())
        ballots[view]={k:fields[key+"_"+k]for k in league.FEATURES}
        for arm,d in doc["stats"].items():
            train.append(dict(view=view,model=arm,columns=d["columns"],samples=d["n"]))
    return ballots,train


def evaluate(key,outputs,training):
    meta=load(inp.BASE/(key+".json"))
    src,rows=inp.read(inp.TAG,key,inp.signature(key,inp.version()))
    merged=[static.team(key,rows,outputs,i) for i in range(2)]
    side={str(v):str(k)for k,v in meta["sides"].items()}
    for t in merged:
        t["club"]=side[t["team"]]
    labels=phase.labels(key,meta)
    local={v:stream.analyse(key,v,labels,rows,outputs[v])for v in inp.VIEWS}
    population={k:src[k]for k in ("key","title","size","live","sequences","passes","expected","boundaries")}
    return dict(**population,teams=merged,timing=local,training=training)


def read(key,fold,rev):
    record=load(path(key))
    check(record["identity"]==signature(key,fold,rev),"different match or model")
    return record["study"]


def required(fold):
    return [inp.receipt(league.TAG,league.name(v,fold))for v in inp.VIEWS]


def run(early):
    rev=version()
    inputs=league.classifiers.folds()
    start=time.monotonic()
    count=0
    for fold in inputs:
        if early and not all(p.is_file() for p in required(fold)):continue
        for key in fold["test"]:
            if not path(key).is_file():
                mark=signature(key,fold,rev)
                evaluation=evaluate(key,*readers(key,fold))
                save(path(key),dict(identity=mark,study=evaluation))
            saved=read(key,fold,rev)
            check(saved["key"]==key,"match identity")
            count+=1
            print(key,saved["live"],saved["timing"]["seen"]["seconds"],round(time.monotonic()-start,2),flush=True)
    check(early or count==20,"all games")
    check(rev==version(),"changed implementation")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("--early",action="store_true")
    run(cli.parse_args().early)

