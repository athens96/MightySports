"""Audit displayed single-tennis commentary after replay, keeping provenance separate.
TrackNet marks are intervals. RacketVision times are the existing local review.
ACE ankle pose is a second projected estimate of contact position, not a bounce label.
"""

from __future__ import annotations

import argparse
import json
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from common import load


def path_class(a, b):
    # Apply the UI's explicit position bins independently to the reference points.
    if abs(a - b) > 2.5 and (a - 5.485) * (b - 5.485) < -0.65:
        return "cross"
    if abs(a - b) <= 2.2 and abs(a - 5.485) > 1.2 and abs(b - 5.485) > 0.9:
        return "line"
    return "middle"


def assess(doc, n, paired, poses):
    stats = Counter(doc["stats"])
    shots = doc["shots"]
    if stats["flags"] or stats["spoken"] != len(doc["calls"]):
        raise ValueError("Unreliable spectator log")
    if len(set(paired.values())) != len(paired) or any(
        not 0 <= i < len(shots) or not 0 <= j < n for i, j in paired.items()
    ):
        raise ValueError("One-to-one contacts required")
    stats.update(pred=len(shots), ref=n, paired=len(paired))
    for i, j in paired.items():
        pose = poses.get(j)
        if pose:
            stats["poses"] += 1
            stats["sameSide"] += int(shots[i]["side"] == pose["side"])
    routes = []
    for e in doc["matches"]:
        start, end = e["start"], e["end"]
        if not 0 <= start < end < len(shots) or shots[end]["known"] > e["known"]:
            raise ValueError("Invalid exchange")
        a, b = paired.get(start), paired.get(end)
        adjacent = a is not None and b == a + 1
        both = adjacent and poses.get(a) and poses.get(b)
        positionMatch = bool(
            both
            and shots[start]["side"] == poses[a]["side"]
            and shots[end]["side"] == poses[b]["side"]
            and path_class(poses[a]["y"], poses[b]["y"]) == e["kind"]
        )
        if e["usable"]:
            stats["routes"] += 1
            stats["usableAdjacent"] += int(adjacent)
            stats["usablePoses"] += int(bool(both))
            stats["usableDirection"] += int(positionMatch)
        routes.append((e, adjacent, bool(both), positionMatch))
    displayed = set()
    for c in doc["calls"]:
        if c["at"] > c["t"]:
            raise ValueError("Future statement")
        i = c.get("src")
        if i is None:
            if c.get("kind") in {"line", "cross", "middle"}:
                raise ValueError("Unlinked route")
            stats["nonRoute"] += 1
            continue
        if not 0 <= i < len(routes):
            raise ValueError("Missing route")
        e, adjacent, both, positionMatch = routes[i]
        if not e["usable"] or e["known"] > c["at"] or e["kind"] != c["kind"]:
            raise ValueError("Unavailable exchange")
        if "prior" in c:
            prior = c["prior"]
            if ((prior, c["asked"]) not in displayed or not 0 <= prior < i
                    or c["asked"] >= shots[e["end"]]["t"]):
                raise ValueError("No earlier question or contact already observed")
            first, left, covers, aligned = routes[prior]
            if first["end"] != e["start"]:
                raise ValueError("The rally does not share its middle contact")
            stats["triples"] += 1
            stats["tripleOverlays"] += int(c["overlay"])
            stats["consecutive"] += int(left and adjacent)
            stats["triplePoses"] += int(covers and both)
            stats["tripleDirections"] += int(aligned and positionMatch)
        displayed.add((i,c["t"]))
        stats["spokenRoute"] += 1
        stats["adjacent"] += int(adjacent)
        stats["poseConnections"] += int(both)
        stats["direction"] += int(positionMatch)
    return stats


def main():
    p = argparse.ArgumentParser()
    p.add_argument("log", type=Path)
    p.add_argument("--output", type=Path)
    p.add_argument(
        "--already-verified",
        action="store_true",
        help="Skip repeat archive digests within a local run",
    )
    args = p.parse_args()
    import rally
    import score_rally
    import tracknet_align
    import tracknet_labels as labels
    from tracknet_source import ARCHIVE, inventory

    rows = load(args.log)
    files = inventory(not args.already_verified)
    positions = tracknet_align.result()["clips"]
    singles = rally.manifest()
    groups = defaultdict(Counter)
    details = defaultdict(dict)
    with zipfile.ZipFile(ARCHIVE) as z:
        for row in rows:
            name, key, mode = (row[k] for k in ("name", "key", "mode"))
            cell = name + "-" + mode
            if key in details[cell]:
                raise ValueError("Duplicate trial")
            calls = row["shots"]
            if name == "tracknet":
                refs = [
                    e
                    for e in labels.events(labels.read(z, files[key]))
                    if e.kind == "H"
                ]
                hits = labels.match([round(e["t"] * 30) for e in calls], refs, 6)
                poses = {
                    e["ref"]: e["pose"] for e in positions.get(key, {}).get("links", [])
                }
            elif name == "racket":
                clip = singles[int(key)]
                refs = [
                    {"t": q["frame"] / clip["fps"], "side": q["side"]}
                    for q in clip["touches"]
                ]
                hits = score_rally.aligned(calls, refs, tol=0.2)
                poses = {}
            else:
                raise ValueError(name)
            stats = assess(row, len(refs), {i: j for j, i in hits.items()}, poses)
            groups[cell].update(stats)
            groups[cell]["clips"] += 1
            details[cell][key] = dict(input=row["input"], **stats)

    def score(row, a, b):
        return str(row[a]) + "/" + str(row[b])

    print(
        "data  clips frames  contacts  all-links  all-positions  comments  links  positions  replies"
    )
    for cell, stats in sorted(groups.items()):
        print(
            cell,
            stats["clips"],
            stats["frames"],
            score(stats, "paired", "pred"),
            score(stats, "usableAdjacent", "routes"),
            score(stats, "usableDirection", "usablePoses"),
            stats["spoken"],
            score(stats, "adjacent", "spokenRoute"),
            score(stats, "direction", "poseConnections"),
            stats["replies"],
        )
    if args.output:
        with args.output.open("x") as file:
            json.dump(
                {"cells": groups, "byClip": details},
                file,
                allow_nan=False,
                ensure_ascii=False,
                indent=2,
            )
            file.write("\n")


if __name__ == "__main__":
    main()
