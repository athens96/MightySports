"""Score extra contact settings on the exact same receiver and pass populations."""
from __future__ import annotations

from time import monotonic

from common import CACHE, HERE, guard, file_hash, save, load
import offball_inputs as changed
import offball_score as main
from offball_source import Positions, records, thirds, require

TAG = "offball-adjust"
FOLDER = CACHE / TAG


def version():
    return guard(TAG, [HERE / k for k in ("offball_adjust.py", "offball_score.py", "offball_inputs.py",
                                          "OFF_BALL_INPUT.md", "offball_source.py", "matchers.py")])


def stamp(key, revision):
    return dict(code=revision, key=key, raw=file_hash(main.FOLDER / (key + ".json")),
                source=changed.version(), traces=[file_hash(changed.path(key, d)) for d in changed.GROUPS])


def score(key, base, revision):
    meta = load(main.BASE / (key + ".json"))
    players, refs, attempts, labels, scope = records(meta)
    positions = Positions(meta)
    moves = [positions.rich(q, players[q["id"]]) for q in refs]
    scan, gap = main.source_scan(meta, positions, refs, players)
    windows = list(thirds(positions, refs))
    require(scope == base["scope"] and scan == base["scan"] and labels == base["counts"],
            "different off-ball population")
    results = {}
    for direct, arms in changed.GROUPS.items():
        raw = changed.read(key, direct, revision["source"])
        index = main.Decisions(raw["decisions"])
        options = main.choices(index, attempts)
        for arm in arms:
            ledger = raw["ledgers"][arm]
            events = [e for e in ledger["events"] if e["type"] == "pass"]
            legs = {q["id"]: q for q in ledger["legs"]}
            aligned = main.pair(events, refs, times=("from", "t"))
            joined = {refs[j]["id"]: events[i] for i, j in aligned}
            require(len(joined) == len(aligned) == len({e["id"] for e in joined.values()}), "reused pass")
            rows = []
            for r, m in zip(refs, moves, strict=True):
                e = joined.get(r["id"])
                leg = legs.get(e["id"]) if e else None
                rows.append(main.evaluate_motion(r, m, e, leg, gap.get(r["id"])))
            results[arm] = dict(rows=rows, options=options, third=main.support(windows, ledger, joined),
                                totals=dict(pred=len(events), ledger=len(legs), valid=sum(q["valid"] for q in legs.values()),
                                            move=sum(bool(q["move"]) for q in legs.values()),
                                            pressure=sum(bool(q["space"]) for q in legs.values()),
                                            turns=sum(bool(q["third"]) for q in legs.values())),
                                owners=raw["owners"], outside=raw["outside"])
    return dict(stamp=revision, variants=results)


def read(key, revision):
    data = load(FOLDER / (key + ".json"))
    require(data["stamp"] == stamp(key, revision), "different contact inputs")
    return data


if __name__ == "__main__":
    t = monotonic()
    code, initial = version(), main.version()
    for key in main.replay.keys():
        original = main.read(key, initial)
        path = FOLDER / (key + ".json")
        if not path.exists():
            save(path, score(key, original, stamp(key, code)))
        d = read(key, code)
        print(key, [q["totals"]["pred"] for q in d["variants"].values()], round(monotonic()-t, 1), flush=True)
    require(code == version() and initial == main.version(), "different scoring rules")

