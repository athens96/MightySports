"""Generate app pass calls and tactical cards using only observed broadcast coordinates."""
from __future__ import annotations

import json
import subprocess
import tempfile
import time

from common import CACHE,HERE,OUT,SOCCER,file_hash,guard,load,save
from playback import record,versions,identified
from pass_grid import R10,R5,Trace
from pass_motion import Motion
import euro_replay as feed


TAG="clasico-replay"
FOLDER=CACHE/TAG
KEYS=("2841","3442")
METHODS={
    "ten":(10,R10,0),"five":(5,R5,0),"wide":(10,R5,0),
    "tight":(5,R10,0),"odd":(5,R5,1),"long":(10,R5,0),
}


def run_cards(frames,events,rate,title,direction):
    doc=record(dict(title=title,directions=[direction,direction]),rate,frames,events)
    with tempfile.TemporaryFile(dir=CACHE)as stream:
        stream.write(json.dumps(doc,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode())
        stream.seek(0)
        result=json.loads(subprocess.check_output(["node",str(HERE/"combinations.mjs"),str(SOCCER/"web")],
                                                 stdin=stream,timeout=300))
    return result


def starting_side(frames):
    """Only positions already on the initial frame. The return rule is direction-free."""
    where={s:[p[7]for p in frames[0]["p"]if p[1]==s]for s in feed.SIDES}
    if not all(where.values()):
        return 1
    return 1 if sum(where["H"])/len(where["H"])<sum(where["A"])/len(where["A"])else -1


def stream(title,half,clean,name):
    hz,radius,offset=METHODS[name]
    log=Motion("long") if name=="long"else Trace(hz,radius)
    frames=[]
    for row in feed.frames(clean,half,10,"id"):
        if round(row["t"]*10)%(10//hz)!=offset:
            continue
        row["owner"]=identified(row["p"],row["b"][4:]or None,radius,.25)
        frames.append(row)
        if name=="long":
            log.push(row)
        else:
            log.step(row)
    if name=="long":
        log.finish()
    events=[dict(r,id=f"{half}-{i}")for i,r in enumerate(log.events)]
    for event in events:
        if event["scene"]!=half or not event["from"]<event["t"]<event["known"]:
            raise ValueError("invalid availability time")
    cards=run_cards(frames,events,hz,title,starting_side(frames))
    if len({e["id"]for e in events})!=len(events):
        raise ValueError("reused ID")
    return dict(frames=len(frames),owners=log.owners,contacts=log.contacts,
         ball=sum(bool(f["b"])for f in frames),events=events,cards=cards)


def capture(key,sig):
    folder=feed.HOME/"matches"/key
    detail=load(folder/"match_data.json")
    data=load(folder/"structured_data.json")
    people=feed.roster(key,detail)
    title=" – ".join(detail[k+"_team"]["short_name"]for k in ("home","away"))
    result=dict(game=key,title=title,signature=sig,halves=[])
    for half in (1,2):
        source=[f for f in data if f["period"]==half]
        clean,_,_,_,quality=feed.parse_half(source,half,detail,people)
        by={}
        for name in METHODS:
            readings=stream(title,half,clean,name)
            print(key,half,name,len(readings["events"]),len(readings["cards"]),flush=True)
            by[name]=readings
        result["halves"].append(dict(half=half,frames=quality["frames"],methods=by))
    return result


def main():
    start=time.monotonic()
    engine=versions()
    code=guard(TAG,[HERE/k for k in ("clasico_replay.py","CLASICO.md","euro_replay.py","cover_points.py",
                "pass_grid.py","pass_motion.py","playback.py","combinations.mjs")])
    for key in KEYS:
        sig=feed.signature(key,code,engine)
        dest=FOLDER/(key+".json")
        summary=OUT/TAG/(key+".json")
        if summary.exists():
            info=load(summary)
            if info["signature"]!=sig or info["sha256"]!=file_hash(dest):
                raise ValueError("stale control")
            continue
        data=capture(key,sig)
        save(dest,data)
        save(summary,dict(signature=sig,sha256=file_hash(dest)))
        print("completed",key,round(time.monotonic()-start,1),flush=True)


if __name__=="__main__":
    main()

