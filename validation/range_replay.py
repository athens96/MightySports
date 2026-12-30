"""Replay each native pitch feed with only the contact distance held fixed. No event annotations."""
from __future__ import annotations

from time import monotonic
import numpy as np

from common import HERE, CACHE, OUT, SOCCER, file_hash, guard, load, save
from feeds import BASE
from football.possession import contact_radius
import playback
from pass_grid import Trace

TAG="fixed-radius"
RATES=(25,10,5)
RADII=(.55,.85,1.15,1.55)
KEYS=("J03WMX","J03WN1","J03WPY","M1","M2","M3")


def version():
    if [contact_radius(hz)for hz in RATES]!=[.55,.85,1.55]:
        raise ValueError("contact radius changed")
    return guard(TAG,[HERE/v for v in ("range_replay.py","RANGE_TEST.md","metrica12.py","feeds.py",
                  "pass_grid.py","playback.py")]+[SOCCER/"tools/coordinate_match.py",*sorted((SOCCER/"src/football").glob("*.py"))])


def folder(key,hz):
    return CACHE/TAG/f"{key}-{hz}.npz"


def file(key,hz):
    return OUT/TAG/f"{key}-{hz}.json"


def signature(key,hz,rev):
    return dict(program=rev,meta=file_hash(BASE/(key+".json")),coordinates=file_hash(BASE/(key+".npz")),
                original=file_hash(playback.path(key,hz,False)))


def run(key,hz,rev,impl):
    start=monotonic()
    sig=signature(key,hz,rev)
    meta=load(BASE/(key+".json"))
    t,half,_=playback.selected(meta,hz,False)
    pos={float(v):i for i,v in enumerate(t)}
    if len(pos)!=len(t):
        raise ValueError("nonunique time")
    engines=[Trace(hz,r)for r in RADII]
    owners=np.zeros((len(engines),len(t)),dtype="<i2")
    contacts=np.zeros_like(owners)
    native=RADII.index(contact_radius(hz))
    for j,frame in enumerate(playback.observations(meta,hz,False)):
        if t[j]!=frame["t"] or half[j]!=frame["scene"]:
            raise ValueError("different clock")
        prior=None
        for i,(radius,engine)in enumerate(zip(RADII,engines,strict=True)):
            who=playback.identified(frame["p"],frame["b"][4:]or None,radius,.25)
            if (prior is not None and prior!=who)or(i==native and frame["owner"]!=who):
                raise ValueError("different players at the same coordinate")
            prior=who
            owners[i,j]=0 if who is None else who
            engine.step(dict(frame,owner=who))
    original=load(playback.path(key,hz,False))
    if (original["version"]["impl"]!=impl or original["counts"]["frames"]!=len(t)
            or original["counts"]["owner"]!=engines[native].owners
            or original["events"]!=[dict(e,id=f"v{j}")for j,e in enumerate(engines[native].events)]):
        raise ValueError("native prediction drift")
    streams=[]
    for i,engine in enumerate(engines):
        q=engine.payload()
        for scene,moment,actor,known in q.pop("contacts"):
            j=pos[moment]
            if (contacts[i,j]or owners[i,j]!=actor or half[j]!=scene
                    or not 0<known-moment<=1.55/hz+1.e-7):
                raise ValueError("contact drift")
            contacts[i,j]=actor
        if engine.frames!=len(t) or engine.owners!=np.count_nonzero(owners[i]):
            raise ValueError("missing observations")
        streams.append(dict(q,radius=RADII[i],contacts=int(np.count_nonzero(contacts[i]))))
    path=folder(key,hz)
    path.parent.mkdir(parents=True,exist_ok=True)
    partial=path.with_suffix(".temp")
    with partial.open("wb")as stream:
        np.savez_compressed(stream,owners=owners,contacts=contacts,t=t,period=half)
    partial.replace(path)
    if sig!=signature(key,hz,rev):
        raise ValueError("inputs changed")
    doc=dict(key=key,rate=hz,revision=sig,native=native,digest=file_hash(path),results=streams)
    save(file(key,hz),doc)
    print(key,hz,len(t),[len(q["passes"])for q in streams],round(monotonic()-start,2),flush=True)


def checked(key,hz,rev):
    data=load(file(key,hz))
    if ((data["key"],data["rate"],data["revision"])!=(key,hz,signature(key,hz,rev))or
            data["digest"]!=file_hash(folder(key,hz))or tuple(r["radius"]for r in data["results"])!=RADII):
        raise ValueError("different replay")
    return data


def main():
    rev=version()
    impl=playback.versions()
    for key in KEYS:
        for hz in RATES:
            if not file(key,hz).is_file():
                run(key,hz,rev,impl)
            checked(key,hz,rev)


if __name__=="__main__":
    main()

