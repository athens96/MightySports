"""Score the 1 Hz diagnostic sample, intersecting application timestamps with real frame IDs."""
from __future__ import annotations
import numpy as np
from common import OUT,HERE,STUDIO,load,save,guard,rates,summarize
import aerial_run as base
import aerial_reference as ref
import aerial_cells as cells
import aerial_frames as source
import score_video as full
import cell_metrics as metrics

TAG="aerial-resolved"
NAMES=("app",*cells.MODES)


def app_at(meta):
    stream=load(base.output(meta))
    base.verify(stream,meta,base.revision())
    output,idx=full.prepare(stream,base.filename(meta))
    actual=idx[3::6]
    if not np.array_equal(source.indices(meta)[1],actual):
        raise ValueError("different sample clock")
    return {i:metrics.standard(row,meta["width"],meta["height"])for i,row in zip(actual,output[3::6],strict=True)}


def group(results):
    def count(k):
        return sum(int(v[k])for v in results)
    active=sum(q["reference"] and q["ball"]for q in results)
    return dict(samples=len(results),**{k:summarize([q[k]for q in results])for k in ("player","half")},
        ball=rates(count("first"),active,count("reference")),within12=count("near"),
        allBalls=count("ball"),any=count("any"),unmarked=count("ball")-active,candidates=count("candidates"))


def pair(rows,a,b):
    kinds=("ids","halfIds")
    by_player={}
    for k in kinds:
        x,y=({(q["i"],j) for q in rows for j in q[v][k]}for v in (a,b))
        by_player[k]=dict(both=len(x&y),first=len(x-y),second=len(y-x))
    prior={q["i"]for q in rows if q[a]["first"]}
    current={q["i"]for q in rows if q[b]["first"]}
    return dict(**by_player,ball=dict(both=len(prior&current),first=len(prior-current),second=len(current-prior)))


def document(meta,refs,app,measurements,names=NAMES):
    rows=[]
    idx=[m["i"]for m in measurements]
    if list(app)!=idx or len(idx)!=source.SECONDS:
        raise ValueError("timing mismatch")
    for item in measurements:
        i=item["i"]
        inputs=dict(app=app[i],**{k:item[k]for k in names if k!="app"})
        box=refs[i]
        row={k:metrics.evaluate(inputs[k],box)for k in names}
        rows.append(dict(i=i,**row))
    scores={k:group([r[k]for r in rows])for k in names}
    for name in ("player","half","ball"):
        assert len({s[name]["ref"]for s in scores.values()})==1
    pairs={f"{x}_{y}":pair(rows,x,y) for j,x in enumerate(names)for y in names[j+1:]}
    return dict(key=meta["seq"],camera=meta["camera"],split=meta["split"],scores=scores,pairs=pairs)


def score(row,rev):
    p=load(cells.destination(row))
    cells.check(p,row,rev)
    boxes,_=ref.matrices(row)
    return document(row,boxes,app_at(row),p["frames"])


def main():
    guard(TAG,[HERE/k for k in ("score_cells.py","cell_metrics.py","aerial_cells.py","aerial_frames.py",
          "aerial_reference.py","AERIAL_CELLS.md","score_video.py","score_aerial.py","matchers.py")]+[STUDIO/"tools/court_audit.py"])
    rev=cells.signature()
    for meta in source.source_list():
        q=score(meta,rev)
        save(OUT/TAG/(q["key"]+".json"),q)
        print(q["key"],{k:(v["player"]["tp"],v["half"]["tp"],v["ball"]["tp"])for k,v in q["scores"].items()},flush=True)


if __name__=="__main__":
    main()

