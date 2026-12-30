"""Half-second view and team assignment. No post-clip alignment is used for the early setting."""
from __future__ import annotations

import argparse
from pathlib import Path
import time

from common import HERE, OUT, CACHE, guard, file_hash, load, save
from camera_video import src, ref, app, match, board, risk, options, image, require
import camera_video as calibration

TAG = "spacing-input"
METRICS = ("depth","width")
ARMS = ("app","fallback")
ORDERS = ("early","audit")
STEPS = tuple(sorted(i for i in calibration.COMMON
                    if calibration.INDICES["standard"][i]==calibration.INDICES["detail"][i]))
require(len(STEPS)==60 and all(calibration.INDICES["standard"][k]==j/2 for j,k in enumerate(STEPS)),
        "same half-second sampling")


def parameters():
    return guard(TAG,[Path(__file__),HERE/"BROADCAST_ALERTS.md",HERE/"camera_video.py",
        HERE/"gs_board.py",HERE/"gs_match.py",HERE/"camera_risk.py",HERE/"gs_source.py"])


def path(mode,key):
    return CACHE/TAG/mode/(key+".json")


def identity(key,part,mode,method,device):
    return dict(method=method,work=calibration.signature(mode,key,part,calibration.version(),device))


def choice(side,row):
    candidates = [p for p in row.candidates if p[1]==side and p[2]=="player"]
    return max(candidates,key=lambda p:(p[5]-p[3])*(p[6]-p[4]),default=None)


def identified(row):
    if row.observed["state"]!="play":
        return "-"
    chosen = [choice(k,row) for k in ("H","A")]
    if any(p is None for p in chosen):
        return "-"
    owners = {a["id"]:a["side"] for a in row.athletes}
    by_track = {p[0]:owners[who] for who,p in row.pairs.items()}
    lookup = [by_track.get(p[0]) for p in chosen]
    if lookup==["left","right"]:
        return "H"
    if lookup==["right","left"]:
        return "A"
    return "x"


def attempts(snapshots):
    audit = ""
    step = None
    for i,observed in enumerate(snapshots[:10]):
        found = identified(observed)
        audit += found
        if found in ("H","A"):
            step = i
            break
    return dict(trace=audit,attempts=len(audit)-audit.count("-"),at=step,
                early=audit[-1] if step is not None else None)


def condition(fields):
    n = len(fields["ids"])
    return [n,*[float(fields[k]) if n>=board.FLOOR[k] else None for k in METRICS]]


def compact(rows):
    require(len(rows)==len(STEPS) and all(len(z)==2 for z in rows),"two sides per tick")
    return [[condition(team) for team in pair] for pair in rows]


def observations(key,part,mode,game,feed,surfaces,labels,evaluate):
    hz = app.MODES[mode]
    aligned = match.align(game,feed)
    at = [i for i,t in enumerate(aligned) if t.number in STEPS]
    rows = [aligned[i]for i in at]
    require(tuple(v.number for v in rows)==STEPS,"same raw frame at same time")
    link = attempts(rows)
    roles,votes = match.directions(aligned)
    for end in (1,4,9,11,30):
        early = attempts(rows[:end])
        require(early["trace"]==link["trace"][:end],"future label used")
    serial = [int(r.observed["scene"]) for r in rows]
    raw = compact([labels[i]for i in at])
    pred = {}
    for arm in ARMS:
        adjusted = (rows if arm=="app" else
            [calibration.adjust(f,surfaces[f.number]["gate"],"fallback") for f in rows])
        batch = [board.condition(f,{"left":"H"},hz,"V") for f in adjusted]
        pred[arm] = compact(evaluate("spacing-"+mode+"-"+arm+"-"+key,batch))
    return dict(key=key,part=part,game=str(game["meta"]["game_id"]),mode=mode,reference=raw,
                scenes=serial,views=pred,orientation=dict(**link,audit=roles["left"],votes=votes))


def validate(v,mode,key,part):
    require((v["key"],v["mode"],v["part"])==(key,mode,part),"saved clip details")
    c = v["orientation"]
    trace = c["trace"]
    require(set(trace)<=set("-xHA") and 1<=len(trace)<=10 and set(trace[:-1])<=set("-x"),
            "limited enquiries")
    if c["at"] is None:
        require(len(trace)==10 and trace[-1] in "-x" and c["early"] is None,"failed lookup")
    else:
        require(c["early"]==trace[-1] in "HA" and c["at"]==len(trace)-1,"onset")
    require(c["audit"] in ("H","A") and c["attempts"]==len(trace)-trace.count("-"),"lookup count")
    require(set(v["views"])==set(ARMS) and len(v["scenes"])==len(STEPS),"temporal coverage")
    for s in [v["reference"],*v["views"].values()]:
        require(len(s)==len(STEPS),"wrong sequence length")
        for sides in s:
            require(len(sides)==2,"two opposing teams")
            for n,x,y in sides:
                require(n>=0 and (x is None)==(n<5) and (y is None)==(n<4),"visibility floor")
    return v



def read(key,part,mode,method,device):
    entry = load(path(mode,key))
    require(entry["version"]==identity(key,part,mode,method,device),"unchanged observations")
    return validate(entry["content"],mode,key,part)


def run(parts,device,only):
    method = parameters()
    selected = set()
    threshold = risk.chosen(device)
    forest = risk.reader(device)
    rev,net,prior = ref.version(),app.version(),board.revision()
    iv,ov = image.version(),options.version()
    started = time.monotonic()
    with board.engine() as evaluate:
        for part in parts:
            kind = "film-"+part
            specs = (forest,device,image.signature(kind,device,iv),ov)
            for key in image.pieces(kind):
                if only and key not in only:
                    continue
                selected.add(key)
                state = {}
                same = None
                for mode in app.MODES:
                    dest = path(mode,key)
                    if not dest.exists():
                        sig = identity(key,part,mode,method,device)
                        if not state:
                            original = app.read("standard",key,part,net)
                            state = dict(game=ref.read(key,part,rev),standard=original,
                              surfaces=calibration.calibrations(key,part,original,specs,threshold))
                        feed = state["standard"] if mode=="standard" else app.read(mode,key,part,net)
                        if mode=="detail":
                            require(match.same_inputs(feed,state["standard"])==calibration.COMMON,"same input images")
                        labels = board.read(mode,key,part,"labels",prior)["R"]
                        item = observations(key,part,mode,state["game"],feed,state["surfaces"],labels,evaluate)
                        save(dest,dict(version=sig,content=validate(item,mode,key,part)))
                    value = read(key,part,mode,method,device)
                    if same is not None:
                        require(same==value["reference"],"identical team reference over both rates")
                    same = value["reference"]
                print(part,len(selected),key,round(time.monotonic()-started,2),flush=True)
    require(method==parameters() and (not only or selected==set(only)),"complete requested sample")
    if not only and set(parts)==set(src.SPLITS):
        require(len(selected)==164,"all clips present")
        hashes = {mode:{k:file_hash(path(mode,k))for k in sorted(selected)}for mode in app.MODES}
        save(OUT/TAG/"all.json",dict(implementation=method,device=device,hashes=hashes))


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--device",choices=("cpu","mps"),default="mps")
    parser.add_argument("--split",choices=src.SPLITS,action="append")
    parser.add_argument("--only",nargs="+")
    args = parser.parse_args()
    run(args.split or ("test","valid","train"),args.device,args.only)

