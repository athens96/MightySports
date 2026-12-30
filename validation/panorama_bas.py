"""Audit the full-half SoccerTrack v2 ball action feeds separately from MOT clips."""
from __future__ import annotations

from collections import Counter, defaultdict
import re

from common import HERE, OUT, SOCCER, file_hash, guard, load, save
import fixture_events
import fixture_run
import panorama_media as m

TAG = "panorama-actions"
SIDES = ("left", "right")
CODES = {"PASS":"pass", "HIGH PASS":"pass", "CROSS":"pass", "FREE KICK":"free", "SHOT":"shot", "GOAL":"goal"}
ALL = tuple(CODES) + ("DRIVE", "HEADER", "THROW IN", "OUT", "BALL PLAYER BLOCK", "PLAYER SUCCESSFUL TACKLE")


def version():
    return guard(TAG, [HERE/k for k in ("PANORAMA_BAS.md", "panorama_bas.py", "fixture_app.mjs", "fixture_events.py",
                                         "fixture_run.py", "panorama_media.py")] + list((SOCCER/"web").glob("*.mjs")))


def frame_check(position, frame):
    nominal = 1 + (position + 20)//40
    tie = position%40 == 20
    if frame != nominal and not (tie and frame == nominal-1):
        raise ValueError("misaligned BAS frame")
    return ("late" if frame==nominal else "early") if tie else "regular"


def read_clock(row):
    match = re.fullmatch(r"([12]) - ([0-9]{1,2}):([0-5][0-9])", row["gameTime"])
    if not match or row["team"] not in SIDES or row["label"] not in ALL:
        raise ValueError("unexpected event")
    h, mm, ss = map(int, match.groups())
    position = int(row["position"])
    if position // 1000 != mm*60 + ss or position < 0 or ("player_id" in row and not row["player_id"].isdigit()):
        raise ValueError("time or player mismatch")
    return h, position


def stable(half, slot):
    return slot if half == 1 else 1-slot


def classify(rows):
    total, timing = Counter(), Counter()
    tags = Counter()
    issues = Counter()
    first, unique = [], []
    prev = (0, 0)
    identities = defaultdict(set)
    all_roles = defaultdict(set)
    out = []
    addresses = set()
    seen = set()
    for row in rows:
        half, ms = read_clock(row)
        kind, slot, who = row["label"], SIDES.index(row["team"]), row.get("player_id")
        total[kind]+=1
        timing[frame_check(ms, row["frame"])]+=1
        if (half, ms) < prev:
            raise ValueError("out-of-order BAS")
        prev = half, ms
        key = half, row["frame"]
        if key not in addresses:
            first.append(row)
            addresses.add(key)
        else:
            tags["extraAtFrame"]+=1
        exact = tuple(sorted(row.items()))
        if exact not in seen:
            unique.append(row)
            seen.add(exact)
        else:
            issues[kind]+=1
        if who:
            all_roles[half, who].add(slot)
            if kind!="OUT":
                identities[half, who].add(slot)
            else:
                out.append((half,who,slot))
        else:
            tags["anonymous"]+=1
        if kind in CODES:
            tags["used"]+=1
            tags["person"]+=int(bool(who))
    if any(len(s)!=1 for s in identities.values()):
        raise ValueError("ambiguous actor direction")
    teams = {half:{p:next(iter(v)) for (h,p),v in identities.items() if h==half} for half in (1,2)}
    both = set(teams[1]) & set(teams[2])
    switched = sum(teams[1][p]!=teams[2][p] for p in both)
    if len(both)<5 or len(both)!=switched:
        raise ValueError("period side change unverified")
    tags.update(rows=len(rows), distinct=len(unique), frames=len(first), conflicts=sum(len(s)>1 for s in all_roles.values()),
                outMismatch=sum(who in teams[h] and teams[h][who]!=s for h,who,s in out),
                outAlone=sum(who not in teams[h] for h,who,_ in out),
                labels=len(all_roles), seenBoth=len(both), swapped=switched)
    return dict(tags=dict(tags), labels=dict(total), timing=dict(timing), duplicate=dict(issues)), first, unique


def outcome(score):
    return "D" if score[0]==score[1] else "H" if score[0]>score[1] else "A"


def audit(key, rows, engine, flip=True):
    record = fixture_events.Record([0,1], ["전반 왼쪽", "전반 오른쪽"])
    expected = Counter()
    people = Counter()
    for row in rows:
        h,ms = read_clock(row)
        pid = row.get("player_id")
        raw = SIDES.index(row["team"])
        team = stable(h,raw) if flip else raw
        name = "P"+pid if pid else ""
        record.set(h,ms/1000,team,pid,name)
        if row["label"] not in CODES:
            continue
        kind = CODES[row["label"]]
        record.record(kind)
        # Independently count raw left-first and right-first occurrences by period.
        club = "H" if ((row["team"]=="left") == (not flip or h==1)) else "A"
        expected[h,club,kind]+=1
        if pid:
            people[club,name,kind]+=1
    counters = fixture_run.result(record,key,engine)
    if people != record.players:
        raise ValueError("actor counts changed")
    for h in (1,2):
        score = [sum(expected[p,s,"goal"] for p in range(1,h+1)) for s in "HA"]
        if counters["periods"][str(h)]!=score:
            raise ValueError("incorrect score")
    if counters["winner"]!=outcome(counters["known"]):
        raise ValueError("outcome")
    by_type = {k:counters["totals"][k] for k in sorted(set(CODES.values()))}
    for k,v in by_type.items():
        if [expected[1,s,k]+expected[2,s,k] for s in "HA"]!=v:
            raise ValueError("team totals")
    return dict(teams=by_type, half=counters["periods"]["1"], score=counters["known"], winner=counters["winner"],
                csv=counters["checks"]["csv"], grouped=counters["checks"]["grouped"],
                players=len(record.affiliations), checkpoints=counters["checks"]["clock"])


def source(key):
    return m.BAS/"bas"/key/(key+"_12_class_events.json")


def compare(key, engine):
    raw = load(source(key))
    if (raw["fps"]!=25 or raw["match_id"]!=key or
            raw["clock"]!="ms from the first frame of the half's released video"):
        raise ValueError("BAS timeline")
    original = raw["actions"]
    labels, first, unique = classify(original)
    main = audit(key,original,engine)
    no_swap = audit(key,original,engine,False)
    collapsed = audit(key,first,engine)
    no_copy = audit(key,unique,engine)
    if main["csv"]!=labels["tags"]["used"] or main["grouped"]!=labels["tags"]["person"]:
        raise ValueError("incomplete record")
    return dict(key=key, hash=file_hash(source(key)), main=main, noSwap=no_swap, first=collapsed,
                unique=no_copy, **labels)


def main():
    rev = version()
    m.verify("panorama",15)
    with fixture_run.engine()as engine:
        for k in m.GAMES:
            d = compare(k,engine)
            save(OUT/TAG/(k+".json"),dict(version=rev,**d))
            print(k,d["tags"]["used"],d["main"]["score"],d["noSwap"]["score"],d["tags"]["conflicts"])
    if version()!=rev:
        raise ValueError("engine changed")


if __name__=="__main__":
    main()

