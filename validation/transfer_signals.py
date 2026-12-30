"""Apply frozen A-League candidates. No external goals, pass times, or phase outcomes."""
from __future__ import annotations

from time import monotonic
import argparse
import numpy as np

from common import CACHE, OUT, HERE, save, load, guard, file_hash
import attack_alerts as a
import transfer_training as training
import transfer_echo as ext

TAG="external-signals"


def version():
    return guard(TAG,[HERE/f for f in ("TRANSFER.md","transfer_echo.py","transfer_training.py","transfer_signals.py",
                 "attack_features.py","attack_models.py","attack_alerts.py")])


def target(key):
    return CACHE/TAG/(key+".json")


def spec(key,rev):
    return dict(version=rev,fit=file_hash(training.PATH),input=file_hash(ext.record(key)))


def verify(sequence,team,style,clock,times,side,votes,cut):
    if len(team)!=len(sequence)or len(np.unique(sequence))!=len(team):
        raise ValueError("concurrent alerts")
    queries=0
    for j in sequence[::27]:
        # Test a true prefix of the corresponding sample.
        begin=int(np.searchsorted(style,style[j]))
        pos,who=a.alerts(clock[begin:j+1],style[begin:j+1],votes[:,begin:j+1],cut)
        expected=(sequence>=begin)&(sequence<=j)
        if (not np.array_equal(pos+begin,sequence[expected])or not np.array_equal(who,team[expected])):
            raise ValueError("not the first alert at this time")
        queries+=1
    events=[]
    for j,x in zip(sequence,team,strict=True):
        if (not j or style[j]!=style[j-1]or np.any(votes[x,j-1:j+1]<cut)
                or np.any(votes[x,j-1:j+1]<=votes[1-x,j-1:j+1])or abs(times[j]-times[j-1]-.2)>.061):
            raise ValueError("spurious or delayed candidate")
        events.append([int(style[j]),round(float(times[j]),4),side[x],int(votes[x,j])])
    return events,queries


def produce(key,data,models):
    tick,scene,time,ready=(data[k]for k in ("tick","scene","clock","ready"))
    settings=ext.ASSIGNMENTS if key in ext.clips.GROUPS else ext.PITCHES
    if not (np.all(np.diff(scene)>=0) and np.all(np.diff(time)[np.diff(scene)==0]>0)):
        raise ValueError("misordered episodes")
    outputs={}
    for setting in settings:
        design=data[setting]
        groups={}
        for arm,branches in models.items():
            item={}
            for kind,branch in branches.items():
                cut=branch.report["cut"]
                votes,tests=branch.run(design,ready,553)
                a.validate(tick,scene,votes)
                pos,who=a.alerts(tick,scene,votes,cut)
                events,probes=verify(pos,who,scene,tick,time,ext.f.SIDES,votes,cut)
                item[kind]=dict(cut=cut,events=events,probes=probes,compared=tests)
            groups[arm]=item
        outputs[setting]=groups
    return outputs


def infer(key,rev,models,inputs):
    fingerprint=spec(key,rev)
    with np.load(ext.target(key),allow_pickle=False)as arr:
        d=produce(key,arr,models)
    if spec(key,rev)!=fingerprint:
        raise ValueError("changed external source")
    return dict(key=key,signature=fingerprint,description=inputs["desc"],signals=d)


def checked(key,rev):
    q=load(target(key))
    if q["key"]!=key or q["signature"]!=spec(key,rev):
        raise ValueError("different signatures")
    return q


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--repeat",action="store_true")
    args=p.parse_args()
    rev=version()
    begin=monotonic()
    base=ext.version()
    inputs={k:ext.checked(k,base)for k in ext.ALL}
    if args.repeat or not all(target(k).is_file()for k in ext.ALL):
        models=training.build()
    for key in ext.ALL:
        if not target(key).is_file():
            save(target(key),infer(key,rev,models,inputs[key]))
        q=checked(key,rev)
        if args.repeat and q!=infer(key,rev,models,inputs[key]):
            raise ValueError("unstable external tests")
        print(key,q["description"]["points"],round(monotonic()-begin,1),flush=True)


if __name__=="__main__":
    main()

