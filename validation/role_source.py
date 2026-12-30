"""SoccerCPD data boundaries. Read two pinned binary tables as inert, literal data."""
from __future__ import annotations

import csv
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
import pickletools

import numpy as np
from common import RAW, file_hash

BASE = RAW / "roledata" / "data"
SAMPLE = 17985
SOURCES = {
    "activity_records.csv": "99c9669b86c9f01556ecb5ecb3cb9bc982657abc178a166e26cfe6f8b5b5e4d4",
    "outliers.csv": "1d984873db428dd6246de2502626f28666cf74c8ff364dba535c147cf32f7de6",
    "player_records.csv": "e0e85cfc83d960bb22a5470b8edba580b6a00ddca1c6b509a215881fa1afa1d7",
    "player_periods.pkl": "9ca1f7d405a5649fc08f12b0783edd5fc2c22b976598b6a49b2aa4ec9835f007",
    "ugp/17985.ugp": "242bc36dfdcc5dd6d5abcc8a27ecbd88e6dc832fc3701ee66ffc29d3e0b946d8",
    "role_periods.csv": "f8d94a9e745934bb087475a2fffa36c50beb8619a07235939dc4fcb6967e024f",
    "role_records.csv": "1b06abc4e85f298df3b457dfddeacb6afbff2a442b46d92455f7fdb326fd0071",
    "role_tags_true.csv": "90c5ac34e02d03498cf14096186531c0ca3f4b56613d7d6cc44390b04f4ec1cd",
}


def source(name: str) -> Path:
    path = BASE / name
    if file_hash(path) != SOURCES[name]:
        raise ValueError("SoccerCPD input changed: " + name)
    return path


def read(table):
    with source(table + ".csv").open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def require(ok, name):
    if not ok:
        raise ValueError("SoccerCPD: " + name)


def tokens(name, expected):
    # No pickle.load(s), pandas.read_pickle, imports or calls encoded in the input.
    # A digest mismatch stops before tokenization. Only numeric/bytes literals are used.
    seq = [(op.name, val) for op, val, _ in pickletools.genops(source(name).read_bytes())]
    require(len(seq) == expected and seq[0] == ("PROTO", 5) and seq[-1][0] == "STOP", "binary schema")
    return seq


def schedule():
    data = tokens("player_periods.pkl", 100540)
    fields = [s for op, s in data[100456:100473] if op == "SHORT_BINUNICODE"]
    require(fields == ["activity_id", "player_period", "type", "session", "gametime",
                       "start_dt", "end_dt", "duration", "player_ids"], "lineup fields")
    activity = [val for op, val in data[108:4200] if op.startswith("BININT")][:3988]
    require([k for k, a in enumerate(activity) if a == SAMPLE] == list(range(3324, 3329)), "lineup key")
    times = np.frombuffer(data[100303][1], dtype="<i8").reshape(2, 3988)
    duration = np.frombuffer(data[100351][1], dtype="<f8")
    indices = [i for i, (op, val) in enumerate(data) if op == "EMPTY_LIST"]
    require(len(indices) == 3992, "lineup array")
    rows = []
    for k in range(3324, 3329):
        ids = []
        for op, val in data[indices[k+1]+3:indices[k+2]]:
            if op == "BININT2":
                ids.append(val)
            if op == "SHORT_BINBYTES":
                require(len(val) == 8, "substitute id")
                ids.append(int.from_bytes(val, "little"))
        require(len(set(ids)) == len(ids) == (13 if k == 3324 else 10), "roster size")
        start, end = times[:, k]
        require((end - start) / 1e9 == duration[k] + (900 if k == 3324 else 0) and not start % 10**9 and not end % 10**9, "clock")
        rows.append((int(start // 10**8), int(end // 10**8), tuple(sorted(ids))))
    require({p for _, _, ids in rows[1:] for p in ids} == set(rows[0][2]), "roster mismatch")
    require(rows[0][0] == rows[1][0] and rows[0][1] == rows[-1][1], "scheduled clock")
    require([hi - lo for lo, hi, _ in rows[1:]] == [27600, 7800, 16200, 4800], "lineup durations")
    require(rows[2][0] - rows[1][1] == 9000 and rows[2][1] == rows[3][0] and
            rows[3][1] == rows[4][0], "halftime and subs")
    return rows[1:]


def sensors():
    data = tokens("ugp/17985.ugp", 385)
    fields = [s for op, s in data if op == "SHORT_BINUNICODE"]
    start = fields.index("player_id")
    require(fields[start:start+9] == ["player_id", "session", "gametime", "unixtime", "player_period",
                                     "duration", "x", "y", "speed"], "sensor columns")
    require(data[58][0] == "BYTEARRAY8" and data[332][0] == "BINBYTES", "raw arrays")
    a, s, t, u, p, _, x, y, _ = np.frombuffer(data[58][1], dtype="<f8").reshape(9, 635855)
    ns = np.frombuffer(data[332][1], dtype="<i8")
    require(np.all(ns % 10**8 == 0) and np.array_equal(ns / 1e9, u), "different clocks")
    require(all(np.isnan(i).all() for i in (s, t, p)), "unexpected session field")
    require(np.all(a == np.round(a)) and np.isfinite([x, y]).all(), "sensor ids and coordinates")
    return a.astype(int), ns // 10**8, x, y


@dataclass(frozen=True)
class Run:
    half: int
    start: int  # tenths elapsed at the left (open) edge
    shirts: tuple[int, ...]
    points: np.ndarray  # tenths by athletes by xy, metres; missing is NaN

    @property
    def n(self):
        return len(self.points)


def sample():
    # No role tags, predicted period boundaries, or form estimates are involved.
    players = {int(q["player_id"]): int(q["squad_num"]) for q in read("player_records")
               if q["activity_id"] == str(SAMPLE)}
    record, = [q for q in read("activity_records") if q["activity_id"] == str(SAMPLE)]
    require(record["rotated_session"] == "1" and len(players) == len(set(players.values())) == 13,
            "orientation and identities")
    require(not any(q["activity_id"] == str(SAMPLE) for q in read("outliers")), "source outliers")
    periods = schedule()
    a, clock, x, y = sensors()
    require(set(a.tolist()) == set(players), "players and tracking")
    result = []
    for j, (lo, hi, roster) in enumerate(periods):
        half = 2 if j else 1
        start = lo - periods[half-1][0]
        pts = np.full((hi-lo, 10, 2), np.nan)
        shirts = tuple(players[p] for p in roster)
        for col, actor in enumerate(roster):
            where = (a == actor) & (clock > lo) & (clock <= hi)
            idx = clock[where] - lo - 1
            require(len(idx) > 0 and np.all(np.diff(idx) > 0), "duplicate/inverted sensor rows")
            # Match.rotate_pitch uses a 108 x 72 m canvas with y upwards.
            # Normalize both halves to increasing x, convert y to screen coordinates.
            pts[idx, col, 0] = (10800 - x[where] if half == 1 else x[where]) * (105 / 10800)
            pts[idx, col, 1] = (y[where] if half == 1 else 7200 - y[where]) * (68 / 7200)
        result.append(Run(half, start, shirts, pts))
    require(sum(q.n for q in result) == 56400, "tracking span")
    return result


@dataclass(frozen=True)
class Period:
    activity: int
    club: int
    index: int
    half: int
    lo: int
    hi: int
    formation: str
    roles: dict[int, str]
    points: dict[int, tuple[float, float]]

    @property
    def key(self):
        return self.activity, self.index

    def minutes(self):
        return ((self.activity, self.half, m) for m in range(self.lo, self.hi))


def expand(periods):
    rows = {}
    for row in periods:
        require(0 <= row.lo < row.hi <= 65 and row.half in (1, 2), "minute boundaries")
        for key in row.minutes():
            require(key not in rows, "overlapping role periods")
            rows[key] = row
    return rows


def grouped(items):
    out = defaultdict(list)
    for row in items:
        out[int(row["activity_id"]), int(row["role_period"])].append(row)
    return out


def tables():
    labels = grouped(read("role_tags_true"))
    matches = {k[0] for k in labels}
    club = {int(row["activity_id"]): int(row["team_id"]) for row in read("activity_records")
            if int(row["activity_id"]) in matches}
    require(len(club) == len(matches) == 28 and len(set(club.values())) == 18, "expert sample")
    source_rows = grouped(read("role_records"))
    boundaries = {k: v[0] for k, v in grouped(read("role_periods")).items() if k[0] in matches}
    def make(key, rows, bounds, coords):
        form, = {r["formation"] for r in rows}
        require(all(r["session"] == bounds["session"] for r in rows), "different half")
        roles = {int(r["squad_num"]): r["aligned_role"].strip() for r in rows
                 if r["aligned_role"].strip() not in ("", "GK")}
        require(len(roles) == sum(r["aligned_role"].strip() not in ("", "GK") for r in rows),
                "duplicate shirt")
        xy = {}
        if coords:
            xy = {int(r["squad_num"]): (52.5 + float(r["x"]) / 100, 34 - float(r["y"]) / 100) for r in rows}
            require(set(xy) == set(roles) and np.isfinite(list(xy.values())).all(), "position summary")
        else:
            require(len({(r["start_time"], r["end_time"]) for r in rows}) == 1, "expert duration")
        return Period(key[0], club[key[0]], key[1], int(bounds["session"]), int(bounds["start_time"]),
                      int(bounds["end_time"]), form, roles, xy)

    expert = [make(k, v, v[0], False) for k, v in sorted(labels.items())]
    summaries = [make(k, source_rows[k], v, True) for k, v in sorted(boundaries.items())]
    truth = expand(expert)
    offline = expand(summaries)
    require(len(expert) == 156 and len(summaries) == 152 and len(truth) == 2680 and
            truth.keys() == offline.keys(), "minutes must join one to one by match, half, minute")
    return expert, summaries

