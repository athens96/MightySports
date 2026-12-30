"""Local, typed reading of the 2021 pitch companion. No network access."""
from __future__ import annotations

import csv
import math

from common import RAW, OUT, file_hash, load

FILES = ("Pitcher_Motion_Data.csv", "Pitcher_Motion_Data_Part_2.csv",
         "Pitcher_Motion_Data_Statcast_Companion.csv")
THROWS = ("L", "R")
CODES = ("FF", "SI", "SL", "CU", "CH", "FS")


def table(i=2):
    key = "pitchmotion/" + FILES[i]
    path = RAW/key
    record = load(OUT/"pitchmotion-inputs.json")[key]
    if record["size"] != path.stat().st_size or record["digest"] != file_hash(path):
        raise ValueError("PitcherMotion source mismatch")
    return path


def pitch_id(row):
    return int(row["pitcher"]), row["pitch_type"], int(row["pitch_id"])


def address(row):
    return int(row["game_pk"]), int(row["at_bat_number"]), int(row["pitch_number"])


def companion():
    with table().open(encoding="latin-1", newline="") as f:
        values = list(csv.DictReader(f))
    if (len(values) != 23576 or len({address(r) for r in values}) != len(values)
            or len({pitch_id(r) for r in values}) != len(values)):
        raise ValueError("companion key conflict")
    games = {}
    for r in values:
        key = address(r)[0]
        info = r["game_date"], r["home_team"], r["away_team"]
        if games.setdefault(key, info) != info or info[1] != "TB" or r["game_type"] != "R":
            raise ValueError("different fixture")
        if r["p_throws"] not in THROWS or r["game_year"] != "2021":
            raise ValueError("expected 2021 throws")
    if len(games) != 81:
        raise ValueError("incomplete schedule")
    return sorted(values, key=lambda r: (r["game_date"], *address(r)))


def measured(row):
    return row["pitch_type"] in CODES and all(row[k] not in ("", "NA") and
        math.isfinite(float(row[k])) for k in ("release_spin_rate", "spin_axis"))

