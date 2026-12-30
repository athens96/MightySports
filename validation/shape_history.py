"""Replay release instants with fresh, retained or provider-assisted defender positions."""
from __future__ import annotations

import csv
import time
import numpy as np
from common import CACHE, OUT, HERE, SOCCER, guard, save, load, file_hash
import layout

TAG = "shape-history"
ARMS = ("now", "sec1", "sec3", "provider")
NAMES = ("0", "343", "352", "4123", "4132", "4141", "4231", "424", "4312", "4321",
         "433", "4411", "442", "451", "5131", "523", "532", "541")
HOLD = {"now": 0, "sec1": 10, "sec3": 30}
NONE = "-"
PITCH = np.array([105., 68.])


def require(value, msg):
    if not value:
        raise ValueError("Shape history: " + msg)


def revision():
    return guard(TAG, [HERE / p for p in ("SHAPE_MEMORY.md", "shape_history.py", "layout_core.mjs",
                                           "layout.py", "feeds.py")] + list((SOCCER / "web").glob("*.mjs")))


def saved(key):
    return CACHE / TAG / (key + ".json")


def load_events(path, meta):
    rows = []
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        for e in csv.DictReader(stream):
            if (e["event_type"], e["end_type"]) != ("player_possession", "pass"):
                continue
            mark, form = e["organised_defense"], e["defensive_structure"]
            require(mark in ("True", "False", "") and (mark == "True") == bool(form), "structure tag")
            if mark:
                require((form or "0") in NAMES, "unknown shape")
            team = meta["sides"][e["team_id"]]
            rows.append(dict(event=e["event_id"], tick=int(e["frame_end"]), half=int(e["period"]),
                             side="H" if team == "A" else "A", truth=(form or "0") if mark else None))
    require(len({r["event"] for r in rows}) == len(rows), "duplicate pass")
    return rows


def stop_at(ticks, periods, index, limit):
    base = index
    while (base > 0 and ticks[index] - ticks[base] < limit and
           periods[base-1] == periods[index] and ticks[base-1] == ticks[base]-1):
        base -= 1
    return base


def points_at(ticks, periods, coordinates, mask, lineup, index, arm):
    # Do not consult unobserved coordinates for the hold. An out-of-bounds sighting
    # supersedes an earlier good one. Ignore the current estimated position if unseen.
    if arm == "provider":
        latest = {int(k): index for k in lineup}
    else:
        lo = stop_at(ticks, periods, index, HOLD[arm])
        observed = mask[lo:index+1, lineup]
        witness = observed.any(axis=0)
        lag = np.argmax(observed[::-1], axis=0)
        latest = {int(k): index-int(age) for k, ok, age in zip(lineup, witness, lag, strict=True) if ok}
    answer = {}
    for k, source in latest.items():
        x, y = coordinates[source, k]
        if 0 <= x <= 105 and 0 <= y <= 68:
            answer[k] = (float(x), float(y), int(ticks[index] - ticks[source]))
    return answer


def geometry(points, sign, seen):
    """Exchangeable features. Keys, event clock, fixture, side and annotations are absent."""
    require(sign in (-1, 1) and seen <= len(points), "visibility")
    values = sorted(points.values())
    n = len(values)
    if seen < 5 or not 5 <= n <= 10:
        return None
    xya = np.array(values, dtype=float)
    coords = xya[:, :2] if sign == 1 else PITCH-xya[:, :2]
    ages = xya[:, 2]
    center = coords.mean(axis=0)
    extent = np.ptp(coords, axis=0)
    out = [n, seen, *center, *extent, *coords.std(axis=0), *coords.min(axis=0), *coords.max(axis=0),
           ages.mean(), ages.max(), (ages > 0).sum()]
    # Pad by appending a fixed sentinel outside the pitch domain.
    def add(v, length):
        require(len(v) <= length, "padded feature size")
        out.extend(v)
        out.extend([-125.] * (length-len(v)))
    d = np.linalg.norm(coords[:, None]-coords[None], axis=2)
    d[np.diag_indices(n)] = np.inf
    near = d.min(axis=1)
    add(sorted(near), 10)
    for axis in (0, 1):
        second = 1-axis
        order = np.lexsort((coords[:,second], coords[:,axis]))
        primary = coords[order, axis]
        cross = coords[order, second]
        gaps = np.diff(primary)
        add(primary - primary.mean(), 10)
        add(np.abs(cross - cross.mean()), 10)
        add(gaps, 9)
        add(np.abs(np.diff(cross)), 9)
        add(sorted(gaps, reverse=True), 9)
        for cut in (3, 4, 5):
            out.extend([np.ptp(primary[:cut]), np.ptp(cross[:cut]), np.std(primary[:cut]),
                        np.ptp(primary[-cut:]), np.ptp(cross[-cut:]), np.std(primary[-cut:])])
    require(np.isfinite(out).all(), "non-finite layout feature")
    return [round(float(x), 4) for x in out]


def make_frame(tick, side, points, direction):
    players = [[i, side, "player", None, None, None, None, x, y] for i, (x, y, age) in points.items()]
    frame = dict(t=tick/10, scene=1, state="play", period="1", map=True,
                 calibrated=True, p=players, b=[], owner=None)
    return [frame, direction, [side]]


def process(key, predict, rev):
    files = layout.files(key, "skill")
    hashes = [file_hash(f) for f in files]
    original = load(CACHE / layout.TAG / "skill" / (key + ".json"))
    require(original["revision"] == layout.revision() and original["digests"] == hashes, "different base file")
    refs = {p["event"]: p for p in original["rows"]}
    meta = load(files[1])
    events = load_events(files[2], meta)
    require(len(events) == original["counts"]["passes"], "different sample")
    with np.load(files[0], allow_pickle=False) as raw:
        ticks = np.rint(raw["t"] * 10).astype(int)
        periods, seen = raw["period"], raw["seen"]
        coords = np.round(raw["xy"].astype("f8"), 3)
    require((np.diff(ticks) > 0).all() and len(ticks) == len(coords), "frame order")
    ixs = {t:i for i,t in enumerate(ticks)}
    teams = {s: np.array([i for i, p in enumerate(meta["players"], 1) if p["side"] == s and not p["keeper"]])
             for s in ("A", "H")}
    entries = []
    matched = 0
    for start in range(0, len(events), 128):
        subset = events[start:start+128]
        batch = []
        parts = []
        for r in subset:
            side, half, tick = r["side"], r["half"], r["tick"]
            index = ixs[tick]
            require(int(periods[index]) == half and half in (1, 2), "different period")
            orient = meta["directions"][half-1]
            sign = orient if side == "H" else -orient
            positions = {k: points_at(ticks, periods, coords, seen, teams[side], index, k) for k in ARMS}
            n = len(positions["now"])
            require(positions["now"].items() <= positions["provider"].items() and
                    positions["now"].items() <= positions["sec1"].items() <= positions["sec3"].items(),
                    "lost sighting")
            cases = {}
            for arm, points in positions.items():
                batch.append(make_frame(tick, side, points, orient))
                distances = []
                for pid, (x, y, age) in points.items():
                    if not age:
                        continue
                    paired = positions["provider"].get(pid)
                    d = round(float(np.hypot(x-paired[0], y-paired[1])), 5) if paired else None
                    distances.append([age, d])
                cases[arm] = dict(n=len(points), held=distances, x=geometry(points, sign, n))
            parts.append(dict(seen=n, cases=cases))
        output = predict(key, batch)
        require(len(output["results"]) == len(parts)*len(ARMS), "app response")
        for i, (event, details) in enumerate(zip(subset, parts, strict=True)):
            previous = refs.get(event["event"])
            require(bool(previous) == (event["truth"] not in (None, "0")), "different comparison")
            if previous is not None:
                matched += 1
                require((previous["side"], previous["period"], previous["tick"], previous["label"].replace("-","")) ==
                        (event["side"], event["half"], event["tick"], event["truth"]), "label alignment")
            for j, arm in enumerate(ARMS):
                view, = output["results"][i*len(ARMS)+j]
                entry = details["cases"][arm]
                require(view["n"] == entry["n"], "outside coordinates")
                if previous and arm in ("now", "provider"):
                    base = previous["observed" if arm == "now" else "full"]["0"]
                    require(view == base, "different app output")
                top = view["top"][0].replace("-", "") if view.get("top") else None
                entry.update(top=top, clear=bool(top and not (view["close"] or view["weak"])))
            entries.append(dict(**event, **details))
    require(matched == len(refs), "missing structured example")
    return dict(key=key, revision=rev, digests=hashes, rows=entries)


def read(key, rev):
    doc = load(saved(key))
    require(doc["revision"] == rev and key == doc["key"] and
            doc["digests"] == [file_hash(f) for f in layout.files(key, "skill")], "outdated geometry")
    return doc["rows"]


def run():
    start = time.monotonic()
    rev = revision()
    with layout.engine() as predict:
        for key in sorted(layout.games("skill")):
            if not saved(key).is_file():
                save(saved(key), process(key, predict, rev))
            rows = read(key, rev)
            print(key, len(rows), round(time.monotonic()-start,2), flush=True)


if __name__ == "__main__":
    run()

