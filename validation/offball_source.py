"""Validation labels only. No output from the app is used to define a run."""
from __future__ import annotations

from collections import Counter, defaultdict
import csv
from itertools import pairwise
import math

import numpy as np

from feeds import BASE, SKILL, index
import reference
import score_combinations as combos

TYPES = ("run_ahead_of_the_ball", "behind", "support", "coming_short", "dropping_off",
         "cross_receiver", "pulling_wide", "pulling_half_space", "overlap", "underlap")
EPS = 1e-6
LINK = "associated_player_possession_event_id"


def require(cond, message):
    if not cond:
        raise ValueError(message)


def attack(meta, q):
    return meta["directions"][q["scene"] - 1] * (1 if q["side"] == "H" else -1)


def normalize(raw, pitch, sign):
    if raw is None:
        return None
    x, y = raw
    return 52.5 + x * sign * 105 / pitch[0], 34 - y * sign * 68 / pitch[1]


def position(p, field):
    return combos.point(p[field.format("x")], p[field.format("y")])


def inside(p):
    return bool(p is not None and 0 <= p[0] <= 105 and 0 <= p[1] <= 68)


def rawfile(meta):
    return SKILL / (meta["key"] + "_dynamic_events.csv")


def linked(r, p):
    return all(r[a] == p[b] for a, b in [
        (LINK, "event_id"), ("team_id", "team_id"), ("period", "period"),
        ("player_in_possession_id", "player_id"),
        ("associated_player_possession_frame_start", "frame_start")])


def run_summary(raw, players, tags, sides):
    labels = {k: Counter(moves=0, targeted=0, received=0, active=0, same=0,
                         linked=0, caught=0, prior=0, after=0) for k in TYPES}
    candidates = defaultdict(list)
    for r in raw:
        p = players[r[LINK]]
        require(linked(r, p), "run linked to a different possession")
        k = r["event_subtype"]
        start, stop = int(r["frame_start"]), int(r["frame_end"])
        sent = reference.yes(r["targeted"])
        caught = reference.yes(r["received"])
        require(0 <= start <= stop and sent is not None and caught is not None and (not caught or sent),
                "unknown run target or duration")
        side, actor = sides[r["team_id"]], tags[r["player_id"]]
        require(actor != tags[p["player_id"]], "run on own possession")
        c = labels[k]
        c.update(moves=1, targeted=int(sent), received=int(caught))
        if p["end_type"] != "pass":
            require(not sent, "targeted without delivery")
            continue
        at = int(p["frame_end"])
        same = p["player_targeted_id"] == r["player_id"]
        if not start <= at <= stop:
            if sent:
                c["prior" if stop < at else "after"] += 1
            continue
        c.update(active=1, same=int(same))
        if sent and same:
            c.update(linked=1, caught=int(caught))
            candidates[r[LINK]].append(dict(start=start / 10, end=stop / 10, kind=k, caught=caught,
                                            actor=actor, side=side))
    return labels, candidates


def records(meta):
    refs, n = combos.skill(meta)
    tags = index(meta["players"])
    aliases = reference.skill(meta)["summary"]["aliases"]
    for new, old in aliases.items():
        tags[new] = tags[old]
    players, runs, seen = {}, [], set()
    with rawfile(meta).open(encoding="utf-8-sig", newline="") as f:
        for q in csv.DictReader(f):
            if q["event_type"] not in ("player_possession", "off_ball_run"):
                continue
            require(q["event_id"] not in seen and q["match_id"] == meta["key"], "duplicate row or wrong game")
            seen.add(q["event_id"])
            if q["event_type"] == "player_possession":
                players[q["event_id"]] = q
            else:
                runs.append(q)
    counts, mapped = run_summary(runs, players, tags, meta["sides"])
    attempts = {}
    scope = Counter(total=0, named=0, unknown=0, unique=0, ambiguous=0, without=0,
                    same=0, before=0, after=0, movements=0, complete=0)
    for key, p in players.items():
        if p["end_type"] != "pass":
            continue
        side = meta["sides"][p["team_id"]]
        to = tags[p["player_targeted_id"]] if p["player_targeted_id"] else None
        sender = tags[p["player_id"]]
        picks = mapped[key]
        actors = {sender, to} - {None}
        require(all(meta["players"][i-1]["side"] == side for i in actors) and
                all(q["actor"] == to and q["side"] == side for q in picks), "crossed identities")
        scope.update(total=1)
        if to is None:
            scope.update(unknown=1)
            continue
        scope.update(named=1)
        run = picks[0] if len(picks) == 1 else None
        scope["unique" if run else "ambiguous" if picks else "without"] += 1
        ref = dict(id=key, scene=int(p["period"]), side=side, track=sender, other=to,
                   start=int(p["frame_start"]) / 10, outcome=p["pass_outcome"], run=run,
                   **{"from": int(p["frame_end"]) / 10})
        require(attack(meta, ref) == {"left_to_right": 1, "right_to_left": -1}[p["attacking_side"]],
                "unknown orientation")
        attempts[key] = ref
    for k, out in (("same", "same"), ("prior", "before"), ("after", "after"), ("moves", "movements")):
        scope[out] = sum(q[k] for q in counts.values())
    ids = {k for k, p in attempts.items() if p["outcome"] == "successful"}
    require(len(ids) == n, "successful pass count changed")
    scope["complete"] = len(refs)
    for r in refs:
        p = attempts[r["id"]]
        require(r["id"] in ids and all(p[k] == r[k] for k in ("track", "other", "from", "scene", "side")),
                "unmatched event")
        r["run"] = p["run"]
    return players, refs, list(attempts.values()), counts, scope


class Positions:
    def __init__(self, meta):
        self.meta = meta
        with np.load(BASE / (meta["key"] + ".npz"), allow_pickle=False) as d:
            self.t = d["t"]
            self.xy = d["xy"].astype(float)
            self.half = d["period"]
            self.seen = d["seen"]
        require((np.diff(self.t) > 0).all(), "clock is not strictly increasing")
        self.idx = {round(t * 10): i for i, t in enumerate(self.t)}
        require(len(self.idx) == len(self.t), "duplicate clock")
        self.rivals = {s: [i for i, p in enumerate(meta["players"], 1) if p["side"] != s] for s in ("A", "H")}

    def at(self, r, stamp):
        i = self.idx[round(stamp * 10)]
        require(self.half[i] == r["scene"] and abs(self.t[i] - stamp) < EPS, "wrong period or time")
        return i

    def player(self, r, stamp, actor):
        xy = self.xy[self.at(r, stamp), actor]
        return tuple(xy) if np.isfinite(xy).all() else None

    def rich(self, r, entry):
        actor = r["other"]
        sign = attack(self.meta, r)
        start = self.player(r, r["from"], actor)
        end = self.player(r, r["t"], actor)
        i = self.at(r, r["from"])
        j = self.at(r, r["t"])
        recorded = bool(self.seen[i, actor] and self.seen[j, actor])
        coordinate = Counter()
        for name, position_at in (("pass", start), ("reception", end)):
            label = normalize(position(entry, "player_targeted_{}_" + name), self.meta["pitch"], sign)
            coordinate.update(expected=1)
            if label is not None and position_at is not None:
                coordinate.update(both=1, close=int(math.dist(label, position_at) < .02))
        move = motion(start, end, sign, self.xy[j, self.rivals[r["side"]]])
        return dict(move=move, direct=recorded, coordinates=coordinate)


def motion(start, end, sign, rivals):
    if not inside(start) or not inside(end):
        return None
    other = [p for p in rivals if inside(p)]
    gain = None
    if 10 <= len(other) <= 11:
        gap = min(math.dist(end, p) for p in other)
        saved = min(math.dist(start, p) for p in other)
        gain = dict(gap=gap, saved=saved, gain=gap-saved)
    return dict(start=start, end=end, metres=math.dist(start, end), forward=(end[0]-start[0])*sign, space=gain)


def flow_length(a, b):
    return math.dist(a, b) if a is not None and b is not None else math.inf


def ahead(a, b, sign):
    return (b[0] - a[0])*sign if a is not None and b is not None else -math.inf


def quick(a, b):
    return (b["previous"] == a["id"] and a["side"] == b["side"] and a["scene"] == b["scene"] and
            a["other"] == b["track"] and len({a["track"], b["track"], b["other"]}) == 3 and
            -EPS <= b["from"] - a["t"] <= 1.8 + EPS and b["t"] - a["from"] <= 5 + EPS)


def thirds(pos, refs):
    onward = {q["previous"]: q for q in refs if q["previous"] is not None}
    for a, b in pairwise(refs):
        if not quick(a, b):
            continue
        sign = attack(pos.meta, b)
        recipient = b["other"]
        initial = pos.player(a, a["from"], recipient)
        sending = pos.player(b, b["from"], recipient)
        final = pos.player(b, b["t"], recipient)
        aa = pos.player(a, a["from"], a["track"])
        ab = pos.player(a, a["t"], a["other"])
        ba = pos.player(b, b["from"], b["track"])
        known = all(q is not None for q in (initial, sending, final, aa, ab, ba))
        geometry = (known and flow_length(aa, ab) <= 30 + EPS and ahead(ba, final, sign) >= 4 - EPS and
                    ahead(initial, sending, sign) >= 1.5 - EPS and ahead(initial, final, sign) >= 3 - EPS)
        run = b["run"]
        tagged = bool(run and run["caught"] and run["start"] < b["from"])
        c = onward.get(b["id"])
        follows = bool(c and c["scene"] == b["scene"] and c["side"] == b["side"] and
                       c["track"] == recipient and -EPS <= c["from"] - b["t"] <= 2 + EPS and
                       ahead(pos.player(c, c["from"], recipient),
                             pos.player(c, c["t"], c["other"]), sign) >= 4 - EPS)
        yield dict(first=a["id"], last=b["id"], tagged=tagged, geometry=bool(geometry),
                   known=known, onward=follows)

