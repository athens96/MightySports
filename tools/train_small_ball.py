"""Fit a small colour and shape verifier on labelled, local basketball clips.

Run from MightySports with python -m tools.train_small_ball --help. No remote
download is performed. Only the numeric model and source credit are exported.
"""

import argparse
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

from courts.session import resize
from courts.small_ball import probes
from tools.court_audit import load_labels


def fit(features, distance, hidden=9, seed=353, alpha=2.0):
    good = np.isfinite(distance) & ((distance <= 0.27) | (distance >= 0.62))
    features = features[good].astype(float)
    y = (distance[good] <= 0.27).astype(float)
    if min(y.sum(), len(y) - y.sum()) < 50:
        raise ValueError("정답 안팎의 후보를 각각 50개 이상 준비하세요.")
    center = features.mean(axis=0)
    scale = features.std(axis=0)
    scale[scale < 1.0e-5] = 1.0
    x = np.column_stack(
        [np.clip((features - center) / scale, -6, 6), np.ones(len(features))]
    )
    first = x.shape[1] * hidden

    def loss(flat):
        a = flat[:first].reshape(-1, hidden)
        b = flat[first:]
        h = np.tanh(x @ a)
        z = h @ b[:-1] + b[-1]
        value = np.logaddexp(0, (1 - 2 * y) * z).sum()
        diff = expit(z) - y
        dw = x.T @ ((diff[:, None] * b[:-1]) * (1 - h * h))
        grad = np.concatenate([dw.ravel(), h.T @ diff, [diff.sum()]])
        return value + alpha * 0.5 * flat.dot(flat), grad + alpha * flat

    rng = np.random.default_rng(seed)
    init = rng.normal(0, 0.1, first + hidden + 1)
    init[-1] = -4.0
    result = minimize(
        loss,
        init,
        method="L-BFGS-B",
        jac=True,
        options={"maxiter": 99, "maxcor": 8, "ftol": 2e-7},
    )
    if not np.isfinite(result.fun):
        raise ValueError("학습 결과를 확인하세요.")
    weights = result.x

    def out(x):
        return np.round(x, 7).tolist()

    return {
        "version": 1,
        "seed": seed,
        "observations": len(y),
        "positive": int(y.sum()),
        "center": out(center),
        "scale": out(scale),
        "a": out(weights[:first].reshape(-1, hidden)),
        "b": out(weights[first:]),
    }


def samples(video, labels, *, include_jpeg=False):
    truth = load_labels(labels)
    cap = cv.VideoCapture(str(video))
    versions = 2 if include_jpeg else 1
    chunks = [[] for _ in range(versions)]
    distances = [[] for _ in range(versions)]
    try:
        rate = cap.get(cv.CAP_PROP_FPS)
        if not cap.isOpened() or rate <= 0:
            raise ValueError("영상을 확인하세요.")
        k = 0
        prior = [None] * versions
        next_observation = 0.0
        while cap.grab():
            idx = k
            k += 1
            if idx / rate < next_observation - 1e-6:
                continue
            next_observation += 1 / 8
            ok, original = cap.retrieve()
            if not ok:
                continue
            old_h, old_w = original.shape[:2]
            small = resize(original, "auto")
            h, w = small.shape[:2]
            for variant in range(versions):
                image = small
                if variant:
                    ok, jpeg = cv.imencode(".jpg", small, [cv.IMWRITE_JPEG_QUALITY, 91])
                    if not ok:
                        raise ValueError("JPEG 학습 표본을 만들지 못했습니다.")
                    image = cv.imdecode(jpeg, cv.IMREAD_COLOR)
                old = prior[variant]
                delta = (
                    None
                    if old is None
                    else cv.cvtColor(cv.absdiff(image, old), cv.COLOR_BGR2GRAY)
                )
                prior[variant] = image
                if idx not in truth:
                    continue
                gx, gy, gw, gh = truth[idx][-1] * np.array([w / old_w, h / old_h] * 2)
                if not np.isfinite([gx, gy, gw, gh]).all() or min(gw, gh) <= 0:
                    continue
                xy, x = probes(image, delta, h * 0.178)
                chunks[variant].append(x)
                distances[variant].append(
                    np.hypot(
                        (xy[:, 0] - gx - gw / 2) / gw, (xy[:, 1] - gy - gh / 2) / gh
                    )
                )
    finally:
        cap.release()
    if not chunks[0]:
        raise ValueError("라벨이 있는 농구 영상이 필요합니다.")
    return np.vstack([x for block in chunks for x in block]), np.concatenate(
        [d for block in distances for d in block]
    )


def main():
    p = argparse.ArgumentParser(
        description="로컬 농구 영상과 TeamTrack 상자 라벨로 작은 공 분류기 학습"
    )
    p.add_argument(
        "--pair",
        nargs=2,
        action="append",
        required=True,
        metavar=("VIDEO", "ANNOTATIONS"),
        type=Path,
    )
    p.add_argument("--credit", required=True, help="자료 출처, 라이선스와 사용 구간")
    p.add_argument(
        "--include-jpeg",
        action="store_true",
        help="같은 시각의 JPEG 품질 91 표본도 학습합니다.",
    )
    p.add_argument("-o", "--out", type=Path, required=True)
    opts = p.parse_args()
    rows = [samples(*paths, include_jpeg=opts.include_jpeg) for paths in opts.pair]
    a = fit(np.vstack([x for x, d in rows]), np.concatenate([d for x, d in rows]))
    a["credit"] = opts.credit
    write(opts.out, a)


def write(path, data):
    path.write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
