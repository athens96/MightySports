"""Refit older width rules excluding the held-out observer and both tennis players."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import re
import numpy as np

from common import OUT, HERE, guard, load, save, file_hash
import hawk_compare as c
import hawk_geometry as g
import hawk_trace as h

TAG="hawk-overlap"
TASKS=("service","target")
MODES=("earlier","otherWriter","otherPlayers","neither")
INNER=np.arange(10,41)/20
OUTER=np.arange(42,79)/20
RADIUS=np.arange(8,63)/20
ORIGINAL=dict(service="calibrated",target="adjusted")


def version():
    return guard(TAG,[HERE/file for file in ("hawk_overlap.py","COURT_REPEAT.md","COURT_RULES.md",
          "hawk_geometry.py","hawk_compare.py","slam_index.py")])


def path(key):
    return OUT/TAG/(key+".json")


@dataclass(frozen=True)
class Identity:
    year:str
    writer:str
    players:frozenset


def identity(ref,records):
    info=ref["reference"]
    season,_,sex=ref["edition"]
    actors=frozenset((sex,info[q+"_id"])for q in ("winner","loser"))
    label=records[ref["chart"]]["Charted by"].strip().casefold()
    if (len(actors)!=2 or any(not k[1] for k in actors)or not re.fullmatch("[a-z0-9 ]+",label)):
        raise ValueError("unknown repeat identifiers")
    return Identity(season,label,actors)


def allowed(a,b,condition):
    if a.year not in g.TRAIN or b.year!=g.TEST or condition not in MODES:
        raise ValueError("future calibration")
    if condition in ("otherWriter","neither")and a.writer==b.writer:
        return False
    if condition in ("otherPlayers","neither")and a.players&b.players:
        return False
    return True


def options(z,y,classes):
    return {k:np.sort(z[y==k])for k in classes}


def votes(t):
    a,r=t["service"],t["rally"]
    shared=(a[:,7]>0)&(a[:,8]>0)
    width=options(abs(a[shared,5]),a[shared,8],(4,5,6))
    track=options(g.normalize(r[:,2],g.base(r)),r[:,-2],(1,2,3))
    cells={
        "support":np.array([len(v)for v in (*width.values(),*track.values())]),
        "wide":len(width[4])-np.searchsorted(width[4],OUTER,side="right"),
        "body":np.searchsorted(width[5],OUTER,side="right")[None,:]-np.searchsorted(width[5],INNER)[:,None],
        "near":np.searchsorted(width[6],INNER),
        "fore":len(track[1])-np.searchsorted(track[1],RADIUS,side="right"),
        "central":np.searchsorted(track[2],RADIUS,side="right")-np.searchsorted(track[2],-RADIUS),
        "back":np.searchsorted(track[3],-RADIUS)}
    return cells


def choose(blocks):
    if not blocks:
        raise ValueError("no admissible earlier matches")
    total={k:sum(b[k]for b in blocks)for k in blocks[0]}
    z=total["support"]
    if (z<=0).any():
        raise ValueError("incomplete width support")
    service=(total["wide"][None,:]/z[0]+total["body"]/z[1]+total["near"][:,None]/z[2])/3
    target=(total["fore"]/z[3]+total["central"]/z[4]+total["back"]/z[5])/3
    a,_,serve=c.select([(float(service[i,j]),abs(x-g.BODY)+abs(w-g.WIDE),[float(x),float(w)])
        for i,x in enumerate(INNER)for j,w in enumerate(OUTER)])
    b,_,center=c.select([(float(target[i]),abs(x-g.CENTER),float(x))for i,x in enumerate(RADIUS)])
    return dict(serve=serve,center=center,measures=[a,b],support=[int(sum(z[:3])),int(sum(z[3:]))])


def generate(actors,grid,test,full):
    if grid.keys()!={k for k,p in actors.items()if p.year in g.TRAIN}or test in grid:
        raise ValueError("invalid calibration pool")
    result={}
    target=actors[test]
    for condition in MODES:
        members=[k for k in grid if allowed(actors[k],target,condition)]
        cuts=choose([grid[k]for k in members])
        if condition=="earlier"and any(full[k]!=cuts[k]for k in ("serve","center","support")):
            raise ValueError("different width baseline")
        if condition=="earlier"and not np.allclose(cuts["measures"],full["measures"],atol=1.e-10,rtol=0):
            raise ValueError("different calibration rates")
        result[condition]=dict(cuts=cuts,n=len(members),writers=len({actors[k].writer for k in members}))
    return result


def grade(table,cuts):
    a,r=table["service"],table["rally"]
    mask=(a[:,7]>0)&(a[:,8]>0)
    court=r[:,-2]>0
    labels=dict(service=g.as_code(a[mask,8]-3),target=g.as_code(r[court,-2]))
    y=a[mask,5]
    q=g.normalize(r[court,2],g.base(r[court]))
    guesses={"fixed":dict(service=g.service(y,g.BODY,g.WIDE),target=g.sides(q,g.CENTER))}
    for mode in MODES:
        params=cuts[mode]["cuts"]
        guesses[mode]=dict(service=g.service(y,*params["serve"]),target=g.sides(q,params["center"]))
    out={}
    for task in TASKS:
        z=labels[task]
        first=guesses["earlier"][task]
        fixed=guesses["fixed"][task]
        out[task]={}
        for k,v in guesses.items():
            p=v[task]
            out[task][k]=dict(n=len(z),same=int((z==p).sum()),
                 vsFixed=int((z==p).sum()-(z==fixed).sum()),vsEarlier=int((z==p).sum()-(z==first).sum()),
                 changed=int((p!=first).sum()),gained=int(((p==z)&(first!=z)).sum()),
                 lost=int(((p!=z)&(first==z)).sum()),matrix=c.classify(z,p,3))
    return out


def signature(k,rev):
    return dict(revision=rev,settings=file_hash(c.FILE),match=file_hash(c.path(k)))


def checked(k,rev):
    d=load(path(k))
    if d["id"]!=k or signature(k,rev)!=d["signature"]:
        raise ValueError("stale player or observer test")
    return d


def main():
    data=c.sources()
    guide=h.ix.index()
    writers=h.ix.charted()[0]
    code,rev=c.version(),version()
    original=c.settings(data,code)
    digest=file_hash(c.FILE)
    entries={k:identity(h.ix.linked(d["tour"],guide),writers)for k,(d,extra)in data.items()if extra}
    grid={k:votes(g.match_table(*data[k]))for k,x in entries.items()if x.year in g.TRAIN}
    applied=[k for k,x in entries.items()if x.year==g.TEST]
    if len(grid)!=82 or len(applied)!=54:
        raise ValueError("wrong periods")
    people={p for k in grid for p in entries[k].players}
    clerks={entries[k].writer for k in grid}
    summary=Counter()
    for k in applied:
        tested=entries[k]
        known=c.checked(k,code,digest)
        cuts=generate(entries,grid,k,original["settings"])
        # No held-out stroke is read by the search above.
        results=grade(g.match_table(*data[k]),cuts)
        for task in TASKS:
            ref=known["tasks"][task]["all"]["methods"]
            for variant,stage in (("earlier",ORIGINAL[task]),("fixed","thirds"if task=="service"else"baseline")):
                if results[task][variant]["matrix"]!=ref[stage]["matrix"]:
                    raise ValueError("unexpected control result")
        repeat=dict(players=len(tested.players&people),writer=tested.writer in clerks)
        summary[tuple(repeat.values())]+=1
        d=dict(id=k,cuts=cuts,results=results,repeat=repeat,signature=signature(k,rev))
        if path(k).exists():
            if checked(k,rev)!=d:
                raise ValueError("different overlap result")
        else:
            save(path(k),d)
    print(len(grid),len(applied),len(people),len(clerks),summary)


if __name__=="__main__":
    main()

