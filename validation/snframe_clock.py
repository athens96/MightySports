"""Audit common clocks across public action sheets, photographs, and selected GSR clips."""
from __future__ import annotations

from bisect import bisect_left,bisect_right
from collections import Counter,defaultdict
from urllib.parse import quote

from common import HERE,OUT,RAW,guard,load,save,file_hash
from camera_inventory import require
from fetch import is_valid
import snframe_index as reference
import gs_reference as gs
import gs_overlap
import gs_source as src

TAG="spatial-clock-index"
LIST=OUT/"snclock-inputs.json"
REPORT=OUT/TAG/"report.json"
WINDOWS=(0,40,200,1000)


def version():
    return guard(TAG,[HERE/f for f in ("SPATIAL_CLOCK.md","snframe_clock.py","snframe_index.py","gs_overlap.py",
       "gs_reference.py","gs_source.py","common.py")])


def fingerprint(ver):
    return dict(code=ver,ref=gs.version(),labels=reference.version(),manifest=file_hash(LIST),
                v3=file_hash(reference.LIST),movies=[src.ids(k)["digest"]for k in src.SPLITS])


def inputs():
    manifest=load(LIST)
    require(len(manifest)==500 and sum(q["size"]for q in manifest.values())==21852091,"public v2 labels")
    for k,r in sorted(manifest.items()):
        f=RAW/k
        require((RAW/"snclock").resolve()in f.resolve().parents and len(k.split("/"))==5 and
            k.startswith("snclock/")and f.name=="Labels-v2.json"and r["size"]<1_000_000 and
            r["url"]==reference.ORIGIN+quote(k[8:])and is_valid(f,r["size"],r["digest"]),"source file")
        o=load(f)
        require(k=="snclock/"+o["UrlLocal"]+"Labels-v2.json","exact match id")
        yield o["UrlLocal"].removesuffix("/"),o["annotations"]


def dataset():
    events=defaultdict(list)
    fixtures={}
    n=0
    for i,(game,group)in enumerate(inputs()):
        require(game not in fixtures and group,"one sheet per match")
        fixtures[game]=i
        for row in group:
            half=int(row["gameTime"][0])
            ms=int(row["position"])
            require(half in (1,2)and isinstance(row["label"],str)and row["label"],"valid v2 record")
            events[half,ms,row["label"]].append(i)
            n+=1
    require(n==110458 and len(events)==109367,"full clock populations")
    return fixtures,events


def stills(fixtures,events):
    result=defaultdict(Counter)
    distinct=set()
    games=set()
    for f,q in reference.inputs():
        i=fixtures[q["GameMetadata"]["UrlLocal"]]
        games.add(i)
        for kind in reference.KINDS:
            for record in q[kind].values():
                m=record["imageMetadata"]
                k=m["half"],m["position"],m["label"]
                values=events.get(k,[])
                owners=set(values)
                distinct.add((i,k))
                result[kind].update(n=1,same=int(i in owners),multiple=int(len(owners)>1),more=int(values.count(i)>1),
                    other=int((i+1)%len(fixtures)in owners))
    require(len(games)==400 and sum(x["same"]for x in result.values())==33986,"all clock matches")
    return {name:dict(q)for name,q in result.items()},len(distinct)


def subsets(events,info):
    index=defaultdict(list)
    for (half,ms,tag),games in events.items():
        for g in games:index[half,tag].append((ms,g))
    for x in index.values():x.sort()
    data=[]
    for name,samples in sorted(info.items()):
        for width in WINDOWS:
            c=Counter()
            common=Counter()
            for half,ms,tag in samples:
                times=index.get((half,tag),[])
                a=bisect_left(times,(ms-width,-1))
                b=bisect_right(times,(ms+width,500))
                pool={j for _,j in times[a:b]}
                c.update(n=1,matched=int(bool(pool)),unique=int(len(pool)==1),multiple=int(len(pool)>1),
                     possibilities=len(pool))
                common.update(pool)
            data.append(dict(source=name[0],game=name[1],window=width,best=max(common.values(),default=0),**c))
    return data


def clips(version):
    items=defaultdict(list)
    seen=set()
    for part in src.SPLITS:
        for key in gs_overlap.targets(part):
            q=gs.read(key,part,version)["meta"]
            require(key not in seen and q["name"]==key,"same clips")
            seen.add(key)
            items[part,q["game_id"]].append((int(q["game_time_start"][0]),int(q["action_position"]),q["action_class"]))
    require(len(items)==len(set(i for _,i in items))==9 and len(seen)==164,"same disclosed clips")
    return items


def read():
    r=load(REPORT)
    require(r["signature"]==fingerprint(version()),"clock analysis unchanged")
    return r


def run():
    if not REPORT.exists():
        sig=fingerprint(version())
        fixtures,events=dataset()
        photos,distinct=stills(fixtures,events)
        rows=subsets(events,clips(sig["ref"]))
        require(sig==fingerprint(version()),"label manifests unchanged")
        save(REPORT,dict(signature=sig,games=len(fixtures),events=sum(map(len,events.values())),
           timestamps=len(events),photos=photos,distinct=distinct,rows=rows))
    d=read()
    print(d["distinct"],d["photos"])
    for z in WINDOWS:
        s=[q for q in d["rows"]if q["window"]==z]
        print(z,sum(x["n"]for x in s),sum(x["matched"]for x in s),sum(x["unique"]for x in s),max(x["best"]for x in s))


if __name__=="__main__":run()

