"""Blind comparison of saved turnovers and on-ball approaches with SkillCorner.

The app uses a 2 s coaching goal and a maximum of two approaching defenders.
The provider covers all counter-press engagements within 3 s, including some
stationary duels. Compare both the narrower tag and general participation.
Do not present this overlap as a shared tactical definition.
"""
from __future__ import annotations

from collections import Counter
import csv
import math

import numpy as np

from common import CACHE, HERE, OUT, file_hash, load, save
from feeds import BASE, SKILL, games, index, source
from matchers import describe, grouped, pair, rate
from playback import path, versions
from reference import skill, yes
from score_coordinates import variant


def tag_rows(meta):
    key = meta["key"]
    truth = skill(meta)
    aliases = truth["summary"]["aliases"]
    tags = index(meta["players"])
    for old, main in aliases.items():
        tags[old] = tags[main]
    holders = {r["id"]: r for r in truth["possession"]}
    if len(holders) != len(truth["possession"]):
        raise ValueError("duplicate possession")
    engagements, starts, complete = [], [], []
    with (SKILL / f"{key}_dynamic_events.csv").open(encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            scene = int(r["period"])
            if r["event_type"] == "player_possession":
                h = holders[r["event_id"]]
                if yes(r["first_player_possession_in_team_possession"]) is True and h["begin"] in ("recovery", "pass_interception"):
                    starts.append(dict(h, t=h["start"]))
            if r["event_type"] != "on_ball_engagement":
                continue
            h = holders[r["associated_player_possession_event_id"]]
            side, target = meta["sides"][r["team_id"]], tags[r["player_in_possession_id"]]
            player = tags[r["player_id"]]
            if (h["track"], h["scene"]) != (target, scene) or h["side"] == side:
                raise ValueError(("carrier label mismatch", key, r["event_id"]))
            if meta["players"][player - 1]["side"] != side:
                raise ValueError("defender team")
            a, b = int(r["frame_start"]), int(r["frame_end"])
            if b < a:
                raise ValueError("reversed interval")
            engagements.append(dict(scene=scene, side=side, track=player, other=target, kind=r["event_subtype"],
                                    a=a, b=b, possession=h["id"]))
    if len({r["possession"] for r in engagements}) > len(holders):
        raise ValueError("invalid association")
    # Keep initial control events without an identifiable preceding opponent
    # in the primary denominator. A stricter comparison also checks the loser.
    prev = {}
    start_ids = {q["id"] for q in starts}
    for r in sorted(holders.values(), key=lambda x: (x["scene"], x["start"], x["end"], x["id"])):
        last = prev.get(r["scene"])
        if r["id"] in start_ids and last and r["side"] != last["side"] and 0 <= r["start"]-last["end"] <= 3.5+1e-6:
            complete.append(dict(r, t=r["start"], other=last["track"]))
        prev[r["scene"]] = r
    if len(start_ids) != len(starts) or len(engagements) != truth["summary"]["counts"]["on_ball_engagement"]:
        raise ValueError("missing event")
    return starts, complete, engagements


def visible(meta, engagements):
    with np.load(BASE / (meta["key"]+".npz"), allow_pickle=False) as raw:
        seen = raw["seen"]
        times = np.rint(raw["t"]*10).astype("int64")
        period = raw["period"]
    if not np.all(np.diff(times) > 0):
        raise ValueError("duplicate time")
    tally = Counter()
    for r in engagements:
        if r["kind"] != "counter_press":
            continue
        lo, end = np.searchsorted(times, [r["a"], r["b"] + 1])
        rows = seen[lo:end][period[lo:end] == r["scene"]]
        both = rows[:, r["track"]] & rows[:, r["other"]]
        both_ball = both & rows[:, 0]
        tally["anyFrame"] += int(len(rows) > 0)
        tally["both"] += int(both.any())
        tally["bothBall"] += int(both_ball.any())
        tally["n"] += 1
    return dict(tally)


def interval_hits(predicted, labels, pad=0, check_carrier=True):
    def cost(p, q):
        d = max(0, q["a"] - p["tick"], p["tick"] - q["b"])
        if d > pad:
            return math.inf
        # Break ties using the centre of the interval, without privileging long intervals.
        middle = abs((q["a"]+q["b"]) / 2 - p["tick"])
        return d + .0001 * middle / (1 + middle)
    fields = ("scene", "side", "track")
    if check_carrier:
        fields += ("other",)
    return grouped(predicted, labels, fields, cost)


def saved_changes(meta, hz, observed, revision):
    key = meta["key"]
    version = dict(impl=revision, inputs=file_hash(BASE / (key+".json")),
                   runner=file_hash(HERE / "playback.py"), desk=file_hash(HERE / "desk.mjs"))
    saved = load(path(key, hz, observed))
    if version != saved["version"]:
        raise ValueError("different coordinate runner")
    events = [r for r in saved["events"] if r["type"] == "turnover"]
    lookup = {r["id"]: r for r in events}
    tag = variant(meta, hz, observed)
    board = saved["board"] if hz == 10 else load(CACHE / "board5" / tag / f"{key}.json")
    rows = board["changes"]
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("duplicate change")
    calls = []
    for r in rows:
        e = lookup[r["id"]]
        if (r["t"], r["scene"], r["track"], r["other"]) != (e["t"], e["scene"], e["other"], e["track"]) or e["side"] == r["side"]:
            raise ValueError("transition disagrees with turnover")
        for role, mark in (("pressure", "arrival"), ("support", "support")):
            q = r[role]
            if not q:
                continue
            if (q["seconds"] < 0 or abs(q["at"] - r["t"] - q["seconds"]) > 1e-5 or
                    abs(q["at"]*10 - round(q["at"]*10)) > 1e-5):
                raise ValueError("invalid decision clock")
            if r["marks"][mark] != (q["seconds"] <= 2 + 1e-5):
                raise ValueError("unknown coaching target")
            player, carrier = q["id"], q["carrier"]["id"]
            if (meta["players"][player - 1]["side"] != r["side"]
                    or meta["players"][carrier - 1]["side"] != e["side"]):
                raise ValueError("incorrect player roles")
            calls.append(dict(scene=r["scene"], side=r["side"], track=player, other=carrier, role=role,
                              tick=round(q["at"]*10), resolved=r["status"] in ("regained", "retained"),
                              delay=q["seconds"], goal=r["marks"][mark], event=r["id"]))
    return events, rows, calls



def compare(meta, hz, observed, revision, starts, full, actions):
    events, changes, all_calls = saved_changes(meta, hz, observed, revision)
    context = [q for q in actions if q["kind"] == "counter_press"]
    calls = [r for r in all_calls if r["resolved"]]
    early = [r for r in calls if r["goal"]]
    by_team = pair(events, starts, fields=("scene", "side"), times=("t",))
    control = pair(events, starts, fields=("scene", "side", "track"), times=("t",))
    previous = pair(events, full, times=("t",))
    hits = {j for _, j in control}
    starts_by = {}
    for k in ("recovery", "pass_interception"):
        ids = [i for i, q in enumerate(starts) if q["begin"] == k]
        starts_by[k] = dict(tp=sum(i in hits for i in ids), ref=len(ids))
    control_set = {events[i]["id"] for i, _ in control}
    # Preserve a single matching when attributing primary contacts to player roles.
    primary = interval_hits(calls, actions)
    matched = {i for i, _ in primary}
    role_counts = {}
    for role in ("pressure", "support"):
        rows = [i for i, q in enumerate(calls) if q["role"] == role]
        role_counts[role] = dict(tp=sum(i in matched for i in rows), pred=len(rows))
    matched_type = Counter(actions[j]["kind"] for _, j in primary)
    addressed = [q for q in calls if q["event"] in control_set]
    result = dict(events=len(events), ledger=len(changes), resolved=sum(q["status"] in ("regained", "retained") for q in changes),
                  engagements=len(actions), newTeam=rate(events, starts, by_team), newPlayer=rate(events, starts, control),
                  priorPlayer=rate(events, full, previous), startType=starts_by,
                  allContacts=rate(all_calls, actions, interval_hits(all_calls, actions)),
                  exact=rate(calls, actions, primary),
                  nearby=rate(calls, actions, interval_hits(calls, actions, pad=3)),
                  defender=rate(calls, actions, interval_hits(calls, actions, check_carrier=False)),
                  early=rate(early, actions, interval_hits(early, actions)),
                  linked=rate(addressed, actions, interval_hits(addressed, actions)),
                  counter=rate(calls, context, interval_hits(calls, context)),
                  counterNear=rate(calls, context, interval_hits(calls, context, pad=3)),
                  byRole=role_counts, kinds=matched_type, callsPerLoss=len({q["event"] for q in calls}))
    if sum(r["tp"] for r in starts_by.values()) != result["newPlayer"]["tp"]:
        raise ValueError("turnover subtype coverage")
    return result


def main():
    revision = versions()
    for key in games():
        if source(key) != "skill":
            continue
        meta = load(BASE / (key+".json"))
        labels = tag_rows(meta)
        measures = visible(meta, labels[2])
        variants = {variant(meta, hz, flag): compare(meta, hz, flag, revision, *labels)
                    for hz in (10, 5) for flag in (True, False)}
        save(OUT / "defence" / f"{key}.json", dict(key=key, visible=measures, variants=variants))
        print(key, measures["n"], variants["skill-10-observed"]["exact"], flush=True)


if __name__ == "__main__":
    main()



def example_candidates(meta, revision):
    if meta["pitch"] != [105, 68]:
        return []
    starts, _, actions = tag_rows(meta)
    events, changes, all_calls = saved_changes(meta, 10, True, revision)
    calls = [r for r in all_calls if r["resolved"]]
    contact = {i: actions[j] for i, j in interval_hits(calls, actions)}
    initial = {events[i]["id"]: starts[j] for i, j in pair(events, starts, fields=("scene", "side", "track"), times=("t",))}
    output = []
    for q in changes:
        if not q.get("pressure") or q["id"] not in initial:
            continue
        inc = [(r, contact.get(i)) for i, r in enumerate(calls) if r["event"] == q["id"]]
        if not inc or not inc[0][1]:
            continue
        focus = inc[0][0]["tick"]/10
        loss = initial[q["id"]]
        def treatment(item):
            r, ref = item
            span = [ref["a"], ref["b"]] if ref else None
            return dict(player=r["track"], at=r["tick"]/10, carrier=r["other"],
                        gap=round(q[r["role"]]["gap"], 3), role=r["role"], tag=ref["kind"] if ref else None,
                        interval=span)
        output.append(dict(key=meta["key"], event=q["id"], side=q["side"], at=q["t"],
                           possession=loss["start"], kind=loss["begin"], owner=q["other"], focus=focus,
                           status=q["status"], regain=q["regain"], regainPlayer=q["regainPlayer"],
                           actions=[treatment(z) for z in inc]))
    return output

