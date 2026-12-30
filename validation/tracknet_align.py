"""How the ACE rally, shot and service clocks relate to the original TrackNet rows."""
from __future__ import annotations

from collections import Counter, defaultdict
import zipfile

import numpy as np

from common import HERE, OUT, RAW, guard, load, save
from tracknet_source import ARCHIVE, ace, check, identifier, inventory
import tracknet_labels as labels

TAG = "tracknet-align"


def version():
    return guard(TAG, [HERE / f for f in ("tracknet_source.py", "tracknet_labels.py", "tracknet_align.py",
                                           "matchers.py", "TRACKNET_INPUT.md", "TRACKNET_LINK.md")])


def key(m):
    return identifier(m["game"], m["clip"])


def shot(i, k):
    return ace(i, k, "shots")


def tossed(i, k):
    return ace(i, k, "serves")


def tick(ts):
    if ts.ndim != 1 or not np.isfinite(ts).all() or not np.allclose(ts*30, np.rint(ts*30), rtol=0, atol=1e-5):
        raise ValueError("non-integer clock")
    return np.rint(ts*30).astype(int).tolist()


def audit_track(marks, n, folder, m, strict=True):
    a, b = m["start"], m["end"]
    ts = ace(n, "times", folder)
    xy = ace(n, "r_img", folder)
    if not (0 <= a < b <= len(marks) and 0 < len(ts) <= b-a and xy.shape == (len(ts), 3)
            and np.isfinite(xy).all() and tick(ts) == list(range(len(ts)))
            and (not strict or len(ts) == b-a)):
        raise ValueError(("source span", n, folder))
    rows = Counter(traces=1, declared=b-a, frames=len(ts), missing=b-a-len(ts), shortened=int(len(ts) < b-a))
    for q, (x, y, v) in zip(marks[a:a+len(ts)], xy, strict=True):
        if v not in (0, 1):
            raise ValueError(("visibility", n))
        rows["visible"] += int(q.vc in (1, 2))
        rows["visibleSame"] += int(q.vc in (1, 2) and v == 1 and q.xy == (x, y))
        rows["outside"] += int(q.vc == 0)
        rows["outsideFlag"] += int(q.vc == 0 and v == 0)
        rows["hidden"] += int(q.vc == 3)
        rows["hiddenKept"] += int(q.vc == 3 and v == 1 and q.xy == (x, y))
    return rows


def reference_pose(idx, joints):
    """Calibrated single-frame model proxy, never passed into the app."""
    ankles = np.asarray(joints, float)[15:17]
    if (ankles.shape != (2, 3) or not np.isfinite(ankles).all() or ankles[:, 2].min() < .4
            or ankles[:, :2].min() < 0 or np.any(ankles[:, :2] > [1280, 720])):
        return None
    h = (ace(idx, "Mint") @ ace(idx, "Mext"))[:, [0, 1, 3]]
    ray = np.linalg.solve(h, [*ankles[:, :2].mean(axis=0), 1.])
    if ray[2] <= 0:
        return None
    u, v = ray[:2]/ray[2]
    if abs(u) < 1 or abs(u) > 11.885+6 or abs(v) > 5.485+2.5:
        return None
    return dict(x=round(float(11.885-u), 5), y=round(float(v+5.485), 5),
                side="near" if u > 0 else "far")


def rally_info(j, marks):
    m = ace(j, "info")
    counts = audit_track(marks, j, "rallies", m, False)
    idx = ace(j, "new_trajectory_frame_idx")
    seq = ace(j, "spin_class_per_shot")
    frame = ace(j, "spin_class_per_frame")
    if not (len(idx) == len(seq) and len(frame) == counts["frames"] and np.all(np.diff(idx)>0)
            and set(seq) <= {0, 1, 2} and set(frame) <= {0, 1, 2}):
        raise ValueError(("rally spin data", j))
    # Start markers after a truncated array do not prove that the corresponding
    # ball observations actually exist. Preserve them for the inventory only.
    lookup = {}
    for t, s in zip(idx, seq, strict=True):
        if not s:
            continue
        at = m["start"] + int(t) - 1
        counts["nonzeroSpins"] += 1
        counts["beyond"] += int(t >= counts["frames"])
        counts["onHit"] += int(0 <= at < len(marks) and marks[at].code == "1")
        if t < counts["frames"]:
            lookup[at] = int(s)
    return counts, lookup


def serve_index():
    srv = np.load(RAW / "ace-shots/data/serve_trajectories.npy", allow_pickle=False)
    ids = {int(i) for i in srv}
    if len(srv) != len(ids) or len(ids) != 92 or not ids <= set(range(517)):
        raise ValueError("ACE serve list")
    return ids


def directories():
    grouped = defaultdict(list)
    for i in range(517):
        m = shot(i, "info")
        grouped[key(m)].append((i, m))
    return dict(grouped)


def compare_clock(ticks, start, stop, refs):
    """Restrict each bounce to the responsible shot, including multiple bounces."""
    times = [int(t) for t in ticks if start <= t < stop]
    return dict(bounds=len(times), exact=len(labels.match(times, refs, 0)),
                near=len(labels.match(times, refs, 1)))


def spin(values, count):
    if len(values) != count or values.ndim != 1 or not set(values) <= {0, 1, 2}:
        raise ValueError("shot spin")
    return int(values[0]) if len(np.unique(values)) == 1 else None


def align(key_id, j, marks, shots, serve_ids):
    rr, lookup = rally_info(j, marks)
    ticks = Counter()
    totals = {"rallies": rr, "shots": Counter(), "serves": Counter(), "align": ticks}
    events = labels.events(marks)
    h = [e for e in events if e.kind == "H"]
    b = [e for e in events if e.kind == "B"]
    starts = [q["start"] for _, q in shots]
    if sorted(set(starts)) != starts:
        raise ValueError("out-of-order shot starts")
    linked = {s: r for r, s in labels.match(starts, h, 0).items()}
    ticks.update(references=len(h), bounces=len(b), hitsMatched=len(linked), traces=len(shots),
                 shotClips=int(bool(shots)))
    links = []
    for k, (i, m) in enumerate(shots):
        a, end = m["start"], m["end"]
        after = starts[k+1] if k+1 < len(shots) else len(marks)
        if key(m) != key_id or m["trajectory_in_clip"] != k or end > after:
            raise ValueError(("trajectory sequence", i))
        totals["shots"].update(audit_track(marks, i, "shots", m))
        classification = spin(shot(i, "spin_class"), end-a)
        serving = i in serve_ids
        joints = shot(i, "2dPoseEstimation")
        if joints.shape != (1, 23, 3) or not np.isfinite(joints).all():
            raise ValueError(("shot model joints", i, joints.shape))
        pose = reference_pose(j, joints[0])
        ticks["validPose"] += int(bool(pose))
        origin = a
        if serving:
            extended = tossed(i, "info")
            origin = extended["start"]
            if (key(extended) != key_id or extended["end"] != end
                    or extended["trajectory_in_clip"] != k or origin > a):
                raise ValueError(("serve interval", i))
            totals["serves"].update(audit_track(marks, i, "serves", extended))
            extra = spin(tossed(i, "spin_class"), end-origin)
            ticks["serves"] += 1
            ticks["coordinateSuffix"] += int(np.array_equal(tossed(i, "r_img")[a-origin:], shot(i, "r_img")))
            ticks["spinSuffix"] += int(extra == classification and extra is not None)
            ticks["toss"] += int(origin < a)
            ticks["serveClock"] += int(int(shot(i, "start_serve").item()) == a)
            ticks["tossPose"] += int(np.allclose(joints[0, :17], ace(j, "2dPoseEstimation"), rtol=0, atol=.01))
        stamps = tick(shot(i, "hits"))
        local = [e for e in b if a <= e.start < after]
        base = compare_clock([a+t for t in stamps], a, after, local)
        full = compare_clock([origin+t for t in stamps], a, after, local)
        count = len(stamps)
        if serving:
            before = [e for e in b if origin <= e.start < a]
            early = compare_clock([origin+t for t in stamps], origin, a, before)
            ticks["tossBounces"] += len(before)
            ticks["tossMarked"] += early["bounds"]
            ticks["tossMatched"] += early["exact"]
        prefix = "serve" if serving else "other"
        ticks[prefix+"Marks"] += count
        ticks[prefix+"Bounces"] += len(local)
        for label, values in [("Short", base), ("Full", full)]:
            for metric, n in values.items():
                ticks[prefix+label+metric.title()] += n
        if k not in linked:
            continue
        ticks["matchedServe"] += int(serving)
        ticks["matchedPose"] += int(bool(pose))
        ticks["matchedNonservePose"] += int(not serving and bool(pose))
        good = bool(classification and lookup.get(a) == classification)
        ticks["matchedSpin"] += int(good)
        links.append(dict(ref=linked[k], frame=a, serving=serving, pose=pose,
                          spin=classification if good else None))
    return dict(totals=totals, links=links)


def fold(rows):
    by_group = {k: Counter() for k in ("rallies", "shots", "serves", "align")}
    for r in rows:
        for key, counters in by_group.items():
            counters.update(r["totals"][key])
    return {key: dict(counts) for key, counts in by_group.items()}


def run():
    table = inventory()
    for tag in ("ace-shots", "ace-serves"):
        check(tag)
    grouped = directories()
    ids = serve_index()
    keys = {k for k, v in table.items() if v["ace"] is not None}
    if set(grouped) != keys - {"10-04"}:
        raise ValueError("ACE shot overlap")
    grouped["10-04"] = []
    rows = {}
    with zipfile.ZipFile(ARCHIVE) as z:
        for key_id, shots in grouped.items():
            row = table[key_id]
            marks = labels.read(z, row)
            rows[key_id] = align(key_id, row["ace"], marks, shots, ids)
    totals = fold(rows.values())
    print(totals, flush=True)
    save(OUT / TAG / "match.json", dict(clips=rows, totals=totals, impl=version()))


def result():
    r = load(OUT / TAG / "match.json")
    if r["impl"] != version() or len(r["clips"]) != 93 or fold(r["clips"].values()) != r["totals"]:
        raise ValueError("ACE aggregate changed")
    return r


if __name__ == "__main__":
    run()
