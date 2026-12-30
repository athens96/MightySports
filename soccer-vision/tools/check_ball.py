"""Compare a set of marked ball centres from one short play. Not a general accuracy metric."""

import argparse
import csv
import json
import math
from pathlib import Path
from statistics import median

CASES = {"free-kick": (10, 1280, 720), "throw-in": (4, 854, 480), "punt": (10, 854, 480)}
TESTS = Path(__file__).resolve().parents[1] / "tests"


def evaluate(path: Path, within=5, case="free-kick", offset=0.0):
    record = json.loads(path.read_text(encoding="utf-8"))
    info = record["info"]
    if (record["fps"], info["sampleWidth"], info["sampleHeight"]) != CASES[case]:
        raise ValueError(f"표본 {case}의 샘플링 및 크기 {CASES[case]}를 확인하세요.")
    by_time = {f["t"]: f["b"] for f in record["frames"]}
    errors = []
    with (TESTS / (case + ".csv")).open(encoding="utf-8") as data:
        for row in csv.DictReader(data):
            t, x, y = map(float, (row["seconds"], row["x"], row["y"]))
            ball = by_time.get(round(t + offset, 4))
            errors.append(math.dist((x, y), ball[:2]) if ball else math.inf)
    measured = [d for d in errors if math.isfinite(d)]
    good = sum(d <= within for d in errors)
    return len(errors), len(measured), good, median(measured) if measured else math.inf


def main():
    parser = argparse.ArgumentParser(description="공 표본의 화면 좌표 차이 확인")
    parser.add_argument("--case", choices=CASES, default="free-kick")
    parser.add_argument("--offset", type=float, default=0.0, help="전체 영상에서 표본 영상의 시작 시각(초)")
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--require", type=int, default=0, help="최소 일치 프레임 수")
    args = parser.parse_args()
    failed = False
    for path in args.files:
        total, n, good, med = evaluate(path, case=args.case, offset=args.offset)
        print(f"{path} | 공 위치 출력 {n}/{total} | 5px 이내 {good}/{total} | 출력 오차 중앙값 {med:.1f}px")
        failed |= good < args.require
    raise SystemExit(int(failed))


if __name__ == "__main__":
    main()
