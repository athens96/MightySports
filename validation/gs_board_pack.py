"""Team snapshots: visible spread and ranks, not independently labelled tactics."""
from __future__ import annotations
import numpy as np

import gs_board as project
import gs_board_score as audit
from gs_pack import total,distances,flat


def pool(rows):
    result=dict(counts=total(d["counts"]for d in rows),ranks=total(d["ranks"]for d in rows))
    if "agreement"in rows[0]:
        ranges={}
        for k in project.FLOOR:
            fields=total(d["ranges"][k]for d in rows)
            delta=np.array([v for row in rows for v in row["errors"][k]],dtype=float)
            if fields["both"]!=len(delta):
                raise ValueError("missing pitch spans")
            m=round(float(np.mean(delta)),5)if len(delta)else None
            ranges[k]=dict(**fields,**distances(np.abs(delta)),signedMean=m)
        result.update(agreement=total(d["agreement"]for d in rows),ranges=ranges)
    return result


def gather(items):
    return {mode:{arm:pool([r[mode][arm]for r in items])for arm in items[0][mode]} for mode in project.app.MODES}


def collect(ground,modes):
    records={}
    board_rev=project.revision()
    if modes:
        score_rev=audit.revision()
    for clip in ground["clips"]:
        k=clip["key"]
        sample={}
        for mode in project.app.MODES:
            refs=project.read(mode,k,clip["split"],"labels",board_rev)["R"]
            sample[mode]={"R":audit.summarize(refs)}
            seats=sample[mode]["R"]["counts"]
            control=clip["control"][mode]
            if (seats["positions"]>control["pitch"] or seats["samples"]!=2*control["samples"]):
                raise ValueError("different availability count")
            if mode in modes:
                x=audit.read(mode,k,score_rev)
                for row in x.values():
                    if seats["samples"]!=row["counts"]["samples"]:
                        raise ValueError("different team sample size")
                    for f in project.FLOOR:
                        if seats[f]!=row["ranges"][f]["ref"]:
                            raise ValueError("reference mismatch")
                sample[mode].update(x)
        records[k]=sample
    keys={g:[row["key"]for row in ground["clips"] if row["game"]in v["games"]]for g,v in ground["groups"].items()}
    groups={g:gather([records[k]for k in ids])for g,ids in keys.items()}
    for name,group in groups.items():
        for mode,views in group.items():
            counts=views["R"]["counts"]
            if counts["samples"]!=2*ground["groups"][name]["control"][mode]["samples"]:
                raise ValueError("subset mismatch")
            for k,rows in views.items():
                rows["noRank"]=sum(not records[key][mode][k]["counts"]["ranked"]for key in keys[name])
                rows["noClear"]=sum(not records[key][mode][k]["counts"]["clear"]for key in keys[name])
    dest=dict(groups=groups,arms=list(project.ARMS),modes=modes)
    return dest,records


def attach(ground,modes):
    data,records=collect(ground,modes)
    ground["board"]=data
    for item in ground["clips"]:
        item["board"]=gather([records[item["key"]]])


def rows(ground):
    for row in ground["clips"]:
        for mode,views in row["board"].items():
            for arm,data in views.items():
                yield dict(key=row["key"],split=row["split"],game=row["game"],mode=mode,arm=arm,**flat(data))


if __name__=="__main__":
    import gs_pack
    data=gs_pack.collect()
    attach(data,list(project.app.MODES))
    print(data["board"]["groups"]["test"]["standard"]["V"])
    print(sum(1 for _ in rows(data)))

