"""Compare a tennis record with the visible, time-aligned RacketVision marks."""

from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path
from statistics import median


def labels(path):
    out = {}
    with path.open(encoding="utf-8-sig", newline="") as file:
        for value in csv.DictReader(file):
            k = int(value["Frame"])
            if k in out:
                raise ValueError("정답에 시각이 중복됐습니다.")
            out[k] = int(value["Visibility"]), float(value["X"]), float(value["Y"])
    return out


def compare(data, truth, radius=12):
    if data.get("sport") != "tennis" or not 0 < radius <= 100:
        raise ValueError("테니스 기록과 판정 반경을 확인해 주세요.")
    fps = data.get("fps")
    if not fps or not 1 <= fps <= 240:
        raise ValueError("원본 FPS가 필요합니다.")
    checked = set()
    hit = []
    covered = visible = hidden = calls = hidden_calls = 0
    errors = []
    for sample in data["frames"]:
        n = round(sample["t"] * fps)
        if n not in truth:
            continue
        if n in checked:
            raise ValueError("같은 원본 프레임을 중복 측정할 수 없습니다.")
        checked.add(n)
        covered += 1
        show, x, y = truth[n]
        visible += int(bool(show))
        hidden += int(not show)
        target = sample["ball"]
        if not target:
            continue
        calls += 1
        if not show:
            hidden_calls += 1
            continue
        distance = math.hypot(1920 * target["u"] - x, 1080 * target["v"] - y)
        errors.append(distance)
        if distance <= radius:
            hit.append(distance)

    def rate(n):
        return round(len(hit) / n, 6) if n else None

    return {
        "covered": covered,
        "annotated": len(truth),
        "radiusPx": radius,
        "visible": visible,
        "hits": len(hit),
        "detected": calls,
        "hidden": hidden,
        "hiddenCalls": hidden_calls,
        "precision": rate(calls),
        "recall": rate(visible),
        "usableRecall": rate(sum(1 for a in truth.values() if a[0])),
        "medianHitPx": round(median(hit), 3) if hit else None,
        "medianAllPx": round(median(errors), 3) if errors else None,
    }


def main():
    cli = argparse.ArgumentParser(description="테니스 원본 시각의 라벨과 공 중심 대조")
    cli.add_argument("record", type=Path)
    cli.add_argument("annotations", type=Path)
    cli.add_argument("--radius", type=float, default=12)
    opt = cli.parse_args()
    data = json.loads(opt.record.read_text(encoding="utf-8"))
    print(json.dumps(compare(data, labels(opt.annotations), opt.radius), indent=2))


if __name__ == "__main__":
    main()
