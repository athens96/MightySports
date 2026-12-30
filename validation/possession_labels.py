"""Read only PL-NBA event fields. No captions or outcome hints from file names."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import json
import re
import zipfile

from common import CACHE, HERE, OUT, guard, load, save
import probook_box as box
import probook_ledger as ledger
from probook_source import books, checked, need, pin

TAG = "possession-labels"
CODES = {"MAV":"DAL", "DNF":"DEN", "WSH":"WAS"}
SHOTS = {"2ptShot":2,"3ptShot":3,"Layup":2,"Dunk":2,"PutBack":2,"Putback":2,"FreeThrow":1}
PASSES = {"PassBall","HandOff","InboundPass"}
RESULTS = {"made":True, "missed":False}


def version():
    return guard(TAG, [HERE/f for f in ("PROBOOKS_PAIR.md", "possession_labels.py",
                                         "probook_source.py","probook_box.py","probook_ledger.py")])


def key_video(name, games):
    date, home, away = name.split("_")
    expected = (CODES.get(home,home), CODES.get(away,away))
    options = []
    for k,m in games.items():
        if (m["home"],m["away"])!=expected:
            continue
        delta = (datetime.strptime(date,"%Y%m%d")-datetime.strptime(m["local"],"%Y%m%d")).days
        if delta in (0,1):
            options.append((k,delta))
    need(len(options)==1,("fixture options",name,options))
    game, days = options[0]
    return game, days, (home,away) != expected


def basic(name):
    return box.norm(re.sub(r"\s+(?:JR|SR|II|III|IV)\.?\s*$","",name,flags=re.I))


def lookup(roster):
    exact, short = defaultdict(set), defaultdict(set)
    for label in roster:
        exact[box.norm(label)].add(label)
        short[basic(label)].add(label)

    def resolve(name):
        if not box.norm(name):
            return "unknown", None
        for typ,pool in (("direct",exact.get(box.norm(name))),("suffix",short.get(basic(name)))):
            if pool:
                if len(pool)==1:
                    return typ, next(iter(pool))
                return "ties", None
        return "unknown", None

    return resolve


def ticks(v):
    need(isinstance(v,str) and re.fullmatch(r"\d\d:\d\d",v),"possession clock")
    seconds, frame = map(int,v.split(":"))
    return seconds*60+frame if frame < 60 else None


def read_zip():
    [(src, record)] = pin("ballpos").items()
    groups = defaultdict(lambda: defaultdict(list))
    with zipfile.ZipFile(checked(src,record)) as z:
        names = z.namelist()
        need(len(set(names))==len(names), "duplicate zip member")
        for item in z.infolist():
            if item.is_dir():
                continue
            name = item.filename
            base, folder, path = name.split("/")
            need(base=="PL-NBA-JSON" and path.endswith(".json") and item.file_size<1_000_000, "event member")
            q = json.loads(z.read(item))
            vid = q["video_id"]
            need(folder in (vid+"_label", vid+"_lable"), "clip label directory")
            need(vid.split("_")[1:]==[q["home_team"],q["away_team"]],"team code")
            match = re.match(r"poss_(\d+)_",q["possession_id"])
            need(match and path.split("_")[0]==match[1], "possession order")
            index = int(match[1])
            need(index>0, ("numbered possession",vid,index))
            groups[vid][index].append(q["events"])
    need(len(groups)==32, "published files")
    return groups


def read_actions(actions, resolve, counts):
    seq = []
    prev = -1
    for j,e in enumerate(actions,1):
        need(e["event_id"]=="ev_"+str(j),"event order")
        typ,who = resolve(e["player"])
        counts[typ] += 1
        label, result = e["event_label"], e["result"]
        start, stop = (ticks(e["timestamp_video"][k]) for k in ("start","end"))
        valid = start is not None and stop is not None
        if not valid:
            counts["invalid"] += 1
        else:
            counts["back"] += int(start < prev)
            counts["reversed"] += int(stop < start)
            counts["zero"] += int(stop == start)
            prev = start
        if label in PASSES:
            counts[label] += 1
            counts["passSuccess"] += int(result=="success")
        if label in SHOTS:
            prefix = "fg" if SHOTS[label]>1 else "ft"
            counts[prefix] += 1
            counts[prefix+"Names"] += int(who is not None)
            counts[prefix+"Result"] += int(result in RESULTS)
            counts[prefix+"Made"] += int(result=="made")
        if label == "nan":
            counts["blank"] += 1
        seq.append(dict(act=label, result=result, who=who, start=start, end=stop))
    counts["events"] += len(seq)
    return seq


def read_game(vid, events, names):
    identify = lookup(names)
    counts = Counter(clips=0, gaps=max(events)-len(events), repeated=0, tiedClips=0, empty=0, back=0, direct=0,
                     suffix=0, ties=0, unknown=0, reversed=0, invalid=0, zero=0, blank=0)
    need(min(events)==1,"first possession")
    clips = []
    for idx, files in sorted(events.items()):
        counts["repeated"] += int(len(files)>1)
        counts["tiedClips"] += len(files) if len(files)>1 else 0
        for actions in files:
            counts["clips"] += 1
            counts["empty"] += int(not actions)
            clips.append(dict(index=idx, order=len(clips), tied=len(files)>1,
                              actions=read_actions(actions,identify,counts)))
    need(sum(counts[k] for k in ("direct","suffix","ties","unknown"))==counts["events"],"lookup accounting")
    return dict(video=vid, clips=clips, counts=counts)


def run():
    games = books()
    # Retain only the list of players who appeared in the game for name resolution.
    rosters = {k:v["final"]["names"] for k,v in ledger.read().items()}
    out = {}
    for label, items in read_zip().items():
        key, delta, alias = key_video(label,games)
        need(key not in out,"duplicate game")
        value = read_game(label,items,rosters[key])
        value["counts"].update(offset=delta, clubAlias=int(alias))
        out[key] = value
    need(set(out)==set(games),"fixture coverage")
    totals = box.sum_fields(v["counts"] for v in out.values())
    need((totals["clips"],totals["events"])==(6408,31964),"archive count")
    save(CACHE/TAG/"events.json",dict(impl=version(), book=ledger.revision(), data=out))
    save(OUT/TAG/"summary.json",totals)
    print(totals)


def read():
    record = load(CACHE/TAG/"events.json")
    need(record["impl"]==version() and record["book"]==ledger.revision(),"action guard")
    return record["data"]


if __name__ == "__main__":
    run()
