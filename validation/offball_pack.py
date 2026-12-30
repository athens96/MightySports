"""Only aggregate tables and the match-to-match variation enter the report."""
from __future__ import annotations

from collections import Counter
import math
import time

from common import OUT, load, file_hash, save, ratio
from court_uncertainty import GameDraws
from matchers import describe
import offball_score as main
import offball_adjust as extra
from offball_source import require, TYPES

TAG = "offball"
FILE = OUT / TAG / "summary.json"
ARMS = ("skill-10-observed", "skill-5-observed", "wide", "long",
        "skill-10-all", "skill-5-all", "completeLong")
OUTCOMES = ("link", "tight", "ledger", "valid", "move", "pressure", "direct", "known",
            "seenSpace", "measured", "comparable")
METRICS = ("displacement", "progress", "origin", "destination", "space", "arrival",
           "frozen", "providerDelta", "toProvider")
FILES = ("run-scope", "run-types", "run-candidates", "run-receivers", "run-errors", "run-third", "run-source")
BASELINE = ARMS[0]


def total(rows, omit=()):
    c = Counter()
    for r in rows:
        c.update({k: v for k, v in r.items() if k not in omit})
    return dict(c)


def validate_scope(s, labels):
    require(s["named"]+s["unknown"] == s["total"] and s["named"] == s["unique"]+s["ambiguous"]+s["without"]
            and s["complete"] <= s["named"] and set(labels) == set(TYPES), "missing pass attempts")
    require(sum(r["moves"] for r in labels.values()) == s["movements"] and
            sum(r["linked"] for r in labels.values()) == s["unique"] and s["ambiguous"] == 0,
            "ambiguous targets must be resolved or excluded")
    for r in labels.values():
        require(0 <= r["caught"] <= r["received"] <= r["targeted"] <= r["moves"] and
                r["linked"] + r["prior"] + r["after"] == r["targeted"] and
                r["caught"] <= r["linked"] <= r["same"] <= r["active"] <= r["moves"],
                "inconsistent target")


def validate_picks(rows, s):
    for h in main.LEADS:
        r = {q["group"]: q for q in rows if q["lead"] == h}
        require(len(r) == sum(q["lead"] == h for q in rows) and set(r) <= set(main.WHO), "duplicated category")
        require(r["run"]["n"] == s["unique"] and r["other"]["n"] + s["unique"] == s["named"],
                "passing population changed")
        sub = total([item for k, item in r.items() if k in TYPES], ("lead", "group"))
        require(all(r["run"][k] == v for k, v in sub.items()), "double-counted run type")
        for q in r.values():
            require(sum(q[k] for k in main.STATES) == q["n"] and
                    0 <= q["first"] <= q["three"] <= q["shown"] <= q["available"] <= q["n"] and
                    max(q["nearest"], q["forward"]) <= q["shown"] and
                    q["readMoving"] <= q["moving"] <= q["n"] and q["readMoving"] <= q["available"] and
                    q["kept"] + q["onlyEarly"] == q["thenFirst"] <= q["both"] <= q["available"] and
                    q["kept"] + q["onlyAtRelease"] == q["nowFirst"] <= q["both"] and
                    q["thenFirst"] <= q["first"], "candidate ranking")


def choices(bygame, draws):
    out = {}
    for ahead in main.LEADS:
        grid = {}
        lists = [{q["group"]: q for q in a["options"] if q["lead"] == ahead} for a in bygame]
        for k in main.WHO:
            rows = [Counter(r.get(k, {})) for r in lists]
            current = total(rows, ("lead", "group"))

            def vals(field, denom="n"):
                return [(q[field], q[denom]) for q in rows]

            grid[k] = dict(**current, top=draws.rate(vals("first")),
                           ready=draws.rate(vals("available")),
                           leadDelta=draws.delta(vals("thenFirst", "both"), vals("nowFirst", "both")),
                           nearDelta=draws.delta(vals("first"), vals("nearest")))
        out[str(ahead)] = grid
    return out


def third(bygame, draws):
    out = {}
    for kind in main.LEVELS:
        rows = [q["third"][kind] for q in bygame]
        for value, match in zip(rows, bygame, strict=True):
            require(0 <= value["hit"] <= value["shared"] <= value["paired"] <=
                    min(value["first"], value["last"]) <= max(value["first"], value["last"]) <= value["ref"]
                    and value["followed"] <= min(value["onward"], value["hit"]) and
                    value["hit"] <= value["pred"] == match["totals"]["turns"], "third player")
        out[kind] = dict(**total(rows), recall=draws.rate((r["hit"], r["ref"]) for r in rows),
                         precision=draws.rate((r["hit"], r["pred"]) for r in rows))
    for field in ("hit", "paired", "shared", "ref", "onward"):
        count = {k: q[field] for k, q in out.items()}
        require(count["overlap"] <= min(count["label"], count["geometry"]) and
                count["label"] + count["geometry"] - count["overlap"] <= count["fast"], "conflicting labels")
    return out


def stats(rows):
    count = {k: sum(q[k] for q in rows) for k in OUTCOMES}
    count.update(n=len(rows), positives=sum(q["seenSpace"] and q["gapRef"] >= 1.5 for q in rows),
                 bothHigh=0, referenceHigh=0, calledHigh=0, switches=0)
    for q in rows:
        if q["comparable"]:
            app, ref = q["gapApp"], q["gapRef"]
            count["bothHigh"] += int(app >= 1.5 and ref >= 1.5)
            count["referenceHigh"] += int(ref >= 1.5)
            count["calledHigh"] += int(app >= 1.5)
            count["switches"] += int((app >= 1.5 and ref < 0) or (ref >= 1.5 and app < 0))
    require(count["comparable"] <= count["measured"] <= count["move"] <= count["valid"] <= count["ledger"]
            <= count["link"] <= count["n"] and count["comparable"] <= count["pressure"] <= count["move"]
            and count["bothHigh"] <= count["referenceHigh"] <= count["positives"] <= count["seenSpace"]
            and count["bothHigh"] <= count["calledHigh"] <= count["comparable"], "reception coverage")
    metrics = {k: describe([r[k] for r in rows]) for k in METRICS}
    require(all(metrics[k]["n"] == count["measured"] for k in METRICS[:4]) and
            all(metrics[k]["n"] == count["comparable"] for k in METRICS[4:7]), "missing error values")
    return dict(count=count, metrics=metrics)


def paired(arm, base):
    same = ("known", "seenSpace", "gapRef", "coords", "direct", "providerDelta")
    require(all(all(a[k] == b[k] for k in same) for a, b in zip(arm, base, strict=True)), "different pass IDs")
    pick = [i for i, (a, b) in enumerate(zip(arm, base, strict=True)) if a["measured"] and b["measured"]]
    common = [i for i in pick if arm[i]["comparable"] and base[i]["comparable"]]
    return dict(all=arm, tight=[q for q in arm if q["tight"]], detected=[q for q in arm if q["direct"]],
                observed=[arm[i] for i in pick], usual=[base[i] for i in pick],
                common=[arm[i] for i in common], previous=[base[i] for i in common])


def movement(bygame, standard, draws, files, arm, keys):
    per = [paired(q["rows"], ref["rows"]) for q, ref in zip(bygame, standard, strict=True)]
    summaries = {}
    for mode in per[0]:
        series = [m[mode] for m in per]
        results = [stats(rows) for rows in series]
        for key, row in zip(keys, results, strict=True):
            files["run-receivers"].append(dict(game=key, arm=arm, group=mode, **row["count"]))
            for name, item in row["metrics"].items():
                files["run-errors"].append(dict(game=key, arm=arm, group=mode, field=name, **item))
        aggregate = stats([r for group in series for r in group])
        require(total([r["count"] for r in results]) == aggregate["count"], "nonadditive matches")

        def bounds(num, den):
            return draws.rate((r["count"][num], r["count"][den]) for r in results)

        summaries[mode] = dict(**aggregate, coverage=bounds("measured", "n"),
                               found=bounds("bothHigh", "referenceHigh"), correct=bounds("bothHigh", "calledHigh"))
    return summaries


def scores(games, keys):
    require(len(keys) == len(games) == len(set(keys)) and len(keys) > 0, "offball match list")
    files = {name: [] for name in FILES}
    names = [load(main.BASE / (k + ".json"))["title"] for k in keys]
    sources = []
    for k, d in zip(keys, games, strict=True):
        require(k == d["stamp"]["key"] and set(d["variants"]) == set(ARMS), "unpaired experiment")
        validate_scope(d["scope"], d["counts"])
        files["run-scope"].append(dict(game=k, **d["scope"]))
        files["run-types"].extend(dict(game=k, kind=key, **v) for key, v in d["counts"].items())
        files["run-source"].extend(dict(game=k, **row) for row in d["scan"])
        scan = d["scan"]
        require([q["shift"] for q in scan] == list(range(-5, 6)) and
                len({r["both"] for r in scan}) == 1, "offset scan")
        mid = scan[5]
        counts = total([r["coords"] for r in d["variants"][BASELINE]["rows"]])
        require((counts["expected"], counts["both"], counts["close"]) ==
                (mid["total"], mid["available"], mid["near"]), "coordinate join")
        best = min(scan, key=lambda r: (r["commonMedian"], abs(r["shift"]), r["shift"]))
        sources.append(dict(**mid, best=best["shift"], medians=[r["commonMedian"] for r in scan]))
        for name, match in d["variants"].items():
            require(len(match["rows"]) == d["scope"]["complete"], "wrong number of pass labels")
            validate_picks(match["options"], d["scope"])
            files["run-candidates"].extend(dict(game=k, arm=name, **q) for q in match["options"])
            files["run-third"].extend(dict(game=k, arm=name, group=group, **s)
                                       for group, s in match["third"].items())
        require(d["variants"]["wide"]["options"] == d["variants"]["long"]["options"],
                "future event affected current option list")
    draws = GameDraws(len(games))
    result = dict(games=keys, names=names, scope=total([g["scope"] for g in games]),
                  kinds={k: total([g["counts"][k] for g in games]) for k in TYPES},
                  sources=sources, arms={})
    baseline = [g["variants"][BASELINE] for g in games]
    for a in ARMS:
        batch = [g["variants"][a] for g in games]
        checks = total([m["totals"] for m in batch])
        rows = [dict(link=sum(r["link"] for r in m["rows"]),
                     measured=sum(r["measured"] for r in m["rows"]),
                     denominator=len(m["rows"]), third=m["third"]["label"],
                     picks=[next(item for item in m["options"] if item["group"] == "run" and
                                 item["lead"] == h) for h in main.LEADS]) for m in batch]
        entry = dict(total=checks, choices=choices(batch, draws), games=rows,
                     third=third(batch, draws), motion=movement(batch, baseline, draws, files, a, keys))
        if "owners" in batch[0]:
            entry.update(owners=sum(m["owners"] for m in batch), outside=sum(m["outside"] for m in batch))
        result["arms"][a] = entry
    return result, files


def hashes():
    return [file_hash(root / (key + ".json")) for root in (main.FOLDER, extra.FOLDER)
            for key in main.replay.keys()]


def build():
    keys = main.replay.keys()
    require(len(keys) == 20, "missing SkillCorner game")
    original, revision = main.version(), extra.version()
    evidence = hashes()
    games = []
    for key in keys:
        row = main.read(key, original)
        additional = extra.read(key, revision)
        row["variants"].update(additional["variants"])
        games.append(row)
    data, files = scores(games, keys)
    require(evidence == hashes() and original == main.version() and revision == extra.version(),
            "off-ball evidence changed")
    result = dict(evidence=evidence, pack=file_hash(main.HERE / "offball_pack.py"), data=data, files=files)
    save(FILE, result)
    return data


def record():
    doc = load(FILE)
    require(doc["pack"] == file_hash(main.HERE / "offball_pack.py") and doc["evidence"] == hashes() and
            tuple(doc["files"]) == FILES and doc["data"]["games"] == main.replay.keys(), "off-ball evidence")
    return doc


def collect():
    return record()["data"]


def csv_files():
    return {k + ".csv": rows for k, rows in record()["files"].items()}


if __name__ == "__main__":
    start = time.monotonic()
    data = build()
    print(data["scope"], round(time.monotonic()-start, 1))
    for k, row in data["arms"].items():
        choice = row["choices"]["0"]["run"]
        print(k, choice["n"], choice["available"], choice["first"], row["third"]["label"]["hit"],
              row["third"]["label"]["pred"], row["motion"]["all"]["count"]["measured"])

