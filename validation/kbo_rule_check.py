"""Post-hoc sensitivity check for attribution of interrupted KBO PAs.

Rule definitions come from the 2026 KBO playing rules, 9.15(b) & 9.16(h).
Do not alter product results. Compute candidate deltas exclusively from raw
pre-pitch counts and observed substitutions before consulting the record book.
"""
from __future__ import annotations

from collections import Counter
from copy import deepcopy

import duckdb

from common import CACHE, OUT, RAW, load, save
from score_kbo_lines import CORE, YEARS, active, book, evaluate, primary

WALK_COUNTS = {(2, 0), (2, 1), (3, 0), (3, 1), (3, 2)}
FIELDS = {"batters": ("ab", "so"), "pitchers": ("bf", "bbh")}


def candidates(year):
    with duckdb.connect(config={"threads": 1}) as db:
        db.from_parquet(str(RAW / "kbo/v0" / f"kbo_pbp_{year}.parquet")).create_view("pitches")
        changes = db.sql("""
            with trace as (
              select game_pk, at_bat_number, balls, strikes,
                   lag(batter) over w as b0, batter, lag(pitcher) over w as p0, pitcher,
                   last_value(events) over (partition by game_pk, at_bat_number order by pitch_number
                       rows between unbounded preceding and unbounded following) as result
              from pitches window w as (partition by game_pk, at_bat_number order by pitch_number)
            )
            select * from trace where b0 != batter or p0 != pitcher order by game_pk, at_bat_number
        """).fetchall()
    if len({r[:2] for r in changes}) != len(changes):
        raise ValueError("multiple substitution points require individual review")
    answer = {role: [] for role in CORE}
    counts = Counter()
    for game, pa, balls, strikes, b0, b1, p0, p1, outcome in changes:
        counts["batters"] += int(b0 != b1)
        counts["pitchers"] += int(p0 != p1)
        if b0 != b1 and strikes == 2 and outcome == "strikeout":
            answer["batters"].append((game, pa, balls, strikes, b0, b1))
        if p0 != p1 and (balls, strikes) in WALK_COUNTS and outcome == "walk":
            answer["pitchers"].append((game, pa, balls, strikes, p0, p1))
    return counts, answer


def alternative(record, role, games, adjustments):
    changed = deepcopy(record)
    processed = []
    for game, pa, balls, strikes, old, new in adjustments:
        if game not in games:
            continue
        table = changed["totals"]
        if old not in table or new not in table:
            raise ValueError("an interrupted PA involves an unknown ID")
        for field in FIELDS[role]:
            table[old][field] += 1
            table[new][field] -= 1
            if table[new][field] < 0:
                raise ValueError("impossible attribution")
        processed.append(dict(game=game, atBat=pa, balls=balls, strikes=strikes))
    for field in FIELDS[role]:
        if sum(x[field] for x in table.values()) != sum(x[field] for x in record["totals"].values()):
            raise ValueError("not count preserving")
    return changed, processed


def exact(rows, predicted, role):
    candidates = active(rows, role)
    eligible = set(candidates) - set(predicted["inHeld"])
    return {pid for pid in eligible if pid in predicted["totals"]
            and all(candidates[pid][k] == predicted["totals"][pid][k] for k in CORE[role])}


def score(year):
    counts, proposals = candidates(year)
    games = {r["id"] for r in load(CACHE / "kbo" / f"{year}.json")["accepted"]}
    totals = load(CACHE / "kbo-lines" / f"{year}.json")
    alternatives = {k: alternative(totals[k], k, games, proposals[k]) for k in CORE}
    reference = primary()
    baseline = load(OUT / "yearbook" / f"{year}.json")
    result = dict(year=year)
    for role, (option, cases) in alternatives.items():
        rows = book(reference, role, year)
        before = exact(rows, totals[role], role)
        after = exact(rows, option, role)
        evaluation = evaluate(rows, option, role)
        if baseline[role]["exact"] != len(before) or evaluation["exact"] != len(after):
            raise ValueError("different methods disagree")
        result[role] = dict(changes=counts[role], affected=len(proposals[role]), accepted=len(cases),
                            before=len(before), after=len(after), gained=len(after - before),
                            lost=len(before - after), cases=cases,
                            remaining={k: f["known"] - f["exact"] for k, f in evaluation["fields"].items()
                                       if k in CORE[role]})
        print(year, role, {k: v for k, v in result[role].items() if k != "cases"})
    save(OUT / "kbo-rules" / f"{year}.json", result)


if __name__ == "__main__":
    for year in YEARS:
        score(year)

