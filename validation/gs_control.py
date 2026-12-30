"""Oracle and blank controls, never eligible as product metrics. Do not persist oracle images or calls."""
from __future__ import annotations

import argparse

from common import OUT,HERE,file_hash,guard,save,load
import gs_match as matcher
import gs_source as source
import gs_reference as ref
import gs_score as scorer
import gs_seconds as sec

TAG="gamestate-controls"


def revision():
    return guard(TAG,[HERE/k for k in ("gs_control.py","gs_score.py","gs_seconds.py","gs_match.py",
                                       "gs_reference.py","gs_source.py","stability.py")])


def pointframe(game,index,tick,blank=False):
    row=game["rows"][index]
    out=dict(state="off" if blank else "play",map=not blank,p=[],b=[],scene=0,t=tick)
    # Keep even duplicate visual boxes in the assay. Multiple annotated balls
    # are never scored against a fabricated choice of the closest ball.
    for label in [] if blank else row["objects"]:
        x,y,w,h=[v/matcher.SCALE for v in label["box"]]
        if label["role"]=="ball":
            out["b"]=[x+w/2,y+h/2,.98,"joint"]
        if label["role"] not in matcher.PLAYERS:
            continue
        side="H" if label["side"]=="left" else "A"
        out["p"].append([label["id"],side,"player" if label["role"]=="player" else "keeper",
                        x,y,x+w,y+h,*(label["point"]or[])])
    return [index,game["frames"][index],"control",out]


def measure(game,blank):
    runs={mode:dict(rows=[pointframe(game,k,t,blank)for k,t in source.ticks(hz)],events=[])
          for mode,hz in scorer.product.MODES.items()}
    result={}
    for mode,run in runs.items():
        hz=scorer.product.MODES[mode]
        film=matcher.align(game,run)
        lookup,_=matcher.directions(film)
        doc=scorer.evaluate(film,lookup,hz)[0]
        c=doc["counts"]
        expected=0 if blank else c["actors"]
        if c["linked"]!=expected or c["ident"]!=expected or c["ballHit"]!=(0 if blank else c["ball"]):
            raise ValueError(("spatial self test",game["clip"],mode,blank))
        if c["within2"]!=(0 if blank else c["pitch"]) or c["side2"]>c["within2"]:
            raise ValueError(("pitch self test",game["clip"],mode,blank))
        motion=sec.trace(film,c,hz)["motion"]
        for val in motion.values():
            v=val["counts"]
            if v["stable"]>v["mapped"] or v["mapped"]>(0 if blank else v["players"]):
                raise ValueError(("motion self test",game["clip"],mode,blank))
        # A different reference ID on identical screen boxes could be chosen by
        # the frame assignment. The full identity matrix still has a perfect solution.
        result[mode]=dict(actors=c["actors"],pitch=c["pitch"],ball=c["ball"],any5=c["any5Ref"],
            any8=c["any8Ref"],both5=c["both5Ref"],withBall=c["withBallRef"],samples=c["samples"],
            sideTies=expected-c["team"],through={sec:val["counts"]for sec,val in motion.items()})
    return result


def control(game):
    a=measure(game,False)
    b=measure(game,True)
    for mode in a:
        keys=("actors","pitch","ball","any5","any8","both5","withBall","samples")
        if any(a[mode][k]!=b[mode][k] for k in keys) or a[mode]["sideTies"] or b[mode]["sideTies"]:
            raise ValueError(("blank comparator",game["clip"],mode))
        for span,w in a[mode]["through"].items():
            v=b[mode]["through"][span]
            if (not w["stable"]==w["players"]==w["mapped"]==w["motion1"] or w["five"]!=w["fiveRef"]
                    or w["joint"]!=w["jointRef"] or w["ball"]!=w["ballRef"]
                    or v["mapped"] or v["stable"] or v["five"] or v["joint"] or v["ball"]
                    or any(w[k]!=v[k]for k in ("players","frames","fiveRef","ballRef","jointRef"))):
                raise ValueError(("control disagreement",game["clip"],mode,span))
            a[mode]["through"][span]={k:w[k] for k in ("players","frames","fiveRef","ballRef","jointRef")}
    return a


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--split",action="append",choices=source.SPLITS)
    opt=cli.parse_args()
    ver,rv=revision(),ref.version()
    for split in opt.split or source.SPLITS:
        with source.open_split(split,False) as (_,clips,_digest):
            for key in clips:
                f=OUT/TAG/(key+".json")
                sig=dict(rev=ver,ref=file_hash(ref.path(key)),clip=key,subset=split)
                if not f.exists():
                    rows=control(ref.read(key,split,rv))
                    save(f,dict(signature=sig,reference=rows))
                data=load(f)
                if data["signature"]!=sig:
                    raise ValueError("different controls")
                print(split,key,*(v["both5"]for v in data["reference"].values()),flush=True)
    if revision()!=ver or ref.version()!=rv:
        raise RuntimeError("invalid source")


if __name__=="__main__":
    main()

