"""Compare ID-linked regular-season output with two additional record books.

The second book is used for source agreement, never to replace a primary
reference. Nulls stay missing. A held game disqualifies the whole affected
player-season, including a runner observed only on base. Counts of these
exclusions are retained. This is not a test of video-based identification.
"""
from __future__ import annotations

from fractions import Fraction
import hashlib
import json
import re

from common import CACHE, OUT, RAW, load, save

FOLDER = RAW / "yearbook"
YEARS = (2023, 2024, 2025, 2026)
CORE = {"batters": ("ab", "hits", "hr", "so", "bbh"),
        "pitchers": ("bf", "hits", "hr", "so", "bbh", "outs")}
EXTRA = {"batters": ("runs", "rbi"), "pitchers": ()}
SHARED = {"batters": ("pa", "ab", "hits", "hr", "runs", "rbi"),
          "pitchers": ("hits", "hr", "so", "bbh", "outs")}


def natural(n):
    if not re.fullmatch(r"[0-9]+", str(n)):
        raise ValueError("expected a nonnegative count")
    return int(n)


def ip_outs(value):
    """Baseball's 1 2/3 innings means five outs. Do not parse IP as decimal."""
    if not re.fullmatch(r"[0-9]+(?: [12]/3)?|[12]/3", value):
        raise ValueError(value)
    count = 3 * sum(Fraction(p) for p in value.split())
    if count.denominator != 1:
        raise ValueError(value)
    return int(count)


def keyed(rows, key, role):
    out = {}
    for r in rows:
        pid = str(natural(r[key]))
        if pid in out or len(pid) != 5:
            raise ValueError(("duplicate or unexpected athlete ID", pid))
        line = dict(hits=natural(r["H"]), hr=natural(r["HR"]))
        if "BB" in r:
            line.update(so=natural(r["SO"]), bbh=natural(r["BB"])+natural(r["HBP"]))
        if role == "batters":
            line.update(ab=natural(r["AB"]), pa=natural(r["PA"]),
                        runs=natural(r["R"]), rbi=natural(r["RBI"]))
        elif "TBF" in r:
            line.update(outs=natural(r["OUTS"]), bf=natural(r["TBF"]))
        else:
            line.update(outs=ip_outs(r["IP"]))
        if line["hr"] > line["hits"]:
            raise ValueError("inconsistent reference line")
        out[pid] = line
    return out


def primary():
    # Read the embedded data only. No HTML parsing, script execution or network.
    source = (FOLDER / "season.txt").read_text(encoding="utf8")
    _, data = source.split('id="kbo-data">')
    return json.loads(data.split("</script>", 1)[0])


def book(source, role, year):
    part = source["bat" if role == "batters" else "pit"]
    cols = part["cols"]
    data = (dict(zip(cols, r, strict=True)) for r in part["rows"] if r[cols.index("Season")] == year)
    return keyed(data, "Id", role)


def secondary(role, year):
    rows = load(FOLDER / ("hitters.json" if role == "batters" else "pitchers.json"))["data"]
    return keyed((r for r in rows if r["year"] == year), "playerId", role)


def active(rows, role):
    key = "pa" if role == "batters" else "bf"
    return {pid: line for pid, line in rows.items() if line.get(key, 1) > 0}


def diff(predicted, reference, fields):
    for field in fields:
        v = predicted.get(field)
        yield None if v is None else v - reference[field]


def audit_sources(a, b, role):
    shared = a.keys() & b.keys()
    fields = SHARED[role]
    counts = {f: sum(a[k][f] == b[k][f] for k in shared) for f in fields}
    exact = sum(all(v == 0 for v in diff(a[k], b[k], fields)) for k in shared)
    return dict(primary=len(a), second=len(b), shared=len(shared), exact=exact, fields=counts)


def evaluate(rows, projected, role):
    ref = active(rows, role)
    held = set(projected["inHeld"])
    eligible = ref.keys() - held
    estimates = projected["totals"]
    core = CORE[role]
    fields = core + EXTRA[role]
    present = eligible & estimates.keys()
    errors = {pid: dict(zip(fields, diff(estimates[pid], ref[pid], fields), strict=True)) for pid in present}
    complete = {k for k, d in errors.items() if all(d[f] is not None for f in core)}
    exact = {k for k in complete if all(errors[k][f] == 0 for f in core)}
    stats = {}
    for field in fields:
        data = [d[field] for d in errors.values() if d[field] is not None]
        stats[field] = dict(known=len(data), exact=data.count(0), lower=sum(v < 0 for v in data),
                            higher=sum(v > 0 for v in data), absolute=sum(map(abs, data)),
                            maximum=max(map(abs, data), default=None))
    # The primary denominator only counts active reference athletes. A substitute
    # runner with zero PA can still appear in a product table.
    return dict(active=len(ref), held=len(ref)-len(eligible), eligible=len(eligible), present=len(present),
                complete=len(complete), exact=len(exact), inactive=len(rows)-len(ref),
                extraIDs=len(estimates.keys()-rows.keys()), fields=stats)


def score(year, source):
    doc = load(CACHE / "kbo-lines" / f"{year}.json")
    if doc["revision"] != hashlib.sha256((OUT / "kbo-lines-implementation.json").read_bytes()).hexdigest():
        raise ValueError("different parser in player totals")
    if doc["year"] != year or doc["accepted"]+doc["excluded"] != 720:
        raise ValueError("wrong season")
    refs = {role: book(source, role, year) for role in CORE}
    if sum(q["pa"] for q in refs["batters"].values()) != sum(q["bf"] for q in refs["pitchers"].values()):
        raise ValueError("inconsistent PA/BF in season book")
    result = dict(year=year)
    for role, rows in refs.items():
        record = evaluate(rows, doc[role], role)
        record["agreement"] = None
        if year < 2026:
            other = secondary(role, year)
            record["agreement"] = audit_sources(active(rows, role), active(other, role), role)
        result[role] = record
        print(year, role, record["exact"], "/", record["complete"], "of", record["active"],
              "held", record["held"], "extra", record["extraIDs"], flush=True)
    save(OUT / "yearbook" / f"{year}.json", result)


if __name__ == "__main__":
    source = primary()
    for season in YEARS:
        score(season, source)

