"""Use the same 78 sealed touches, ground truth IDs and video in every cell.

The 6/10 Hz factorial comparison isolates the grid and product mode. 5 Hz and
every frame (25 Hz) are sensitivity tests in the standard pipeline. No output
is used to tune the products or revise the incomplete event references.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from copy import deepcopy
import tarfile

import broadcast_controls as ctl
from common import CACHE, OUT, file_hash, load, rates, save, summarize
from football.game import PlayLog
from matchers import describe
from mot import FILE, TAG as MOT, length, members
from mot_detail import DETAIL, revision
import score_broadcast as review
from score_mot import ground_truth, observations
from tools.court_audit import audit

TAG = "broadcast-controls"
ORDER = ("standard-5", "standard", "detail-6", "standard-10", "detail", "standard-25")
PAIRS = (
    ("standard", "detail-6"), ("standard-10", "detail"),
    ("standard", "standard-10"), ("detail-6", "detail"),
    ("standard", "standard-5"), ("standard", "standard-25"),
)
if set(ORDER) != set(ctl.CELLS + ctl.BASELINES):
    raise ValueError("control definition mismatch")


def cache(cell, seq, n, digest, signature):
    if cell in ctl.BASELINES:
        detail = cell == "detail"
        key = DETAIL if detail else f"{MOT}-soccer"
        doc = load(CACHE / key / (seq + ".json"))
        events = review.replay(doc, detail, seq, n, signature, digest)
        if [i for i, _ in doc["frames"]] != [i for i, _ in ctl.grid(n, ctl.config(cell)[1])]:
            raise ValueError("inconsistent clocks")
    else:
        doc = load(CACHE / ctl.TAG / cell / (seq + ".json"))
        ctl.check(doc, cell, digest, signature, seq, n)
        game = PlayLog()
        for i, f in doc["frames"]:
            game.step(deepcopy(f))
        events = game.events
        if events != doc["events"]:
            raise ValueError("event replay differs from pipeline")
    return doc["frames"], events


def tracking(frames, ground, count, aligned=False):
    chosen = [(i, f) for i, f in frames if not aligned or (i-1) % 25 == 0]
    if aligned and [i for i, _ in chosen] != list(range(1, len(ground), 25)):
        raise ValueError("unpaired integer seconds")
    samples = [observations(f, False) for i, f in chosen]
    truth = {round(f["t"] * 25): ground[i] for i, f in chosen}
    if len(truth) != len(samples):
        raise ValueError("duplicate timestamps")
    result = audit(samples, truth, 1280, 720, 25, count)
    p = result["player"]
    if result["samples"] != len(samples):
        raise ValueError("missing samples")
    return dict(samples=len(samples), player=rates(p["hit"], p["detected"], p["truth"]),
                identity=rates(result["identity"]["matched"], p["detected"], p["truth"]))


def score(cells):
    meta, rows, notes = review.verify()
    digest = meta["archiveSha256"]
    if file_hash(FILE) != digest:
        raise ValueError("source hash mismatch")
    with tarfile.open(FILE, "r:") as z:
        for cell in cells:
            mode, hz = ctl.config(cell)
            signature = revision(cell == "detail") if cell in ctl.BASELINES else ctl.revision()
            for clip, seq in enumerate(members()["soccer"]):
                n = length(z, seq)
                if meta["lengths"][seq] != n:
                    raise ValueError("wrong source length")
                predictions, calls = cache(cell, seq, n, digest, signature)
                gt = review.annotations(z, seq, n)
                seen = [review.seen_at(i, f, gt[i]) for i, f in predictions]
                result = review.compare(calls, rows[clip], seen)
                if cell in ctl.BASELINES:
                    baseline = load(OUT / review.TAG / cell / (seq + ".json"))
                    if any(baseline[k] != v for k, v in result.items()):
                        raise ValueError("baseline event replay disagrees")
                ground, count, tracks, labels = ground_truth(z, seq, n)
                sample = tracking(predictions, ground, count)
                common = tracking(predictions, ground, count, True)
                if cell == "standard":
                    native = load(OUT / (MOT + "-soccer") / (seq + ".json"))
                    if (native["player"], native["id"]) != (sample["player"], sample["identity"]):
                        raise ValueError("baseline player replay disagrees")
                save(OUT / TAG / cell / (seq + ".json"),
                     dict(**notes[clip], seq=seq, n=n, model=signature, cell=cell, mode=mode,
                          hz=hz, seal=review.SEAL_SHA, selected=sample, common=common, **result))
            print(cell, combine(cell)["counts"], flush=True)


def delays(docs):
    joined = [(q["inferred"][r["match"]], r) for q in docs
              for r in q["reviewed"] if r["match"] is not None]
    return dict(release=describe([e["from"] - r["from"] for e, r in joined]),
                arrival=describe([e["t"] - r["t"] for e, r in joined]),
                ready=describe([e["known"] - r["t"] for e, r in joined]),
                waiting=describe([e["known"] - e["t"] for e, r in joined]))


def aggregate(docs):
    counts = {k:sum(d["counts"][k] for d in docs) for k in docs[0]["counts"]}
    stages = {k:sum(d["stages"]["both"][k] for d in docs) for k in review.STAGES}
    def tracks(g):
        return dict(samples=sum(d[g]["samples"] for d in docs),
                    **{k:summarize([d[g][k] for d in docs]) for k in ("player", "identity")})
    return dict(counts=counts, stages=stages, delay=delays(docs), selected=tracks("selected"), common=tracks("common"))


def combine(cell):
    meta, rows, notes = review.verify()
    mode, hz = ctl.config(cell)
    groups = defaultdict(list)
    docs = []
    for clip, seq in enumerate(members()["soccer"]):
        q = load(OUT / TAG / cell / (seq + ".json"))
        if ((q["seq"], q["cell"], q["mode"], q["hz"], q["n"], q["seal"]) !=
                (seq, cell, mode, hz, meta["lengths"][seq], review.SEAL_SHA)
                or any(q[k] != v for k, v in notes[clip].items())):
            raise ValueError("invalid control cell")
        if (len(q["reviewed"]) != len(rows[clip]) or
                any(r[k] != v for row, r in zip(rows[clip], q["reviewed"]) for k, v in row.items())):
            raise ValueError("changed references")
        pairs = review.treatments(q["inferred"], rows[clip])
        if pairs != {j:r["match"] for j,r in enumerate(q["reviewed"]) if r["match"] is not None}:
            raise ValueError("primary pairings disagree")
        c = q["counts"]
        if (c["samples"], c["labels"], c["linked"], c["predicted"], c["unlinked"]) != (
                q["selected"]["samples"], len(rows[clip]), len(pairs), len(q["inferred"]), len(q["inferred"])-len(pairs)):
            raise ValueError("incorrect control counts")
        if any(e["known"] < e["t"] for e in q["inferred"]):
            raise ValueError("negative decision age")
        docs.append(q)
        groups[seq.rsplit("_c", 1)[0]].append(q)
    result = aggregate(docs)
    if len(groups) != 5 or result["counts"]["labels"] != 78:
        raise ValueError("wrong validation set")
    fixtures = {k:dict(clips=len(v), fixture=v[0]["fixture"], **aggregate(v)) for k,v in groups.items()}
    return dict(cell=cell, mode=mode, hz=hz, native=cell in ctl.BASELINES, fixtures=fixtures,
                clips=docs, **result)



def paired(first, second, expected):
    def hits(d):
        return {(r["clip"],r["start"]) for q in d["clips"] for r in q["reviewed"] if r["match"] is not None}
    a, b = hits(first), hits(second)
    delta = [s["counts"]["linked"] - first["fixtures"][k]["counts"]["linked"]
             for k, s in second["fixtures"].items()]
    return dict(left=first["cell"], right=second["cell"], shared=len(a & b), first=len(a-b),
                second=len(b-a), neither=expected-len(a|b),
                more=sum(d>0 for d in delta), fewer=sum(d<0 for d in delta), tied=sum(d==0 for d in delta))


def collect():
    cells = {k: combine(k) for k in ORDER}
    first = cells["standard"]
    for key, d in cells.items():
        for q, r in zip(first["clips"], d["clips"], strict=True):
            if (q["seq"], q["n"], q["common"]["samples"], q["common"]["player"]["ref"]) != (
                    r["seq"], r["n"], r["common"]["samples"], r["common"]["player"]["ref"]):
                raise ValueError("not a paired control")
    all_refs = first["counts"]["labels"]
    contrasts = [paired(cells[a], cells[b], all_refs) for a,b in PAIRS]
    return dict(order=ORDER, cells=cells, pairs=contrasts, n=all_refs, seal=review.SEAL_SHA,
                ids=list(first["fixtures"]), frames=sum(q["n"] for q in first["clips"]))


def csv_rows(study):
    for key in study["order"]:
        d = study["cells"][key]
        for q in d["clips"]:
            row = dict(cell=key, mode=d["mode"], hz=d["hz"], product=d["native"],
                       clip=q["clip"], seq=q["seq"], fixture=q["fixture"], frames=q["n"], **q["counts"])
            row.update({"both_"+k:v for k,v in q["stages"]["both"].items()})
            for part in ("selected","common"):
                row[part+"_samples"] = q[part]["samples"]
                for metric in ("player", "identity"):
                    row.update({part+"_"+metric+"_"+k:v for k,v in q[part][metric].items()})
            for kind, values in delays([q]).items():
                row.update({kind+"_"+k:v for k,v in values.items()})
            yield row


def event_rows(study):
    # All cells, always one row for a label. Calls without a match are in
    # separate rows. The incomplete event references are never treated as GT.
    for key in study["order"]:
        d = study["cells"][key]
        for r in review.csv_rows({key:d}, groups=(key,)):
            yield dict(cell=key, product=d["native"], **r)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--cells", choices=ORDER, nargs="+", default=ORDER)
    args = cli.parse_args()
    score(args.cells)
    if set(ORDER) == set(args.cells):
        print(collect()["pairs"])

