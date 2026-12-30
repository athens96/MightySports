"""Screen → recorded passes. New, incomplete single AI review, separate from MOT scores.

Reference rows are sealed before the first event replay and never enter Pipeline
or PlayLog. A nonlinked prediction is NOT necessarily a false positive.
"""
from __future__ import annotations

import argparse
from collections import Counter
from copy import deepcopy
import csv
import io
import tarfile

import numpy as np

from common import CACHE, HERE, OUT, file_hash, load, ratio, save
from football.game import PlayLog
from matchers import assign, pair
from mot import FILE, TAG as PLAYERS, data, length, members, samples
from mot_detail import DETAIL, grid, revision
from tools.court_audit import _overlap

TAG = "broadcast-review"
SEAL_SHA = "84585f8b9200f7da1c2835e77e00c3a3c2ae46ee52a21a9bcfbf79b7a37c51fe"
TIMES = ("from", "t")
REQUIRED = ("passer", "receiver")
GROUPS = ("standard", "detail")
WINDOW = .2  # diagnostic around each endpoint, in seconds of source video
STAGES = ("player", "map", "ground", "control", "side", "repeat")


def verify():
    source = HERE / "review_seal.json"
    if file_hash(source) != SEAL_SHA:
        raise ValueError("review source stamp changed")
    meta = load(source)
    for name, digest in meta["sha256"].items():
        if file_hash(HERE / name) != digest:
            raise ValueError(f"review changed: {name}")
    seqs = members()["soccer"]
    notes = load(HERE / "review_notes.json")
    if list(meta["lengths"]) != seqs or [r["clip"] for r in notes] != list(range(15)):
        raise ValueError("mismatched sequence order")
    rows = [[] for _ in seqs]
    kit = {}
    with (HERE / "review_events.csv").open(encoding="utf-8") as stream:
        for row in csv.DictReader(stream):
            e = {k: v if k in ("kit", "quality") else int(v) for k, v in row.items()}
            i = e["clip"]
            if not (0 <= i < len(seqs) and 1 <= e["start"] < e["end"] <= meta["lengths"][seqs[i]]
                    and e["passer"] != e["receiver"] and e["quality"] in ("H", "M")
                    and e["kit"] in ("red", "blue", "white", "yellow")):
                raise ValueError(e)
            for k in REQUIRED:
                if kit.setdefault((i, e[k]), e["kit"]) != e["kit"]:
                    raise ValueError("inconsistent kit")
            if rows[i] and rows[i][-1]["end"] > e["start"]:
                raise ValueError("overlapping deliveries")
            rows[i].append({**e, "from": (e["start"] - 1) / 25, "t": (e["end"] - 1) / 25})
    if sum(map(len, rows)) != meta["count"] or not all(rows):
        raise ValueError("unexpected review length")
    return meta, rows, notes


def annotations(z, seq, n):
    raw = data(z, f"val/{seq}/gt/gt.txt", 8_000_000).decode()
    result = [{} for _ in range(n + 1)]
    for row in csv.reader(io.StringIO(raw)):
        tick, who, x, y, w, h, *flags = map(int, row)
        if (not 1 <= tick <= n or who in result[tick] or flags != [1, 1, 1]
                or min(x, y) < 0 or min(w, h) < 1):
            raise ValueError("unexpected player labels")
        result[tick][who] = [x, y, w, h]
    if not all(result[1:]):
        raise ValueError("missing frame")
    return result


def identify(frame, boxes):
    """Match detections to official IDs on the very same 25 fps source frame."""
    players = [q for q in frame["p"] if q[2] != "ref"]
    if len({q[0] for q in players}) != len(players):
        raise ValueError("duplicate predicted ID")
    if not players or not boxes:
        return {}
    detections = [[a, b, c - a, d - b] for _, _, _, a, b, c, d, *_ in players]
    names = list(boxes)
    iou = _overlap(detections, list(boxes.values()))
    choice = assign(np.where(iou >= .5, 1 - iou, np.inf))
    return {players[i][0]: names[j] for i, j in choice}


def seen_at(i, f, boxes):
    links = identify(f, boxes)
    ball = f["b"]
    ground = bool(f["map"] and len(ball) >= 6 and ball[3] not in ("air", "flow"))
    return dict(i=i, t=f["t"], scene=f["scene"], links=links, map=f["map"], ground=ground,
                owner=links.get(f["owner"]), actors={links[p[0]]: p[:2] for p in f["p"] if p[0] in links})


def endpoint(observations, tick, who, release):
    """Stage diagnostics only. No reference window can create or modify an event."""
    flags = dict.fromkeys(STAGES, False)
    options = set()
    twins = set()
    for f in observations:
        if abs(f["i"] - tick) > round(25 * WINDOW) or who not in f["actors"]:
            continue
        flags["player"] = True
        if not f["map"]:
            continue
        flags["map"] = True
        if not f["ground"]:
            continue
        flags["ground"] = True
        if f["owner"] != who:
            continue
        flags["control"] = True
        track, side = f["actors"][who]
        if side not in ("H", "A"):
            continue
        flags["side"] = True
        key = (f["scene"], side)
        options.add(key)
        for g in observations:
            dt = f["t"] - g["t"] if release else g["t"] - f["t"]
            if (0 < dt <= .440001 and g["scene"] == f["scene"] and g["ground"]
                    and g["owner"] == who and g["actors"].get(who) == [track, side]):
                flags["repeat"] = True
                twins.add(key)
                break
    return flags, options, twins


def describe_pair(ref, observations):
    sent, a, u = endpoint(observations, ref["start"], ref["passer"], True)
    got, b, v = endpoint(observations, ref["end"], ref["receiver"], False)
    # Same side means coherent kit grouping at both events, not actual home/away labels.
    both = {k: sent[k] and got[k] for k in STAGES}
    both["side"] = bool(a & b)
    both["repeat"] = bool(u & v)
    return dict(sent=sent, got=got, both=both)


def treatments(events, refs, tolerance=.6, timing=False):
    pairs = pair(events, refs, tol=tolerance, fields=() if timing else REQUIRED, times=TIMES)
    return {j: i for i, j in pairs}


def project(events, observations):
    lookup = {f["t"]: f for f in observations}
    result = []
    for event in events:
        if event["type"] != "pass":
            continue
        a, b = (lookup[event[k]] for k in TIMES)
        if not (a["scene"] == b["scene"] == event["scene"] and a["t"] < b["t"] <= event["known"]):
            raise ValueError("inconsistent event times")
        result.append({
            "from": a["t"], "t": b["t"], "known": event["known"], "side": event["side"],
            "first": a["i"], "last": b["i"], "track": event["track"], "other": event["other"],
            "passer": a["links"].get(event["track"]), "receiver": b["links"].get(event["other"]),
        })
    return result


def compare(records, refs, observations):
    mapped = project(records, observations)
    strict = treatments(mapped, refs)
    clock = treatments(mapped, refs, timing=True)
    tight = treatments(mapped, refs, .3)
    loose = treatments(mapped, refs, 1.)
    physical = treatments([{**e, "from": (e["first"]-1)/25, "t": (e["last"]-1)/25} for e in mapped], refs)
    if not len(tight) <= len(strict) <= len(loose) or len(strict) > len(clock):
        raise ValueError("invalid matching")
    # High confidence subset of the PRIMARY matching. No reuse of automatically called events.
    checks = [
        dict(**ref, match=strict.get(j), clock=clock.get(j), tight=tight.get(j), loose=loose.get(j),
             physical=physical.get(j), **describe_pair(ref, observations))
        for j, ref in enumerate(refs)
    ]
    by_type = dict(Counter(e["type"] for e in records))
    totals = dict(labels=len(refs), high=sum(e["quality"] == "H" for e in refs),
                  highHits=sum(e["quality"] == "H" and e["match"] is not None for e in checks),
                  linked=len(strict), clock=len(clock), tight=len(tight), loose=len(loose),
                  physical=len(physical), predicted=len(mapped), unlinked=len(mapped)-len(strict),
                  pairedIDs=sum(all(e[k] is not None for k in REQUIRED) for e in mapped),
                  samples=len(observations), mapped=sum(f["map"] for f in observations),
                  ground=sum(f["ground"] for f in observations))
    stages = {group: {k: sum(e[group][k] for e in checks) for k in STAGES} for group in ("sent", "got", "both")}
    return dict(counts=totals, types=by_type, inferred=mapped, reviewed=checks, stages=stages)


def replay(doc, detail, seq, n, signature, digest):
    if (doc["digest"], doc["signature"], doc["seq"], doc["n"], doc["sport"]) != (digest, signature, seq, n, "soccer"):
        raise ValueError("sequence or implementation mismatch")
    game = PlayLog()
    ticks = grid(n) if detail else samples(n, False)
    for (i, t), (at, f) in zip(ticks, doc["frames"], strict=True):
        if at != i or abs(f["t"] - t) > 1e-7:
            raise ValueError("unexpected source index")
        game.step(deepcopy(f))
    if detail and game.events != doc["events"]:
        raise ValueError("engine differed between replay and analysis")
    return game.events


def evaluate(modes):
    meta, rows, notes = verify()
    digest = meta["archiveSha256"]
    if file_hash(FILE) != digest:
        raise ValueError("unexpected source archive")
    with tarfile.open(FILE, "r:") as z:
        for mode in modes:
            detail = mode == "detail"
            signature = revision(detail)
            folder = CACHE / (DETAIL if detail else f"{PLAYERS}-soccer")
            for clip, seq in enumerate(members()["soccer"]):
                doc = load(folder / (seq + ".json"))
                n = length(z, seq)
                if n != meta["lengths"][seq]:
                    raise ValueError("source mismatch")
                records = replay(doc, detail, seq, n, signature, digest)
                gt = annotations(z, seq, n)
                for e in rows[clip]:
                    if e["passer"] not in gt[e["start"]] or e["receiver"] not in gt[e["end"]]:
                        raise ValueError("track at touch not labelled")
                obs = [seen_at(i, f, gt[i]) for i, f in doc["frames"]]
                stats = compare(records, rows[clip], obs)
                save(OUT / TAG / mode / (seq + ".json"), dict(**notes[clip], seq=seq, frames=n,
                     mode=mode, model=signature, seal=SEAL_SHA, **stats))
            result = combine_one(mode)
            print(mode, result["counts"], result["stages"], flush=True)


def combine_one(mode):
    meta, rows, notes = verify()
    docs = [load(OUT / TAG / mode / (seq + ".json")) for seq in members()["soccer"]]
    for (seq, n), note, doc, checks in zip(meta["lengths"].items(), notes, docs, rows, strict=True):
        if ((doc["mode"], doc["seq"], doc["frames"], doc["seal"]) != (mode, seq, n, SEAL_SHA)
                or any(doc[k] != v for k, v in note.items())
                or len(checks) != len(doc["reviewed"]) or
                any(any(r[k] != v for k, v in source.items()) for r, source in zip(doc["reviewed"], checks))):
            raise ValueError("mismatched audit")
        for field, tol in (("match", .6), ("tight", .3), ("loose", 1.), ("clock", .6)):
            m = treatments(doc["inferred"], checks, tol, field == "clock")
            if m != {i: r[field] for i, r in enumerate(doc["reviewed"]) if r[field] is not None}:
                raise ValueError("pairing conflict")
    counts = {k: sum(q["counts"][k] for q in docs) for k in docs[0]["counts"]}
    stages = {g: {k: sum(q["stages"][g][k] for q in docs) for k in STAGES} for g in ("sent", "got", "both")}
    if (counts["labels"], counts["high"]) != (78, 58):
        raise ValueError("reference count mismatch")
    for group in stages.values():
        if not list(group.values()) == sorted(group.values(), reverse=True):
            raise ValueError("invalid cascade")
    return dict(mode=mode, hz=6 if mode == "standard" else 10, clips=docs, counts=counts, stages=stages,
                outputLinked=ratio(counts["linked"], counts["predicted"]),
                found=ratio(counts["linked"], counts["labels"]))


def collect():
    result = {mode: combine_one(mode) for mode in GROUPS}
    def hits(mode):
        return {(e["clip"], e["start"]) for q in result[mode]["clips"]
                for e in q["reviewed"] if e["match"] is not None}
    a, b = (hits(mode) for mode in GROUPS)
    return dict(**result, shared=len(a & b), standardOnly=len(a - b), detailOnly=len(b - a),
                neither=78 - len(a | b), window=WINDOW, seal=SEAL_SHA)


def csv_rows(study, groups=GROUPS):
    for mode in groups:
        for doc in study[mode]["clips"]:
            base = {k: doc[k] for k in ("mode", "clip", "seq", "fixture")}
            base.update(hz=study[mode]["hz"])
            def auto(i):
                if i is None:
                    return {}
                return {"output_index": i, **{"output_" + k: v for k, v in doc["inferred"][i].items()}}
            used = set()
            for r in doc["reviewed"]:
                linked = r["match"] is not None
                if linked:
                    used.add(r["match"])
                yield dict(**base, kind="reference", linked=linked,
                           **{"label_" + k: r[k] for k in ("start", "end", "passer", "receiver", "quality", "kit", "from", "t")},
                           **{k + "_index": r[k] for k in ("tight", "loose", "clock", "physical")},
                           **{g + "_" + k: r[g][k] for g in ("sent", "got", "both") for k in STAGES},
                           **auto(r["match"]))
            for i in range(len(doc["inferred"])):
                if i not in used:
                    yield dict(**base, kind="unlinked_output", linked=False, **auto(i))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--modes", choices=GROUPS, nargs="+", default=GROUPS)
    evaluate(cli.parse_args().modes)

