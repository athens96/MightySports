"""Replay Metrica Sports sample tracking and independently score detected passes.

Input format and sample coordinates: https://github.com/metrica-sports/sample-data
No annotation is consumed by the tracking reader or by the event detector.
"""

from __future__ import annotations

import argparse
import csv
import itertools
import json
import math
import statistics
import sys
from collections import defaultdict
from contextlib import ExitStack
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from football.game import counts
from football.possession import CoordinateLog, contact_radius

CREDIT = "https://github.com/metrica-sports/sample-data"
SIDES = {"Home": "H", "Away": "A"}


def table(root, game, suffix):
    return (root / f"Sample_Game_{game}_{suffix}.csv").open(encoding="utf-8-sig", newline="")


def pair(row, j):
    a = float(row[j] or "nan")
    b = float(row[j + 1] or "nan")
    if math.isnan(a) or math.isnan(b):
        return None
    if not (-0.4 <= a <= 1.4 and -0.4 <= b <= 1.4):
        raise ValueError("경기장 좌표는 미터로 바꾸기 전의 비율로 입력하세요.")
    return round(a * 105, 3), round(b * 68, 3)


def identified(players, ball, radius=1.8, margin=0.35):
    if not ball or not (0 <= ball[0] <= 105 and 0 <= ball[1] <= 68):
        return None
    nearest = sorted((math.dist(ball, p[7:]), p[0]) for p in players)
    if not nearest or nearest[0][0] > radius:
        return None
    if len(nearest) > 1 and nearest[1][0] - nearest[0][0] < margin:
        return None
    return nearest[0][1]


def samples(root, game, *, fps=10, start=0, end=math.inf):
    if not (1 <= fps <= 25 and 0 <= start <= end):
        raise ValueError("분석 구간이나 표본 속도를 확인하세요.")
    with ExitStack() as stack:
        readers, tracks = [], []
        for name in SIDES:
            f = stack.enter_context(table(root, game, f"RawTrackingData_{name}_Team"))
            reader = csv.reader(f)
            next(reader)
            ids = next(reader)
            titles = next(reader)
            if titles[:3] != ["Period", "Frame", "Time [s]"] or titles[-2] != "Ball":
                raise ValueError("Metrica 원본 시계열 헤더를 확인하세요.")
            tracks.append([(j, int(ids[j])) for j in range(3, len(ids) - 2, 2) if ids[j]])
            readers.append(reader)
        ids = [tag for side in tracks for _, tag in side]
        if len(set(ids)) != len(ids):
            raise ValueError("두 팀의 추적 번호가 중복됩니다.")
        last, bucket = -1, -1
        for rows in itertools.zip_longest(*readers):
            h, a = rows
            if h is None or a is None or h[:3] != a[:3]:
                raise ValueError("두 팀의 관측 시각이 다릅니다.")
            at = float(h[2])
            if not last < at <= 28800:
                raise ValueError("경기 시각 순서가 올바르지 않습니다.")
            last = at
            if at > end:
                break
            slot = math.floor((at - start) * fps + 1e-6)
            if at < start or slot == bucket:
                continue
            bucket = slot
            period = int(h[0])
            left, right = pair(h, -2), pair(a, -2)
            if left and right and math.dist(left, right) > 0.15:
                raise ValueError(f"{at}초에 두 팀의 공 위치가 다릅니다.")
            ball = left or right
            people = []
            # The first column in each sample team is the goalkeeper.
            # The box is only for a to-scale plan view, never a camera pixel.
            for row, keys, team in zip(rows, tracks, SIDES.values(), strict=True):
                for index, (j, tag) in enumerate(keys):
                    pos = pair(row, j)
                    if pos is None:
                        continue
                    x, y = [round(m * 10) for m in pos]
                    role = "player" if index else "keeper"
                    people.append([tag, team, role, x - 4, y - 13, x + 4, y, *pos])
            yield {
                "t": at,
                "period": {1: "전반", 2: "후반"}.get(period, str(period)),
                "scene": period,
                "state": "play",
                "map": True,
                "calibrated": True,
                "p": people,
                "owner": identified(people, ball, contact_radius(fps), margin=0.25),
                "b": [round(ball[0] * 10, 1), round(ball[1] * 10, 1), 1, "coordinates", *ball]
                if ball
                else [],
            }


def load_passes(root, game, start=0, end=math.inf):
    result = []
    with table(root, game, "RawEventsData") as src:
        for q in csv.DictReader(src):
            if q["Type"] != "PASS":
                continue
            t0, t1 = float(q["Start Time [s]"]), float(q["End Time [s]"])
            if t0 < start or t1 > end:
                continue
            result.append(
                {
                    "side": SIDES[q["Team"]],
                    "from": t0,
                    "t": t1,
                    "track": int(q["From"].removeprefix("Player")),
                    "other": int(q["To"].removeprefix("Player")),
                }
            )
    return result


def load_recoveries(root, game, start=0, end=math.inf):
    result = []
    with table(root, game, "RawEventsData") as src:
        for q in csv.DictReader(src):
            if q["Type"] != "RECOVERY":
                continue
            t = float(q["Start Time [s]"])
            if start <= t <= end:
                result.append(
                    {
                        "side": SIDES[q["Team"]],
                        "t": t,
                        "track": int(q["From"].removeprefix("Player")),
                    }
                )
    return result


def _measure(events, labels, tolerance, kind, identity, times):
    from scipy.optimize import linear_sum_assignment

    def group(rows):
        out = defaultdict(list)
        for q in rows:
            out[tuple(q[key] for key in identity)].append(q)
        return out

    candidates = [e for e in events if e["type"] == kind]
    truth, observed = group(labels), group(candidates)
    pairs = []
    for key, preds in observed.items():
        refs = truth[key]
        if not refs:
            continue
        impossible = 2 * (len(preds) + 1) * (tolerance + 1)

        def cost(a, b, impossible=impossible):
            errors = [abs(a[k] - b[k]) for k in times]
            return sum(errors) if max(errors) <= tolerance + 1e-6 else impossible

        matrix = [[cost(p, r) for r in refs] for p in preds]
        for i, j in zip(*linear_sum_assignment(matrix), strict=True):
            if matrix[i][j] < impossible:
                pairs.append((preds[i], refs[j]))
    matched = len(pairs)
    total = len(labels) + len(candidates)

    def ratio(a, b):
        return round(a / b, 5) if b else None

    def error(key):
        return round(statistics.median(abs(a[key] - b[key]) for a, b in pairs), 3) if pairs else None

    return {
        "matched": matched,
        "predicted": len(candidates),
        "reference": len(labels),
        "precision": ratio(matched, len(candidates)),
        "recall": ratio(matched, len(labels)),
        "f1": ratio(2 * matched, total),
        **{label: error(key) for key, label in times.items()},
        "tolerance": tolerance,
    }


def measure(events, labels, tolerance=0.6):
    """One-to-one matches require team, both track IDs and both timestamps."""
    return _measure(
        events,
        labels,
        tolerance,
        "pass",
        ("side", "track", "other"),
        {"from": "medianReleaseError", "t": "medianReceptionError"},
    )


def measure_recoveries(events, labels, tolerance=0.6):
    """Compare every turnover candidate against ALL recoveries, including loose balls."""
    return _measure(events, labels, tolerance, "turnover", ("side", "track"), {"t": "medianTimeError"})


def replay(root, game, *, fps=10, start=0, end=math.inf, keep=False):
    log = CoordinateLog(fps)
    rows = []
    n = 0
    for frame in samples(root, game, fps=fps, start=start, end=end):
        log.step(frame)
        n += 1
        if keep:
            rows.append(frame)
    if not n:
        raise ValueError("구간 안에 시계열이 없습니다.")
    events = [dict(e, id=f"v{i}") for i, e in enumerate(log.events)]
    if not keep:
        return {"events": events}
    stop = rows[-1]["t"] + 1 / fps
    return {
        "version": 1,
        "fps": fps,
        "settings": {
            "start": start,
            "end": stop,
            "home": "Metrica 홈",
            "away": "Metrica 원정",
            "skip": [],
            "mode": "detail",
            "ocr": False,
            "shirts": False,
            "pose": "off",
        },
        "info": {
            "sampleWidth": 1050,
            "sampleHeight": 680,
            "duration": stop,
            "name": f"Metrica Sports {game}",
        },
        "credit": {"title": f"Metrica Sports · Sample Game {game} · 좌표 분석", "url": CREDIT},
        "projection": {"method": "coordinates"},
        "frames": rows,
        "events": events,
        "summary": counts(rows, fps),
        "colors": ["#15705f", "#ba4b24"],
    }


def main():
    parser = argparse.ArgumentParser(
        description="공개 좌표로 경기 기록을 만들고 패스를 독립적으로 대조합니다."
    )
    parser.add_argument("folder", type=Path, help="양 팀 좌표가 들어 있는 폴더")
    parser.add_argument("--game", type=int, choices=(1, 2), default=1)
    parser.add_argument("--fps", type=int, choices=range(1, 26), default=10)
    parser.add_argument("--start", type=float, default=0)
    parser.add_argument("--end", type=float, default=math.inf)
    parser.add_argument("--score", action="store_true", help="감지 후 실제 기록과 대조")
    parser.add_argument("-o", "--output", type=Path, help="축구 분석실에서 열 수 있는 JSON")
    args = parser.parse_args()
    if not (args.score or args.output):
        parser.error("--score 또는 -o 경로를 지정하세요.")
    if args.output and (args.output.suffix.lower() != ".json" or args.output.exists()):
        parser.error("새 JSON 파일 경로를 지정하세요.")
    record = replay(
        args.folder, args.game, fps=args.fps, start=args.start, end=args.end, keep=bool(args.output)
    )
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("x", encoding="utf-8") as out:
            json.dump(record, out, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if args.score:
        labels = load_passes(args.folder, args.game, args.start, args.end)
        recoveries = load_recoveries(args.folder, args.game, args.start, args.end)
        print(
            json.dumps(
                {
                    "source": CREDIT,
                    "game": args.game,
                    "fps": args.fps,
                    **measure(record["events"], labels),
                    "recoveries": measure_recoveries(record["events"], recoveries),
                }
            )
        )


if __name__ == "__main__":
    main()
