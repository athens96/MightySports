"""Follow-display summaries. A delayed target and the live clock are different references."""
from __future__ import annotations

from collections import Counter
import numpy as np
from common import ratio
import clock_follow as follow
from clock_follow import require,MODES,HALVES,SPEEDS
import field_metrics as metric

TAG=follow.TAG


def merge_clock(clocks):
    a=Counter()
    for q in clocks:
        a.update({k:q[k]for k in ("ticks","short","ageMS","unchanged","skip","intervals")})
    phases=np.sum([q["phases"]for q in clocks],axis=0).tolist()
    wait=clocks[0]["waitMS"]
    require(len(phases)==8 and phases[0]==a["short"] and all(q["waitMS"]==wait for q in clocks),"timing properties")
    return dict(**a,waitMS=wait,phases=phases,maxMS=max(q["maxMS"] for q in clocks),
                meanAge=ratio(a["ageMS"],a["ticks"]),worstJumpMS=max(q["worstJumpMS"]for q in clocks))


def merge_targets(items):
    v=Counter()
    for item in items:
        v.update(item)
    return dict(**metric.continuous(v),
        target=ratio(v["sumError"],v["observed"]),wall=ratio(v["nowError"],v["present"]),
        matchedTarget=ratio(v["targetBoth"],v["shared"]),matchedWall=ratio(v["wallBoth"],v["shared"]))


def merge(batch):
    return {label:dict(clock=merge_clock([q["modes"][label]["clock"] for q in batch]),
                 **{k:merge_targets([q["modes"][label][k] for q in batch]) for k in metric.TARGETS})
             for label in MODES}


def collect(d):
    rev=follow.version()
    keys=list(d["teams"])
    tests=0
    for hz in SPEEDS:
        results={name:[follow.read(name,hz,h,rev)for h in HALVES]for name in keys}
        tests+=sum(q["checks"] for items in results.values()for q in items)
        for k,s in d["series"].items():
            bundle=keys if k=="all"else [g for g in keys if g!="M3"] if k=="dfl"else [k]
            worlds=[q for name in bundle for q in results[name]]
            arc=merge(worlds)
            section=s[str(hz)]
            expected=section["clock"]["frames"]-41*section["periods"]
            for j,(name,v)in enumerate(arc.items()):
                require(v["clock"]["ticks"]==expected and v["clock"]["waitMS"]==40*follow.waits(hz)[j],"clock count or delay in ms")
            section["follow"]=arc
    require(tests==9*16*2,"prefix controls")
    d["followChecks"]=tests
    return d


def csv_files(d):
    clocks=[]
    targets=[]
    for group,by in d["series"].items():
        for hz,r in by.items():
            for tag,grouped in r["follow"].items():
                ctx=dict(selection=group,hz=int(hz),games=r["games"],periods=r["periods"],setting=tag)
                u=grouped["clock"]
                clocks.append(dict(**ctx,**{k:v for k,v in u.items()if k!="phases"},
                                    **{f"phase{n*40}ms":v for n,v in enumerate(u["phases"])}))
                for kind in metric.TARGETS:
                    targets.append(dict(**ctx,waitMS=u["waitMS"],kind=kind,**grouped[kind]))
    require(len(clocks)==120 and len(targets)==240,"follow CSV group counts")
    return {"follow-clocks.csv":clocks,"follow-targets.csv":targets}


if __name__=="__main__":
    import field_pack
    report=collect(field_pack.collect())
    print("checked",report["followChecks"],report["series"]["all"]["10"]["follow"]["latest"]["clock"])
    print({k:len(v)for k,v in csv_files(report).items()})
