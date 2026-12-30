"""Combine completed spectator checks. See WATCH_METHOD.md for the input tree.

This script reads measurements, never raw pictures. Each input has a distinct
provenance. Frames, prompts, spoken lines and confirmed results stay separate.
"""

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def choice_totals(rows):
    """Paired simulated selections must return the same evidence."""
    rows = list(rows)
    answer = {}
    for mode in ("instant", "after400ms"):
        keys = ("picked", "decided", "held", "pending", "first", "second")
        totals = dict.fromkeys(keys, 0)
        reasons = Counter()
        for result in rows:
            for row in result[mode].values():
                require(
                    all(isinstance(row[k], int) and row[k] >= 0 for k in keys),
                    "invalid choice tally",
                )
                require(
                    row["picked"] == row["decided"] + row["held"] + row["pending"]
                    and row["first"] + row["second"] == row["decided"]
                    and sum(row["reasons"].values()) == row["held"],
                    "incomplete choice audit",
                )
                for key in keys:
                    totals[key] += row[key]
                reasons.update(row["reasons"])
        answer[mode] = dict(totals, reasons=reasons)
    return answer


def stream(run, meta, calls):
    require(
        run == calls["input"] and run["complete"] and run["stableFrames"],
        "record and delivery trace differ",
    )
    for key in ("frames", "deliveries"):
        require(run[key] == calls[key], "delivery count differs")
    keep = (
        "deliveries",
        "frames",
        "calls",
        "different",
        "bannerDifference",
        "corrections",
        "sourceChanges",
        "displayChanges",
        "appearanceOnly",
        "dialogueMismatch",
        "paletteMismatch",
        "goals",
        "tones",
        "events",
        "waiting",
        "pendingStamp",
        "errors",
        "deliveryDelay",
    )
    summary = {k: calls[k] for k in keep if k in calls}
    summary.update(
        replies=len(calls["replies"]), choices=choice_totals([calls["choices"]])
    )
    measured = (
        "ball",
        "complete",
        "deliveries",
        "delivery",
        "elapsed",
        "events",
        "firstImage",
        "frames",
        "imageAge",
        "inputDelay",
        "mapped",
        "sha256",
        "stableFrames",
        "states",
        "stream",
        "summary",
        "ticks",
    )
    analysis = {k: run[k] for k in measured if k in run}
    return {
        "mode": meta["config"]["mode"],
        "hz": meta["fps"],
        "quality": meta["quality"],
        "source": meta["video"],
        "analysis": analysis,
        "commentary": summary,
    }


def frozen_matches(games):
    stamps = {
        (g["key"], g["visible"]): tuple(
            g["stamp"][key] for key in ("input", "coordinates", "detections")
        )
        for g in games
    }
    require(len(stamps) == len(games), "duplicate match or variant")
    return stamps


def football(root):
    focus, stamps, engine = {}, None, None
    for name, side in (("auto", ""), ("home", "H"), ("away", "A")):
        folder = root / name
        result, styles = read(folder / "summary.json"), read(folder / "styles.json")
        games = result["games"]
        inputs = frozen_matches(games)
        require(
            inputs and result["rate"] == 10 and (not stamps or inputs == stamps),
            "different footage across team views",
        )
        require(
            (not engine or engine == result["engine"])
            and result["engine"] == styles["engine"]
            and all(
                g["stamp"]["focus"] == side and g["stamp"]["engine"] == result["engine"]
                for g in games
            ),
            "different engine or team",
        )
        stamps, engine = inputs, result["engine"]
        totals = result["totals"]
        timing = Counter(totals["timing"])
        timing.update(totals["timing-visible"])
        focus[name] = {
            "timing": timing,
            "groups": totals,
            "styles": styles["totals"],
            "longPass": styles["longPass"],
        }
    return {
        "hz": 10,
        "engine": engine,
        "matches": len({m for m, _ in stamps}),
        "variants": len(stamps),
        "focus": focus,
        "identity": read(root / "identity.json")["counts"],
    }


def screen(data):
    cells = data["counts"]
    modes = {}
    for hz, code in [(6, "standard"), (10, "detail")]:
        counts = {}
        for name in (
            "native-spoken",
            "masked-spoken",
            "native-lanes",
            "native-positions",
            "native-opportunities",
            "masked-opportunities",
        ):
            total = Counter()
            for split in ("train", "valid", "test"):
                key = f"{name}-{code}-{split}"
                require(key in cells, "missing image split: " + key)
                total.update(cells[key])
            counts[name] = {
                k: v
                for k, v in total.items()
                if v or k.endswith(("_changed", "_team_error"))
            }
        require(
            counts["native-spoken"]["frames"] == counts["masked-spoken"]["frames"],
            "different images with pitch hidden",
        )
        modes[str(hz)] = counts
    return {"engine": data["engine"], "hz": modes}


def wipe(root):
    seasons = [read(root / f"{year}.json") for year in (2021, 2022)]
    film, clips = read(root / "film.json"), read(root / "gsr.json")
    require(
        len({r["detector"] for r in [*seasons, film, clips]}) == 1
        and seasons[0]["engine"] == seasons[1]["engine"],
        "transition versions differ",
    )
    control = {}
    for name, rows in [("belmont", [film["film"]]), ("gsr", clips["clips"].values())]:
        control[name] = {"clips": len(rows)}
        for hz in ("6", "10"):
            control[name][hz] = {
                "frames": sum(r[hz]["frames"] for r in rows),
                "signals": sum(len(r[hz]["signals"]) for r in rows),
            }
    return {
        "seasons": seasons,
        "control": control,
        "film": film["source"],
        "gsr": clips["source"],
    }


def hoops(root):
    cells = read(root / "hoops.json")["cells"]
    require(
        set(cells) == {"full25", "seen25", "full10", "seen10"},
        "missing tracking variant",
    )
    results, games = {}, None
    for mode, summary in cells.items():
        index = summary["byGame"]
        require(
            index
            and set(index) == (games or set(index))
            and len(index) == summary["games"],
            "basketball game lists differ",
        )
        games = set(index)
        options = []
        for key, meta in index.items():
            require(key.isascii() and key.isdigit(), "invalid match key")
            row = read(root / "hoops" / f"{key}-{mode}.json")
            require(
                row["input"] == meta["input"]
                and row["stats"]["frames"] == meta["stats"]["frames"],
                "basketball evidence or length differs",
            )
            options.append(row["choices"])
        results[mode] = {k: v for k, v in summary.items() if k != "byGame"}
        results[mode]["choices"] = choice_totals(options)
    return {"matches": len(games), "modes": results}


def rallies(root):
    evidence, summary = read(root / "tennis.json"), read(root / "tennis-stats.json")
    cells = summary["cells"]
    clips = set()
    for mode, stats in cells.items():
        rows = [row for row in evidence if f"{row['name']}-{row['mode']}" == mode]
        clips.update((r["name"], r["key"]) for r in rows)
        by_clip = summary["byClip"][mode]
        require(
            all(by_clip[r["key"]]["input"] == r["input"] for r in rows),
            "tennis evidence differs",
        )
        require(
            len(rows) == stats["clips"] == len({row["key"] for row in rows})
            and sum(row["stats"]["frames"] for row in rows) == stats["frames"],
            "tennis traces differ",
        )
        stats["choices"] = choice_totals(row["choices"] for row in rows)
    require(
        len(evidence) == sum(c["clips"] for c in cells.values()), "extra tennis variant"
    )
    return {"clips": len(clips), "variants": len(evidence), "modes": cells}


def pitches(root):
    frames = read(root / "pitches.json")
    for game in frames:
        options = game["conditions"]
        require(
            len(options) == len({(x["focus"], x["level"]) for x in options}),
            "duplicate pitch test",
        )
        for entry in options:
            entry["choices"] = choice_totals([entry["choices"]])
    return {"archived": frames, "rounded": read(root / "radar.json")}


def checked_replay(streams, data):
    for name, hz in [("first", "10"), ("standard", "6")]:
        if name == "standard" and name not in data:
            continue
        source = streams[hz]
        record = data[name]
        require(
            data["source"] == source["source"]
            and record["record"] == source["analysis"]["sha256"]
            and record["all"]["frames"] == source["analysis"]["frames"]
            and record["opening"]["frames"] == round(data["end"] * int(hz)),
            "retest differs from full match",
        )
    trial = data["again"]["all"]
    require(
        data["hz"] == 10
        and trial["frames"] == data["first"]["opening"]["frames"]
        and trial["gaps"] + trial["age"]["n"] == trial["frames"],
        "different opening trace",
    )
    return data


def build(root):
    streams = {}
    for hz in (6, 10):
        path = root / f"belmont{hz}"
        record = stream(
            read(path / "run.json"),
            read(path / "inputs.json"),
            read(path / "delivery.json"),
        )
        require(record["hz"] == hz, "wrong playback rate")
        streams[str(hz)] = record
    replay = wipe(root)
    require(
        all(x["source"] == replay["film"] for x in streams.values()),
        "different Belmont recordings",
    )
    cast = read(root / "possession.json")
    case_counts = cast["overview"]["checks"]
    require(
        sum(x["count"] for x in case_counts.values()) == len(cast["samples"]),
        "incomplete scene list",
    )
    files = [
        "hoops",
        "tennis",
        "tennis-stats",
        "2021",
        "2022",
        "film",
        "gsr",
        "radar",
        "screen",
        "possession",
        "pitches",
        "identity",
        *(
            f"{view}/{part}"
            for view in ("auto", "home", "away")
            for part in ("summary", "styles")
        ),
        *(
            f"belmont{hz}/{part}"
            for hz in (6, 10)
            for part in ("run", "inputs", "delivery")
        ),
    ]
    scenes = {
        "sha256": cast["sha256"],
        "overview": cast["overview"],
        "samples": cast["samples"],
        "choices": choice_totals([cast["choices"]]),
        "pairs": cast["pairs"],
    }
    extra = {}
    if (root / "recheck.json").exists():
        extra["recheck"] = checked_replay(streams, read(root / "recheck.json"))
        files.append("recheck")
    return {
        **extra,
        "schema": 1,
        "guide": "../WATCH_RESULTS.md",
        "football": football(root),
        "screen": screen(read(root / "screen.json")),
        "transitions": replay,
        "realtime": streams,
        "review": scenes,
        "basketball": hoops(root),
        "tennis": rallies(root),
        "baseball": pitches(root),
        "sha256": {name + ".json": sha(root / (name + ".json")) for name in files},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    require(
        not args.output.resolve().is_relative_to(args.input.resolve()),
        "store the report outside its input directory",
    )
    report = json.dumps(
        build(args.input), allow_nan=False, sort_keys=True, indent=2, ensure_ascii=False
    )
    require(
        "/Users/" not in report and "/var/" not in report and "/home/" not in report,
        "unexpected local path in measurements",
    )
    args.output.write_text(report + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
