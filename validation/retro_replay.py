"""Pass 2017 and 2021 through both the app's reader and an independent event ledger.

The information used here was obtained free of charge from and is copyrighted by Retrosheet.  Interested parties may contact Retrosheet at "www.retrosheet.org".
"""
from __future__ import annotations

from collections import Counter
import time
from common import HERE, BASEBALL, OUT, CACHE, guard, file_hash, load, save
import retro_source as src
import retro_game as game
import retro_ledger as ledger

TAG="retro-book"


def version():
    return dict(target=src.signature(),engine=guard(TAG,[HERE/k for k in (
                "RETRO_PLAY.md","retro_archive.mjs","retro_game.py","retro_ledger.py","retro_replay.py")]+
                [BASEBALL.parent/"scripts/kbo_convert.py",*(BASEBALL/"public").glob("*.mjs")]))


def origin(year,rev):
    return dict(version=rev,year=year,archive=file_hash(src.input_path(year)))


def run(year,rev,parse):
    entries=ledger.almanac(year)
    ref=origin(year,rev)
    start=time.monotonic()
    manifest={}
    results={mode:Counter() for mode in game.MODES}
    for i,(g,plays,counts) in enumerate(src.slate(year),1):
        name=g["gid"]
        path=CACHE/TAG/(name+".json")
        if not path.exists():
            b=entries[name]
            row=ledger.values_and_flags(g,plays,b,counts)
            for mode in game.MODES:
                r=game.evaluate(g,plays,b,parse,mode)
                row[mode]=r
                if r["status"]=="ok":
                    f=r["card"]
                    src.require(f["pitches"]==counts["pitches"]==r["pitches"],"pitch count changed")
                    src.require(f["row"]==len(plays) if mode=="play" else f["row"]==row["flags"]["appearances"])
                    src.require(f["active"]==row["ledger"]["plays"]["pa"],"at bat")
            save(path,dict(origin=ref,result=row))
        else:
            data=load(path)
            src.require(data["origin"]==ref and data["result"]["gid"]==name,"stale game")
            row=data["result"]
        for mode in game.MODES:
            results[mode][row[mode]["status"]]+=1
        manifest[name]=file_hash(path)
        if i%250==0:
            print(year,i,round(time.monotonic()-start,2),dict(results["turn"]),flush=True)
    src.require(set(manifest)==set(entries))
    save(OUT/TAG/(str(year)+".json"),dict(origin=ref,files=manifest))
    print(year,len(entries),results,flush=True)


def read(year):
    manifest=load(OUT/TAG/(str(year)+".json"))
    ref=origin(year,version())
    src.require(ref==manifest["origin"] and set(manifest["files"])==set(src.fixtures(year)))
    for name,digest in manifest["files"].items():
        path=CACHE/TAG/(name+".json")
        src.require(file_hash(path)==digest,"game file changed")
        item=load(path)
        src.require(item["origin"]==ref and item["result"]["gid"]==name)
        yield item["result"]


if __name__=="__main__":
    rev=version()
    with game.reader() as parse:
        for year in src.YEARS:
            run(year,rev,parse)
