"""Compare rounded scoreboard inputs with local MLB decimal readings.

Structured observations only. The Statcast codes and speed digits here are
known, so no OCR, pitcher identification or intent metric is inferred.
"""
import json
import math
from pathlib import Path
import subprocess

from diamond_pitch import address, companion

K = 1.609344
TYPES = {"SL": "슬라이더", "FF": "포심 패스트볼", "FC": "커터",
         "SI": "싱커", "CH": "체인지업", "CU": "커브"}


def adjacent(a, b):
    if a is None or b is None:
        return False
    x, y = address(a), address(b)
    return (x[:2] == y[:2] and x[2] + 1 == y[2]
            and all(a[k] == b[k] for k in
                    ("pitcher", "batter", "inning", "inning_topbot", "outs_when_up")))


def changed(a, b):
    return adjacent(a, b) and tuple(int(b[k])-int(a[k]) for k in ("balls", "strikes")) in (
        (1, 0), (0, 1))


def pairs(rows, mode, confirmed):
    """Require two observable count changes for the viewer-like subset.

    The following row serves only as a reference for the preceding count.
    Pass the two to five already observed speeds and codes to the reader.
    """
    window = []
    last = None
    for i, row in enumerate(rows):
        if not adjacent(last, row):
            window = []
        last = row
        if row["release_speed"] == "NA" or (confirmed and
                (i+1 == len(rows) or not changed(row, rows[i+1]))):
            window = []
            continue
        mph = float(row["release_speed"])
        unit = ("mph" if address(row)[-1] % 2 else "kmh") if mode == "mixed" else mode
        reading = math.floor((mph if unit == "mph" else mph*K) + .5)
        if not 50 <= reading <= (99 if unit == "mph" else 200):
            window = []
            continue
        window = [*window[-4:], (unit, reading, row["pitch_type"], mph)]
        if len(window) >= 2:
            yield window


READER = """
import fs from 'node:fs'
import { bb } from './tools/sources.mjs'
const {pitchReading,pitchMix} = await import(new URL('watch-pitches.mjs', bb))
const batches = JSON.parse(fs.readFileSync(0, 'utf8'))
console.log(JSON.stringify(batches.map(seq => {
  const rows=seq.map(([unit,n,code])=>pitchReading(unit,n,code))
  const mix=pitchMix(rows)
  return [mix.difference,mix.varied,mix.repeated,rows.at(-1).type]
})))
"""


def check(rows, mode, confirmed):
    tests = list(pairs(rows, mode, confirmed))
    returned = subprocess.run(
        ["node", "--input-type=module", "-e", READER], cwd=Path(__file__).resolve().parents[1],
        input=json.dumps([[pitch[:3] for pitch in seq] for seq in tests]), capture_output=True,
        check=True, text=True)
    reference = reported = over = missed = wrong_way = repeats = wrong_type = 0
    naive = naive_over = 0
    for seq, (delta, varied, repeated, label) in zip(tests, json.loads(returned.stdout), strict=True):
        actual = (seq[-1][3] - seq[-2][3])*K
        real = abs(actual) >= 10
        reference += real
        naive += abs(delta) >= 10
        naive_over += abs(delta) >= 10 and not real
        reported += varied
        over += varied and not real
        missed += real and not varied
        wrong_way += varied and actual*delta <= 0
        code = seq[-1][2]
        streak = 0
        if code in TYPES:
            for pitch in reversed(seq):
                if pitch[2] != code:
                    break
                streak += 1
        wrong_type += label != TYPES.get(code) or streak != repeated
        repeats += repeated > 1
    return dict(mode=mode, require_two_count_changes=confirmed, pairs=len(tests), reference=reference,
                rounded=naive, rounded_over=naive_over, reported=reported, over=over,
                missed=missed, wrong_way=wrong_way, repeats=repeats, wrong_type=wrong_type)


def main():
    rows = companion()
    cases = [check(rows, mode, needed)
             for needed in (False, True) for mode in ("mph", "kmh", "mixed")]
    print(json.dumps(dict(games=len({address(r)[0] for r in rows}), pitches=len(rows),
                          cases=cases), indent=2))
    for case in cases:
        assert 0 < case["reported"] <= case["reference"] < case["pairs"]
        assert case["repeats"] and not (case["over"] or case["wrong_way"] or case["wrong_type"])


if __name__ == "__main__":
    main()
