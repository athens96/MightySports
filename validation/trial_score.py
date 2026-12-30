"""Evaluate the predeclared follow-up. Keep all denominators separate from val.

The experiment and the ordinary independent runs must already be complete.
This is the only step that joins the annotations to the predictions.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import csv
import tarfile

import align_check
import broadcast_controls as ctl
from common import HERE, OUT, file_hash, load, save
import score_broadcast as review
import score_controls as controls
from score_mot import ground_truth
import trial_check
import trial_infer as trial
from trial_source import DIGEST, FILE, length, names, verify_file

TAG = "trial-scored"
ARMS = ("original", "alternative")
KITS = {"white", "black", "blue", "red", "yellow"}


class Labels:
    """Adapt only the ground truth name expected by the val scorers."""
    def __init__(self, archive):
        self.archive = archive

    def getmember(self, path):
        if not path.startswith("val/") or not path.endswith("/gt/gt.txt"):
            raise ValueError("expected one official player annotation file")
        return self.archive.getmember("train/" + path.removeprefix("val/"))

    def extractfile(self, member):
        return self.archive.extractfile(member)


def verify():
    if file_hash(HERE / "trial_seal.json") != trial.SEAL:
        raise ValueError("changed review")
    meta = load(HERE / "trial_seal.json")
    for fixed in (meta, load(HERE / "trial_protocol.json")):
        for file, sha in fixed["sha256"].items():
            if file_hash(HERE / file) != sha:
                raise ValueError("changed protocol or review " + file)
    notes = load(HERE / "trial_notes.json")
    if (meta["archiveSha256"] != DIGEST or list(meta["lengths"]) != names() or
            [q["clip"] for q in notes] != list(range(15)) or sum(meta["lengths"].values()) != 11113):
        raise ValueError("wrong video set")
    rows = [[] for _ in notes]
    kits = {}
    with (HERE / "trial_events.csv").open(encoding="utf8") as f:
        for r in csv.DictReader(f):
            q = {k: v if k in ("kit", "quality") else int(v) for k, v in r.items()}
            i = q["clip"]
            if not (0 <= i < len(rows) and 1 <= q["start"] < q["end"] <= meta["lengths"][names()[i]]
                    and q["kit"] in KITS and q["passer"] != q["receiver"] and q["quality"] in ("H", "M")):
                raise ValueError(q)
            for k in review.REQUIRED:
                if kits.setdefault((i, q[k]), q["kit"]) != q["kit"]:
                    raise ValueError("wrong kit")
            if rows[i] and rows[i][-1]["end"] > q["start"]:
                raise ValueError("overlap")
            rows[i].append(dict(**q, **{"from": (q["start"] - 1) / 25, "t": (q["end"] - 1) / 25}))
    if meta["count"] != sum(map(len, rows)) or meta["count"] != 82 or sum(
            q["quality"] == "H" for clip in rows for q in clip) != 69:
        raise ValueError("inconsistent subset")
    return meta, rows, notes


def output(cell, seq):
    return OUT / TAG / cell / (seq + ".json")


def check_labels(archive, seq, n, references):
    labels = Labels(archive)
    gt = review.annotations(labels, seq, n)
    for e in references:
        if e["passer"] not in gt[e["start"]] or e["receiver"] not in gt[e["end"]]:
            raise ValueError("endpoint without official track")
    ground, count, tracks, labels_count = ground_truth(labels, seq, n)
    if sum(map(len, gt)) != labels_count:
        raise ValueError("player records disagree")
    return gt, ground, count, tracks, labels_count


def score(limit):
    meta, refs, notes = verify()
    verify_file()
    stamp, independent = trial.revision(), trial_check.revision()
    with tarfile.open(FILE, "r:") as z:
        for i, seq in enumerate(names()[:limit]):
            n = length(z, seq)
            if meta["lengths"][seq] != n:
                raise ValueError("unpaired lengths")
            runs = {k: trial.read(k, seq, n, stamp) for k in controls.ORDER}
            for k in ctl.BASELINES:
                trial_check.verify(k, seq, runs[k], independent)
            gt, ground, count, tracks, labels = check_labels(z, seq, n, refs[i])
            for cell, doc in runs.items():
                frames = doc["frames"]
                obs = [review.seen_at(idx, f, gt[idx]) for idx, f in frames]
                original = review.compare(doc["events"], refs[i], obs)
                alternative = review.compare(doc["shadow"], refs[i], obs)
                if doc["count"] == 0 and original != alternative:
                    raise ValueError("changed output with no camera update")
                delta = align_check.comparison(seq, cell, original, alternative, refs[i], doc["count"])
                sample = controls.tracking(frames, ground, count)
                common = controls.tracking(frames, ground, count, True)
                save(output(cell, seq), dict(**notes[i], seq=seq, n=n, model=stamp, cell=cell,
                        mode=doc["mode"], hz=doc["hz"], seal=trial.SEAL, selected=sample,
                        common=common, tracks=tracks, annotations=labels, delta=delta,
                        original=original, alternative=alternative))
            print("scored", i, seq, n, len(refs[i]), flush=True)


def document(raw, arm):
    return {**{k: v for k, v in raw.items() if k not in ARMS}, **raw[arm]}


def combine(cell, rows, notes, meta, limit):
    mode, hz = ctl.config(cell)
    groups = defaultdict(list)
    docs = []
    for i, seq in enumerate(names()[:limit]):
        d = load(output(cell, seq))
        if ((d["seq"], d["cell"], d["mode"], d["hz"], d["n"], d["seal"]) !=
                (seq, cell, mode, hz, meta["lengths"][seq], trial.SEAL) or
                any(d[k] != v for k, v in notes[i].items())):
            raise ValueError("wrong study")
        for arm in ARMS:
            a = d[arm]
            c = a["counts"]
            if (len(a["reviewed"]) != len(rows[i]) or any(u[k] != v for u, r in zip(a["reviewed"], rows[i])
                    for k, v in r.items())):
                raise ValueError("label changed")
            for field, tol in (("match", .6), ("tight", .3), ("loose", 1.), ("clock", .6)):
                pairs = review.treatments(a["inferred"], rows[i], tol, field == "clock")
                if pairs != {j: q[field] for j, q in enumerate(a["reviewed"]) if q[field] is not None}:
                    raise ValueError("pairing changed")
            if (c["predicted"] - c["linked"] != c["unlinked"] or c["predicted"] != len(a["inferred"])
                    or c["labels"] != len(rows[i]) or c["samples"] != d["selected"]["samples"]
                    or c["linked"] != sum(r["match"] is not None for r in a["reviewed"])
                    or any(e["known"] < e["t"] for e in a["inferred"])):
                raise ValueError("wrong sample count or decision time")
        if d["delta"] != align_check.comparison(seq, cell, d["original"], d["alternative"],
                                                rows[i], d["delta"]["applied"]):
            raise ValueError("comparison changed")
        docs.append(d)
        groups[seq.rsplit("_c", 1)[0]].append(d)
    def totals(items):
        sample = controls.aggregate([document(d, "original") for d in items])
        delta = align_check.totals([d["delta"] for d in items])
        if any(sample["counts"][k] != delta["original"][k] for k in ("linked", "unlinked", "predicted")):
            raise ValueError("summary mismatch")
        return dict(**sample, delta=delta)
    fixtures = {source: dict(fixture=group[0]["fixture"], clips=len(group), **totals(group))
                for source, group in groups.items()}
    return dict(cell=cell, mode=mode, hz=hz, native=cell in ctl.BASELINES, fixtures=fixtures,
                clips=docs, **totals(docs))


def collect(limit=15):
    meta, rows, notes = verify()
    study = {c: combine(c, rows, notes, meta, limit) for c in controls.ORDER}
    normal = study["standard"]
    n = normal["counts"]["labels"]
    primary = {}
    for k, cell in study.items():
        for q, r in zip(normal["clips"], cell["clips"], strict=True):
            if any(q[key] != r[key] for key in ("seq", "n", "tracks", "annotations", "model")) or (
                    q["common"]["samples"], q["common"]["player"]["ref"]) != (
                    r["common"]["samples"], r["common"]["player"]["ref"]):
                raise ValueError("different tracking reference")
        primary[k] = dict(cell=cell["cell"], fixtures=cell["fixtures"],
                          clips=[document(d, "original") for d in cell["clips"]])
    pairs = [controls.paired(primary[a], primary[b], n) for a, b in controls.PAIRS]
    if limit == 15 and (len(normal["fixtures"]) != 4 or n != 82):
        raise ValueError("incomplete trial")
    return dict(cells=study, order=controls.ORDER, n=n, ids=list(normal["fixtures"]), pairs=pairs,
                sealed=meta["utc"], seal=trial.SEAL, clips=limit, frames=sum(d["n"] for d in normal["clips"]),
                independent=sum(study[k]["counts"]["samples"] for k in ctl.BASELINES),
                annotations=sum(d["annotations"] for d in normal["clips"]))


def csv_rows(study):
    for cell in study["order"]:
        section = study["cells"][cell]
        for arm in ARMS:
            data = dict(hz=section["hz"], clips=[document(d, arm) for d in section["clips"]])
            for r in review.csv_rows({cell: data}, groups=(cell,)):
                yield dict(cell=cell, arm=arm, product=arm == "original" and section["native"], **r)


def clip_rows(study):
    for cell in study["order"]:
        for d in study["cells"][cell]["clips"]:
            row = {k: d[k] for k in ("cell", "clip", "fixture", "seq", "mode", "hz", "n", "tracks", "annotations")}
            row.update({k: v for k, v in d["delta"].items() if k not in (*ARMS, "differences")})
            for key in ("selected", "common"):
                row[key + "_samples"] = d[key]["samples"]
                for what in ("player", "identity"):
                    row.update({f"{key}_{what}_{k}": v for k, v in d[key][what].items()})
            for arm in ARMS:
                row.update({f"{arm}_{key}": n for key, n in d[arm]["counts"].items()})
            yield row


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--limit", type=int, choices=range(1, 16), default=15)
    limit = cli.parse_args().limit
    score(limit)
    study = collect(limit)
    for cell, r in study["cells"].items():
        print(cell, r["counts"], r["delta"]["gain"], r["delta"]["loss"])
