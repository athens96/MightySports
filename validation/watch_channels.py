"""Compare displayed runs with SkillCorner off-ball intervals, offline.

A broad run tag is not a label of a gap between two particular opponents.
Report overlap at the instant of commentary, never tactical accuracy.
"""

import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path

from common import file_hash, load
from feeds import BASE
import offball_source
import reference


def intervals(meta):
    actors = reference.index(meta["players"])
    for old, new in reference.skill(meta)["summary"]["aliases"].items():
        actors[old] = actors[new]
    holders, runs, seen = {}, [], set()
    with offball_source.rawfile(meta).open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            kind = row["event_type"]
            if kind not in ("off_ball_run", "player_possession"):
                continue
            if row["match_id"] != meta["key"] or row["event_id"] in seen:
                raise ValueError("wrong match or duplicate event")
            seen.add(row["event_id"])
            if kind == "player_possession":
                holders[row["event_id"]] = row
            else:
                runs.append(row)
    sides = meta["sides"]
    # This also checks identity aliases, same-team association and receipt flags.
    offball_source.run_summary(runs, holders, actors, sides)
    for r in runs:
        owner = holders[r[offball_source.LINK]]
        yield dict(scene=int(r["period"]), side=sides[r["team_id"]],
                   runner=actors[r["player_id"]], owner=actors[owner["player_id"]],
                   kind=r["event_subtype"], start=int(r["frame_start"]), end=int(r["frame_end"]),
                   first=int(owner["frame_start"]), last=int(owner["frame_end"]),
                   received=reference.yes(r["received"]), targeted=reference.yes(r["targeted"]))


def score(rows, labels):
    index = defaultdict(list)
    for label in labels:
        index[label["scene"], label["side"], label["runner"]].append(label)
    totals, prompts = Counter(), {}
    for row in rows:
        if row.get("channelMeasure"):
            totals["follow/"+row["channelMeasure"]["kind"]] += 1
        if row.get("reply") == "두 수비 사이":
            totals["answered"] += 1
            ref = prompts.get((row["scene"], row["answerAt"]))
            actual = row.get("delivery")
            if not ref or not actual or actual["owner"] != ref["owner"]:
                continue
            if not row["answerAt"] < row["at"] <= row["t"]:
                raise ValueError("answer precedes the question")
            # Only a binary comparison. A different destination is not
            # validated merely by the original runner being unmarked here.
            totals["answerComparable"] += 1
            totals["answerAgrees"] += (actual["to"] == ref["runner"]) == ref["received"]
            continue
        run = row.get("channel") if "t" in row else row
        if not run:
            continue
        at, shown = run["at"], row.get("t", run["at"])
        tick = round(at*10)
        if not (0 <= run["start"] < at <= shown and abs(tick-at*10) < .002):
            raise ValueError("unmatched clock")
        if row["scene"] != run.get("scene", row["scene"]):
            raise ValueError("run across a scene cut")
        candidates = index[row["scene"], run["side"], run["runner"]]
        active = [z for z in candidates if z["start"] <= tick <= z["end"]]
        associated = [z for z in active if z["owner"] == run["owner"]]
        exact = [z for z in associated if z["first"] <= tick <= z["last"]]
        totals["readings"] += 1
        totals["runner"] += bool(active)
        totals["linked"] += bool(associated)
        totals["exact"] += bool(exact)
        totals["ambiguous"] += len(exact) > 1
        if len(exact) == 1:
            hit = exact[0]
            totals["label/"+hit["kind"]] += 1
            totals["targeted"] += hit["targeted"]
            totals["received"] += hit["received"]
            if not row.get("delayed"):
                prompts[row["scene"], shown] = hit
    return totals


def review(folder):
    meta = load(folder/"summary.json")
    if meta["rate"] != 10:
        raise ValueError("10 Hz required")
    games, totals, seen = [], defaultdict(Counter), set()
    for record in meta["games"]:
        key = record["key"]
        match = load(BASE/(key+".json"))
        if match["source"] != "skill":
            continue
        arm = "observed" if record["visible"] else "all"
        path = folder/f"{key}-10-{arm}.json"
        app = load(path)
        if (path in seen or app["stamp"] != record["stamp"] or app["stamp"]["engine"] != meta["engine"]
                or app["summary"]["invalid"]):
            raise ValueError("duplicated or changed prediction")
        seen.add(path)
        labels = list(intervals(match))
        scores = {}
        for name, rows in [("episodes", app["channels"]), ("banner", app["rows"])]:
            stats = score(rows, labels)
            scores[name] = stats
            totals[arm+"-"+name].update(stats)
        games.append(dict(key=key, arm=arm, scores=scores, reference=file_hash(offball_source.rawfile(match)),
                          replay=file_hash(path)))
    if not games:
        raise ValueError("no SkillCorner replays")
    return dict(engine=meta["engine"], games=games, totals=totals)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    result = review(args.folder)
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(result, output, indent=2, allow_nan=False)
    print(json.dumps(result["totals"]))
