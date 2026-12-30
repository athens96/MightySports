"""Do not credit abstentions, duplicated formation choices or missing player positions."""
from __future__ import annotations

import argparse
from collections import Counter
import time

from common import HERE,OUT,file_hash,guard,load,save
import gs_board as board
import gs_source as src

TAG="gamestate-shape"


def revision():
    return guard(TAG,[HERE/k for k in ("gs_board.py","gs_board_score.py","gs_board.mjs","GAMESTATE_BOARD.md")])


def status(row):
    n=len(row["ids"])
    ranked="top" in row
    met=row.get("accepted",[])
    return dict(samples=1,positions=n,width=int(n>=4),depth=int(n>=5),ten=int(n==10),
                partial=int(n<10),extra=int(n>10),narrow=int(n==10 and not ranked),
                ranked=int(ranked),clear=int(row.get("clear",False)),weak=int(row.get("weak",False)),
                close=int(row.get("close",False)),several=int(len(met)>1),single=int(len(met)==1),
                solved=int(row.get("clear",False) and len(met)==1))


def summarize(data):
    counts=Counter()
    ranks=Counter()
    for frame in data:
        for team in frame:
            counts.update(status(team))
            if "top" in team:
                ranks[team["top"][0]]+=1
    if counts["narrow"]+counts["ranked"]!=counts["ten"] or counts["ten"]+counts["partial"]+counts["extra"]!=counts["samples"]:
        raise ValueError("formation opportunities inconsistent")
    return dict(counts=dict(counts),ranks=dict(ranks))


def criterion(metric,x):
    return x>=board.BASE[metric] if metric=="width" else x<=board.BASE[metric]


def paired(reference,observed):
    answer=summarize(observed)
    ag=Counter()
    errors={k:[] for k in board.FLOOR}
    ranges={k:Counter()for k in board.FLOOR}
    for teams,views in zip(reference,observed,strict=True):
        for true,pred in zip(teams,views,strict=True):
            matched=set(pred["truth"])
            same=matched==set(true["ids"]) and len(pred["ids"])==len(true["ids"])
            for field,n in board.FLOOR.items():
                has=len(true["ids"])>=n
                can=len(pred["ids"])>=n
                counts=ranges[field]
                counts.update(ref=int(has),output=int(can),both=int(has and can))
                if has and can:
                    delta=pred[field]-true[field]
                    errors[field].append(round(delta,7))
                    yes=criterion(field,true[field])
                    on=criterion(field,pred[field])
                    counts.update(inside=int(abs(delta)<=board.RADIUS),same=int(same),agreed=int(yes==on),
                                  agreeTrue=int(yes and on),agreeFalse=int(not yes and not on),
                                  extra=int(on and not yes),miss=int(yes and not on))
                elif has:
                    counts["missing"]+=1
            p="top"in pred
            a="top"in true
            clear=true.get("clear",False)
            strict=clear and pred.get("clear",False)
            ag.update(bothTen=int(len(true["ids"])==len(pred["ids"])==10),
                      both=int(a and p),sameTen=int(len(true["ids"])==10 and same),
                      same=int(same and a and p),missing=int(a and not p),
                      extra=int(p and not a),bothClear=int(strict),
                      clearRef=int(clear),clearRefOutput=int(clear and p))
            if a and p:
                label=true["top"][0]
                correct=label==pred["top"][0]
                ag.update(best=int(correct),top3=int(label in pred["top"]),sameBest=int(same and correct),
                          agreeClear=int(strict and correct),clearExact=int(strict and same and correct),
                          plan=int(clear and label in pred["accepted"]),
                          planSeveral=int(clear and label in pred["accepted"] and len(pred["accepted"])>1))
    for v in ranges.values():
        for k in ("inside","agreed","same","agreeTrue","agreeFalse","extra","miss","missing"):
            v[k]+=0
        if v["ref"]!=v["both"]+v["missing"] or v["both"]!=v["agreed"]+v["extra"]+v["miss"]:
            raise ValueError("range population mismatch")
    for k in ("best","top3","sameBest","agreeClear","clearExact","plan","planSeveral"):
        ag[k]+=0
    return dict(answer,agreement=dict(ag),ranges={k:dict(v)for k,v in ranges.items()},errors=errors)


def path(mode,key):
    return OUT/TAG/mode/(key+".json")


def signature(mode,key,rev):
    return dict(version=rev,mode=mode,key=key,source=file_hash(board.path(mode,key,"labels")),
                video=file_hash(board.path(mode,key,"video")))


def read(mode,key,rev):
    d=load(path(mode,key))
    if d["signature"]!=signature(mode,key,rev):
        raise ValueError("different frame stream")
    return d["results"]


def compare(r,obs):
    reference=summarize(r)
    out={k:paired(r,obs[k])for k in board.ARMS}
    for k,v in out.items():
        s=v["agreement"]
        if (s["both"]+s["missing"]!=reference["counts"]["ranked"] or
                s["both"]+s["extra"]!=v["counts"]["ranked"] or s["clearRef"]!=reference["counts"]["clear"]):
            raise ValueError(f"wrong populations {k}")
        for metric in board.FLOOR:
            q=v["ranges"][metric]
            if q["ref"]!=reference["counts"][metric] or q["both"]!=len(v["errors"][metric]):
                raise ValueError("different spread samples")
    if out["SX"]["counts"]["positions"]>reference["counts"]["positions"]:
        raise ValueError("more matched field players than present")
    # On ten outfielders with the same membership, supplying all reference inputs
    # must reproduce the geometric result even though the track numbers differ.
    if out["SX"]["agreement"]["sameBest"]!=out["SX"]["agreement"]["same"]:
        raise ValueError("same ground locations changed ranking")
    return out


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--mode",action="append",choices=board.app.MODES)
    cli.add_argument("--split",action="append",choices=src.SPLITS)
    opt=cli.parse_args()
    rev=revision()
    rv=board.revision()
    start=time.monotonic()
    for split in opt.split or src.SPLITS:
        with src.open_split(split,False)as (_,keys,_):
            for key in keys:
                for mode in opt.mode or board.app.MODES:
                    if not path(mode,key).exists():
                        r=board.read(mode,key,split,"labels",rv)["R"]
                        v=board.read(mode,key,split,"video",rv)
                        doc=compare(r,v)
                        save(path(mode,key),dict(signature=signature(mode,key,rev),results=doc))
                    q=read(mode,key,rev)
                    print(split,key,mode,q["V"]["counts"]["ranked"],q["V"]["agreement"]["both"],
                          round(time.monotonic()-start,1),flush=True)
    if revision()!=rev:
        raise ValueError("engine changed")


if __name__=="__main__":
    main()

