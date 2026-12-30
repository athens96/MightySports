"""Replay tactical decisions at pass confirmation only, with and without the known direction."""
from __future__ import annotations

from itertools import groupby
import json
import subprocess
import tempfile
import time

from common import HERE,CACHE,SOCCER,OUT,guard,load,save,file_hash
from fifa_extract import require
from feeds import BASE,games
import endpoint_labels as fixtures
import playback

TAG="pass-cues"
SUMMARY=OUT/TAG/"observations.json"
CHECKED=("keeper","direct","switch","wing","escape","backThree","tiki")
VIEWS=("seen","known")


def version():
    return guard(TAG,[HERE/n for n in ("DELIVERY_BOARD.md","delivery_board.py","delivery_board.mjs",
        "playback.py","feeds.py","endpoint_labels.py","common.py")]+list((SOCCER/"web").glob("*.mjs")))


def roster():
    return [*fixtures.SAMPLE,*fixtures.REREAD,*[k for k in games()if k.isdigit()]]


def population(key):
    if key in fixtures.SAMPLE:return "metrica"
    if key in fixtures.REREAD:return "elastic"
    require(key.isdigit(),"tracking series")
    return "skill"


def trials(key):
    for rate in (10,5):
        for visible in ([True,False]if population(key)=="skill"else[False]):
            yield f"{population(key)}-{rate}-"+("seen"if visible else"all"),rate,visible


def signature(key,tag,rate,visible,pipeline,code):
    return dict(key=key,tag=tag,code=code,pipeline=pipeline,xy=file_hash(BASE/(key+".npz")),
           game=file_hash(BASE/(key+".json")),series=file_hash(playback.path(key,rate,visible)))


def path(key,tag):return CACHE/TAG/tag/(key+".json")


def sample(key,tag,rate,visible,pipeline,code):
    meta=load(BASE/(key+".json"))
    original=load(playback.path(key,rate,visible))
    stamp=signature(key,tag,rate,visible,pipeline,code)
    expected=dict(impl=pipeline,inputs=stamp["game"],runner=file_hash(HERE/"playback.py"),desk=file_hash(HERE/"desk.mjs"))
    require(original["version"]==expected,"unmodified app")
    require((original["key"],original["rate"],original["visible"])==(key,rate,visible),"same streams")
    return meta,original,stamp


def judge(data):
    with tempfile.TemporaryFile(dir=CACHE)as handle:
        handle.write(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf8"))
        handle.seek(0)
        return json.loads(subprocess.check_output(["node",str(HERE/"delivery_board.mjs"),str(SOCCER/"web")],
                         stdin=handle,timeout=480))


def validate(q,raw):
    ids=[e["id"]for e in raw["events"]if e["type"]=="pass"]
    require([e["id"]for e in q["answers"]]==ids and len(set(ids))==len(ids),"one decision per delivered pass")
    names=set(q["names"])
    require(len(names)==18 and set(CHECKED)<=names,"known styles")
    for r in q["answers"]:
        require(r["sign"]in (-1,1)and r["known"]["direction"]==r["sign"],"direction")
        for view in VIEWS:
            p=r[view]
            require(p["direction"]in (-1,0,1)and set(p["best"])<=set(p["eligible"])<=names,"ranked styles")
            require(p["top"]in ((3,4)if p["best"]else(0,)),"decision score")
            require((not p["alone"]or r["route"])and set(p["alone"])<=set(CHECKED),"single pass")
            for field,flags in (("conditions","eligible"),("separate","alone")):
                criteria=p[field]
                require(not criteria or set(criteria)==set(CHECKED),"complete criterion masks")
                for k,c in criteria.items():
                    require(len(c)==4 and set(c)<=set("10-")and
                          ((k in p[flags])==(c.startswith("11")and c.count("1")>=3)),"qualification mask")
    return q


def read(key,tag,rate,visible,pipeline,code):
    meta,original,stamp=sample(key,tag,rate,visible,pipeline,code)
    doc=load(path(key,tag))
    require(doc["stamp"]==stamp,"same stream")
    return meta,original,validate(doc,original)


def compute(key,tag,rate,visible,pipeline,code):
    meta,original,stamp=sample(key,tag,rate,visible,pipeline,code)
    target=path(key,tag)
    if target.exists():return read(key,tag,rate,visible,pipeline,code)[-1]
    size=checks=0
    menu=None
    outcomes=[]
    for scene,block in groupby(playback.observations(meta,rate,visible),lambda r:r["scene"]):
        packet=playback.record(meta,rate,list(block),[x for x in original["events"]if x["scene"]==scene])
        size+=len(packet["frames"])
        doc=judge(packet)
        del packet
        require(menu is None or menu==doc["names"],"same styles")
        menu=doc["names"]
        require(doc["checks"]==(len(doc["answers"])+24)//25,"prefix checks")
        outcomes.extend(doc["answers"])
        checks+=doc["checks"]
    require(size==original["counts"]["frames"],"all frames")
    doc=validate(dict(stamp=stamp,names=menu,checks=checks,answers=outcomes),original)
    save(target,doc)
    return doc


def main():
    start=time.monotonic()
    pipeline=playback.versions()
    code=version()
    rows=[]
    for key in roster():
        for tag,rate,visible in trials(key):
            q=compute(key,tag,rate,visible,pipeline,code)
            rows.append(dict(key=key,tag=tag,count=len(q["answers"]),checks=q["checks"],digest=file_hash(path(key,tag))))
            print(key,tag,len(rows),len(q["answers"]),q["checks"],round(time.monotonic()-start,2),flush=True)
    require(len(rows)==92 and code==version()and pipeline==playback.versions(),"complete replays")
    save(SUMMARY,dict(code=code,app=pipeline,outputs=rows))


if __name__=="__main__":main()

