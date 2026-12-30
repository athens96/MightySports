"""Verify a '긴 전진 패스 1회' tag and external phase overlap separately.

The app measures feet at release and reception. The ball can be nearby, not
exactly at the feet. The provider's direct phase has its own definition.
"""

import math
from bisect import bisect_right
from collections import Counter

import matchers
import playback
import score_combinations
from common import file_hash, load
from feeds import BASE


def compare_long(cues, passes, refs, labels, observations, directions):
    times, periods, xy = observations
    frames = {t: i for i, t in enumerate(times)}
    events = {p["id"]: p for p in passes}
    links = matchers.pair(passes, refs, times=("from", "t"), tol=0.6)
    agreed = {passes[i]["id"] for i, _ in links}
    starts = [label["start"] for label in labels]
    counts = Counter()
    used = set()
    for cue in cues:
        if "direct" not in cue["tags"][:2]:
            continue
        event = events.get((cue.get("ref") or [None])[-1])
        if (
            not event
            or event["type"] != "pass"
            or event["side"] != cue["side"]
            or event["scene"] != cue["scene"]
            or cue["side"] not in ("H", "A")
            or not event["from"]
            < event["t"]
            <= event["known"]
            <= cue["observed"]
            <= cue["t"]
        ):
            raise ValueError("invalid long pass anchor")
        a, b = frames[event["from"]], frames[event["t"]]
        scene = event["scene"]
        if periods[a] != scene or periods[b] != scene:
            raise ValueError("pass outside period")
        counts["shown"] += 1
        counts["matched"] += event["id"] in agreed
        used.add(event["id"])
        direction = directions[scene - 1] * (1 if cue["side"] == "H" else -1)
        for name, i, j in [("players", event["track"], event["other"]), ("ball", 0, 0)]:
            start = xy[a, i].astype(float).round(3)
            end = xy[b, j].astype(float).round(3)
            if not all(map(math.isfinite, (*start, *end))):
                counts[name + "_missing"] += 1
                continue
            if math.dist(start, end) >= 25 and (end[0] - start[0]) * direction >= 20:
                counts[name] += 1
        for clock, t in (
            ("departure", event["from"]),
            ("arrival", event["t"]),
            ("observed", cue["observed"]),
            ("screen", cue["t"]),
        ):
            tick = round(t * 10)
            k = bisect_right(starts, tick) - 1
            if k < 0 or labels[k]["end"] <= tick:
                continue
            phase = labels[k]
            if (
                phase["kind"] == "direct"
                and phase["scene"] == scene
                and phase["side"] == cue["side"]
            ):
                counts[clock] += 1
    counts["distinct"] = len(used)
    return counts


def long_passes(meta, visible, data, labels):
    if not any("direct" in r["tags"][:2] for r in data["rows"]):
        return Counter()
    key = meta["key"]
    file = playback.path(key, 10, visible)
    if data["stamp"]["detections"] != file_hash(file) or data["stamp"][
        "coordinates"
    ] != file_hash(BASE / (key + ".npz")):
        raise ValueError("pass source changed")
    guesses = [q for q in load(file)["events"] if q["type"] == "pass"]
    refs, _ = score_combinations.skill(meta)
    return compare_long(
        data["rows"],
        guesses,
        refs,
        labels,
        playback.selected(meta, 10, visible),
        meta["directions"],
    )
