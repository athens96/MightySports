"""Tie illustrative, event-matched diagnostic clips back to the four scored runs.

No classification uses the examples. Select only after the complete score tables
have been written. At each clock, expose the result for these exact event IDs.
"""
from __future__ import annotations

from collections import Counter, defaultdict
import math

import numpy as np

import action_score as audit
from common import OUT, load
from feeds import BASE
from matchers import pair
from phase_pack import ACTION_CELLS

# A display for a different pass (even if it has the same tactic) is not a hit.
def classify(x, y):
    if x >= 1 and y >= 1:
        return "both"
    if x >= 1:
        return "ten"
    if y >= 1:
        return "five"
    return "miss" if max(x, y) < 0 else "declined"


def detail(trace, passes, kind, row, ref):
    labels = [r["id"] if r else None for r in passes]
    level = row["level"] if row else -1 if all(passes) else -2
    events = [None if not q else dict(id=q["id"], start=q["from"], end=q["t"], known=q["known"])
              for q in passes]
    at = {}
    if row:
        side = ref["side"]
        by_clock = {r[1]:r[2 if side == "H" else 3][3] for r in trace["frames"] if r[0] == ref["scene"]}
        for q in trace["actors"]:
            if audit.key_for(q,kind) != tuple(labels):
                continue
            t = q["t"]
            assert q["side"] == side and q["scene"] == ref["scene"]
            value = q["levels"].get(kind,0)
            assert all(p and p["known"] <= t for p in events)
            assert (kind in by_clock[t]) == (value >= 2)
            at[t] = dict(level=value, test=q["tests"][kind], leaders=by_clock[t])
        assert max(s["level"] for s in at.values()) == level
        assert row["peak"] in at and at[row["peak"]]["test"] == row["test"]
    return dict(passes=events, at=at, level=level, peak=row["peak"] if row else None)


def game_candidates(key, signature):
    refs, _, opening, _, stats = audit.prepare(key)
    candidates = list(audit.candidates(refs,stats))
    index = {}
    for tag, hz, visible in audit.variants(key):
        trace, pred, cards = audit.checked_log(key,tag,hz,visible,signature)
        logs = {j:pred[i] for i,j in pair(pred,refs,times=("from","t"))}
        by_action = audit.events_for(trace)
        data = load(OUT / audit.TAG / tag / f"{key}.json")
        counts = {k:Counter(dict.fromkeys(audit.STEPS,0)) for k in audit.GROUPS}
        # Retain integer levels, and collect only the selected full traces below.
        lookup = {}
        for kind, idx in candidates:
            labels = tuple(logs[j]["id"] if j in logs else None for j in idx)
            act = by_action[kind].get(labels)
            steps = audit.phases_of_action(act,None not in labels,all(k in cards for k in labels))
            counts[kind].update(steps)
            level = act["level"] if act else -1 if steps["matched"] else -2
            lookup[kind, idx] = (level, act)
        assert counts == data["steps"]
        index[tag] = (trace, logs, lookup)
    assert set(index) == set(ACTION_CELLS)
    return refs, stats, opening, candidates, index


def window(meta, doc, kind, idx, refs, stats, opening, index):
    a, b = refs[idx[0]], refs[idx[-1]]
    frames, xy, seen, periods = doc
    apps = {}
    for tag, (trace, logs, lookup) in index.items():
        value, row = lookup[kind, idx]
        apps[tag] = detail(trace,[logs.get(j) for j in idx],kind,row,a)
        assert apps[tag]["level"] == value
    last = max([math.ceil(b["t"])+1, *(t for app in apps.values() for t in app["at"]),
                *(q["known"] for app in apps.values() for q in app["passes"] if q)])
    lo = math.floor(a["from"])-1
    hi = math.ceil(last)+1
    segment = slice(*np.searchsorted(frames,[lo-.00001, hi+.00001]).tolist())
    if (len(frames[segment]) != (hi-lo)*10+1 or np.any(periods[segment]!=a["scene"]) or
            not np.allclose(frames[segment],lo+np.arange((hi-lo)*10+1)/10,rtol=0,atol=.00001)):
        return None
    samples = [[[i,round(float(x),3),round(float(y),3),int(d)]
                for i,((x,y),d) in enumerate(zip(frame,visible,strict=True)) if math.isfinite(x+y)]
               for frame,visible in zip(xy[segment],seen[segment],strict=True)]
    players = {i:{k:meta["players"][i-1][k] for k in ("side","number","keeper")}
               for i in sorted({q[0] for f in samples for q in f if q[0]})}
    paths = [dict(id=refs[i]["id"], track=refs[i]["track"], other=refs[i]["other"],
                  start=refs[i]["from"], end=refs[i]["t"], length=round(stats[i]["length"],2),
                  advance=round(stats[i]["advance"],2), width=round(stats[i]["width"],2)) for i in idx]
    if any(n not in players for q in paths for n in (q["track"],q["other"])):
        return None
    for q in paths:
        for n in (q["track"],q["other"]):
            assert players[n]["side"] == a["side"]
    # Include the actual 5 Hz source-sampling mask. Never show an intervening point as input.
    buckets = np.floor(frames * 5 + 1.e-6)
    subset = np.flatnonzero(np.r_[True,np.diff(buckets)>0][segment]).tolist()
    assert subset == list(range(0,len(samples),2))
    return dict(key=meta["key"], title=meta["title"], period=a["scene"], side=a["side"],
                direction=meta["directions"][a["scene"]-1] * (1 if a["side"]=="H" else -1),
                start=lo, index=round((b["t"]-lo)*10), players=players, frames=samples,
                paths=paths, apps=apps, opening=opening.get(a["id"]) if kind=="direct" else None)


def collect(groups):
    keys = sorted(path.stem for path in (OUT / audit.TAG / ACTION_CELLS[0]).glob("*.json"))
    assert len(keys) == 20
    signature = audit.run.signature()
    chosen = {kind:{} for kind in audit.GROUPS}
    paired = {arm:{kind:{k:Counter() for k in ("matched","examined","qualified","top","single")}
                   for kind in audit.GROUPS} for arm in ("observed","all")}
    pool = defaultdict(set)
    for key in keys:
        refs, stats, opening, candidates, index = game_candidates(key,signature)
        meta = load(BASE / (key+".json"))
        doc = None
        for kind, idx in candidates:
            ten, estimates_ten, five, estimates_five = (index[tag][2][kind,idx][0] for tag in ACTION_CELLS)
            for arm, u, v in (("observed",ten,five),("all",estimates_ten,estimates_five)):
                for cutoff, counter in enumerate(paired[arm][kind].values(), -1):
                    counter["both" if min(u,v)>=cutoff else "ten" if u>=cutoff else "five" if v>=cutoff else "neither"]+=1
            label = classify(ten,five)
            # Prefer distinct matches per tactic. Keep the first usable example when only one exists.
            if label in chosen[kind] and (chosen[kind][label]["key"] not in pool[kind,label] or key in pool[kind,label]):
                continue
            if doc is None:
                with np.load(BASE / (key+".npz"), allow_pickle=False) as z:
                    doc = tuple(z[s] for s in ("t","xy","seen","period"))
            case = window(meta,doc,kind,idx,refs,stats,opening,index)
            if case:
                chosen[kind][label] = case
                for other in ("both","ten","five","miss","declined"):
                    if other!=label:
                        pool[kind,other].add(key)
    for arm, by_kind in paired.items():
        for kind, by_step in by_kind.items():
            for criterion, c in by_step.items():
                for key in ("both","ten","five","neither"):
                    c.setdefault(key,0)
                for hz, name in ((10,"ten"), (5,"five")):
                    g=groups[f"skill-{hz}-{arm}"]["types"][kind]["steps"]
                    assert g[criterion] == c["both"]+c[name]
                    assert g["reference"] == c.total()
    assert signature==audit.run.signature()
    return dict(paired=paired, cases=chosen)


if __name__=="__main__":
    from phase_pack import action_set
    from common import save, CACHE
    result=collect(action_set())
    for kind, clips in result["cases"].items():
        print(kind,[(label,c["key"],len(c["frames"])) for label,c in clips.items()],result["paired"]["observed"][kind]["qualified"],flush=True)
    save(CACHE/"action-scenes.json",result)
