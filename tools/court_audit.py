"""Audit observed samples against TeamTrack-style basketball box labels.

Use local files only. The first CSV frame has index 1. Totals include missed
frames and abstentions. A club label is arbitrary until mapped once per match.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.optimize import linear_sum_assignment


def load_labels(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        it = csv.reader(f)
        team = next(it)
        next(it)
        fields = next(it)
        next(it)
        if (
            team[1:5] != ["0"] * 4
            or team[-4:] != ["BALL"] * 4
            or fields[1:5] != ["bb_height", "bb_left", "bb_top", "bb_width"]
        ):
            raise ValueError("TeamTrack 농구 좌표 CSV가 필요합니다.")
        truth = {}
        for row in it:
            if not row or not row[0].isdigit():
                continue
            m = np.array([float(a or "nan") for a in row[1:]]).reshape(-1, 4)
            truth[int(row[0]) - 1] = m[:, [1, 2, 3, 0]]
        return truth


def ratio(a, b):
    return round(float(a) / b, 5) if b else None


def metrics(hits, found, total):
    return {
        "hit": hits,
        "detected": found,
        "truth": total,
        "precision": ratio(hits, found),
        "recall": ratio(hits, total),
        "f1": ratio(2 * hits, total + found),
    }


def _valid(b):
    return (
        all(math.isfinite(a) for a in b) and b[0] >= 0 and b[1] >= 0 and min(b[2:]) > 0
    )


def _overlap(a, b):
    p = np.array(a, dtype=float)
    q = np.array(b, dtype=float)
    upper = np.minimum((p[:, :2] + p[:, 2:])[:, None], (q[:, :2] + q[:, 2:])[None, :])
    lower = np.maximum(p[:, None, :2], q[None, :, :2])
    common = np.maximum(0, upper - lower).prod(axis=2)
    return common / np.maximum(
        1, p[:, None, 2:].prod(axis=2) + q[None, :, 2:].prod(axis=2) - common
    )


def audit(samples, truth, width, height, fps, count=10):
    if not 0 < fps <= 1000 or count % 2:
        raise ValueError("프레임 속도와 선수 수를 확인하세요.")
    hit = found = total = ball_hit = ball_found = ball_known = 0
    step = 0
    transient = Counter()
    confusion = np.zeros((2, 3), int)
    association = defaultdict(Counter)
    ids = {}
    last_seen = {}
    switches = 0
    status = Counter()
    gaps = []
    miss_start = None
    prev = -1
    for sample in samples:
        t = sample["t"]
        k = round(t * fps)
        if k <= prev:
            raise ValueError("원본 영상 시각과 기록 순서를 확인해 주세요.")
        prev = k
        if k not in truth:
            continue
        gt = truth[k]
        if len(gt) != count + 1:
            raise ValueError("팀 구성을 확인하세요.")
        step += 1
        status[sample["status"]] += 1
        match = [(i, g) for i, g in enumerate(gt[:count]) if _valid(g)]
        total += len(match)
        seen = sample["players"]
        boxes = [
            (
                (o["u"] - o["w"] / 2) * width,
                (o["v"] - o["h"]) * height,
                o["w"] * width,
                o["h"] * height,
            )
            for o in seen
        ]
        found += len(boxes)
        for o in seen:
            ids.setdefault(o["id"], len(ids))
        if boxes and match:
            iou = _overlap([item[1] for item in match], boxes)
            for a, b in zip(*np.where(iou >= 0.5), strict=True):
                association[match[a][0]][ids[seen[b]["id"]]] += 1
            # Count as many admissible one-to-one matches as possible, then maximise IoU.
            il, jl = linear_sum_assignment(
                (iou >= 0.5) * (count + 1) + iou, maximize=True
            )
            for i, j in zip(il, jl, strict=True):
                if iou[i, j] < 0.5:
                    continue
                hit += 1
                who = match[i][0]
                club = int(who >= count // 2)
                item = seen[j]
                confusion[club, {"A": 0, "B": 1}.get(item["side"], 2)] += 1
                if who in last_seen:
                    old, at, scene = last_seen[who]
                    if (
                        scene == sample["scene"]
                        and t - at <= 0.55
                        and item["id"] != old
                    ):
                        switches += 1
                last_seen[who] = (item["id"], t, sample["scene"])
        bx, by, bw, bh = gt[-1]
        ball = sample["ball"]
        known = _valid(gt[-1])
        ball_known += int(known)
        right = False
        if ball:
            ball_found += 1
            key = ball.get("source", "other")
            right = bool(
                known
                and bx <= ball["u"] * width <= bx + bw
                and by <= ball["v"] * height <= by + bh
            )
            ball_hit += int(right)
            transient[(key, right)] += 1
        if known and not right:
            if miss_start is None:
                miss_start = t
        elif miss_start is not None:
            gaps.append((miss_start, round(t - miss_start, 3)))
            miss_start = None
    if not step:
        raise ValueError("기록과 정답 파일에 공통 시각이 없습니다.")
    if miss_start is not None:
        gaps.append((miss_start, round(prev / fps - miss_start + 1 / fps, 3)))
    matrix = np.zeros((count, len(ids)), int)
    for i, row in association.items():
        for j, n in row.items():
            matrix[i, j] = n
    assoc = (
        int(matrix[linear_sum_assignment(matrix, maximize=True)].sum())
        if len(ids)
        else 0
    )
    complete = int(
        max(confusion[0, 0] + confusion[1, 1], confusion[0, 1] + confusion[1, 0])
    )
    unknown = int(confusion[:, 2].sum())
    return {
        "samples": step,
        "status": dict(status),
        "player": metrics(hit, found, total),
        "identity": {
            "changes": switches,
            "ids": len(ids),
            "matched": assoc,
            "idf1": ratio(2 * assoc, total + found),
        },
        "team": {
            "confusion": confusion.tolist(),
            "correct": complete,
            "unknown": unknown,
            "accuracy": ratio(complete, hit),
            "precision": ratio(complete, hit - unknown),
        },
        "ball": metrics(ball_hit, ball_found, ball_known),
        "sources": {
            s: {"hit": transient[s, True], "false": transient[s, False]}
            for s in sorted({k[0] for k in transient})
        },
        "review": sorted(gaps, key=lambda pair: -pair[1])[:5],
    }


def main():
    cli = argparse.ArgumentParser(
        description="농구 영상 관측값과 TeamTrack 박스 정답 비교"
    )
    cli.add_argument("record", type=Path)
    cli.add_argument("video", type=Path)
    cli.add_argument("labels", type=Path)
    args = cli.parse_args()
    record = json.loads(args.record.read_text(encoding="utf-8"))
    cap = cv.VideoCapture(str(args.video))
    try:
        fps = cap.get(cv.CAP_PROP_FPS)
        w = cap.get(cv.CAP_PROP_FRAME_WIDTH)
        h = cap.get(cv.CAP_PROP_FRAME_HEIGHT)
    finally:
        cap.release()
    print(
        json.dumps(
            audit(record["frames"], load_labels(args.labels), w, h, fps),
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
