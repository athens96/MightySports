"""SkillCorner event comparisons. Does not import application output."""
from __future__ import annotations

from collections import Counter, defaultdict
import csv
from itertools import pairwise
import math

from feeds import SKILL, index
import score_combinations as combos
import reference

SCALE = {q+"_pressure": i for i, q in enumerate(("no", "low", "medium", "high", "very_high"))}
WIDE = {"wide_left": 1, "wide_right": -1}


def direction(y, width):
    return 0 if abs(y) <= width / 6 else (1 if y > 0 else -1)


def wide_flags(start, finish, width):
    lateral = WIDE.get(start["channel_end"], 0) * WIDE.get(finish["channel_start"], 0)
    if not start["y_end"] or not finish["y_start"]:
        return dict(wing=(lateral == 1, None), switch=(lateral == -1, None))
    y, z = float(start["y_end"]), float(finish["y_start"])
    moved = direction(y, width) * direction(z, width)
    return dict(wing=(lateral == 1, moved == 1), switch=(lateral == -1, moved == -1 and abs(y-z) >= 28))


def single(p, start, finish, width):
    before, after = start["overall_pressure_end"], finish["overall_pressure_start"]
    if before and after:
        a, z = SCALE[before], SCALE[after]
        escape = a >= 3 and z <= 1, a - z >= 2
    else:
        escape = None, None
    gk = start["player_position"] == "GK"
    own = p["b"][0] <= 0 if p["b"] is not None else None
    short = gk and start["third_end"] == "defensive_third" and own
    direct = None, None
    if p["a"] and p["b"]:
        dx = p["b"][0] - p["a"][0]
        direct = math.dist(p["a"], p["b"]) >= 25 and dx >= 20, dx >= 32
    return dict(**wide_flags(start, finish, width), escape=escape, keeper=(short, gk), direct=direct)


def givego(first, second):
    return (first["id"] == second["previous"] and first["track"] != first["other"]
            and first["side"] == second["side"] and first["scene"] == second["scene"]
            and first["other"] == second["track"] and first["track"] == second["other"]
            and second["from"] + combos.EPS >= first["t"])


def tags(meta):
    source = reference.skill(meta)
    seq, successful = combos.skill(meta)
    players = index(meta["players"])
    for old, new in source["summary"]["aliases"].items():
        players[old] = players[new]
    possession = source["possession"]
    control = {r["id"]: r for r in possession}
    holders = {}
    actions = []
    runs = []
    with (SKILL / (meta["key"] + "_dynamic_events.csv")).open(encoding="utf-8-sig", newline="") as stream:
        for q in csv.DictReader(stream):
            kind = q["event_type"]
            if kind == "player_possession":
                holders[q["event_id"]] = q
                for end in ("start", "end"):
                    if not q["x_"+end]:
                        continue
                    x = float(q["x_"+end])
                    if ((q["third_"+end] == "defensive_third" and x >= 0) or
                            (q["third_"+end] == "attacking_third" and x <= 0)):
                        raise ValueError("event coordinates must face the attacking goal")
            if kind == "off_ball_run" and reference.yes(q["give_and_go"]):
                runs.append(q)
            if kind == "on_ball_engagement":
                actions.append(q)
    if list(holders) != [r["id"] for r in possession] or len(holders) != len(possession):
        raise ValueError("possession ordering")
    following = {p["id"]: q["id"] for p, q in pairwise(possession)}
    primary = defaultdict(set)
    alternate = defaultdict(set)
    missing = {"primary": defaultdict(set), "alternate": defaultdict(set)}
    measured = Counter(holders=len(holders), successful=successful, arrivals=len(seq),
                       attempts=sum(reference.yes(p["initiate_give_and_go"]) is True for p in holders.values()),
                       runs=len(runs))
    if measured["successful"] < measured["arrivals"]:
        raise ValueError("extra arrivals")
    started = set()
    for p in seq:
        a = holders[p["id"]]
        z = holders[following[p["id"]]]
        if (int(a["frame_end"]) != round(p["from"]*10) or int(z["frame_start"]) != round(p["t"]*10)
                or players[z["player_id"]] != p["other"] or players[a["player_id"]] != p["track"]):
            raise ValueError("misaligned pass")
        for kind, (yes, alternative) in single(p, a, z, meta["pitch"][1]).items():
            if yes is None:
                missing["primary"][kind].add((p["id"],))
            if alternative is None:
                missing["alternate"][kind].add((p["id"],))
            if yes:
                primary[kind].add((p["id"],))
            if alternative:
                alternate[kind].add((p["id"],))
        if reference.yes(a["initiate_give_and_go"]):
            started.add(p["id"])
    for first, second in pairwise(seq):
        if givego(first, second):
            chain = first["id"], second["id"]
            alternate["giveGo"].add(chain)
            if first["id"] in started:
                primary["giveGo"].add(chain)
    for kind, items, _ in combos.windows(seq):
        if kind != "four":
            continue
        pieces = [seq[n] for n in items]
        chain = tuple(p["id"] for p in pieces)
        alternate["tiki"].add(chain)
        if not all(p["a"] and p["b"] for p in pieces):
            missing["primary"]["tiki"].add(chain)
            continue
        if len({pieces[0]["track"], *(p["other"] for p in pieces)}) >= 3 and all(
                math.dist(p["a"], p["b"]) <= 18 for p in pieces):
            primary["tiki"].add(chain)
    measured.update(firstPass=len(started), completed=len(primary["giveGo"]), unknownPressure=len(missing["primary"]["escape"]),
                    unknownDistance=len(missing["primary"]["direct"]),
                    returns=len(alternate["giveGo"]))
    # The run and the initiation flags are reference evidence. A return requires
    # two actual matched transfers. Do not promote a flagged run to a return.
    engagements = defaultdict(list)
    for q in actions:
        key = q["associated_player_possession_event_id"]
        carrier = control[key]
        side = meta["sides"][q["team_id"]]
        track = players[q["player_id"]]
        target = players[q["player_in_possession_id"]]
        start, end = int(q["frame_start"]), int(q["frame_end"])
        if ((target, int(q["period"])) != (carrier["track"], carrier["scene"]) or side == carrier["side"]
                or meta["players"][track-1]["side"] != side or start > end):
            raise ValueError("incorrect pressure identity")
        engagements[key].append((q["event_subtype"], start, end, track))
    for kind in ("counterpress", "high"):
        for bucket, broad in ((primary, False), (alternate, True)):
            records = []
            for key, segments in engagements.items():
                if kind == "counterpress":
                    sub = [q for q in segments if broad or q[0] == "counter_press"]
                else:
                    sub = [q for q in segments if q[0] == "pressing" and
                           (broad or holders[key]["third_start"] == "defensive_third")]
                if not sub:
                    continue
                h = control[key]
                records.append(dict(key=key, scene=h["scene"], side={"H": "A", "A": "H"}[h["side"]],
                                    carrier=h["track"], actions=[q[1:] for q in sub]))
            bucket[kind] = records
    return dict(seq=seq, primary=primary, alternate=alternate, missing=missing,
                counts=dict(measured), hash=source["summary"]["hash"])

