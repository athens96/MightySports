"""Train the local jersey reader with synthetic 24 × 24 digit patches.

Print epoch, held-out synthetic accuracy and non-background accuracy.
No player images, match results, captions, names or rosters are used.
"""

import json
import pathlib
import sys

import cv2
import numpy as np

cv2.setNumThreads(1)
rng = np.random.default_rng(4200)


def trim(a, level=0.4):
    pts = np.argwhere(a > level)
    if not len(pts):
        return a
    (y, x), (h, w) = pts.min(axis=0), pts.max(axis=0) + 1
    return a[y:h, x:w]


def sports():
    paths = [
        "12 21 71 82 8B 7C 2C 1B 12",
        "23 41 4C",
        "13 12 21 71 82 85 17 1C 8C 8B",
        "13 12 21 71 82 85 76 46 / 76 87 8B 7C 2C 1B 1A",
        "71 7C / 71 18 88",
        "81 11 16 76 87 8B 7C 2C 1B 1A",
        "83 82 71 21 12 1B 2C 7C 8B 87 76 16",
        "13 11 81 82 3C",
        "12 21 71 82 85 76 26 15 12 / 26 17 1B 2C 7C 8B 87 76",
        "1A 1B 2C 7C 8B 82 71 21 12 15 26 76 85",
        "12 21 71 82 8B 7C 2C 1B 12",
        "12 31 3C / 1C 5C",
        "13 12 21 71 82 85 26 17 1C 8C",
        "11 71 82 85 76 36 / 76 87 8B 7C 1C",
        "11 18 88 / 71 7C",
        "81 11 16 76 87 8B 7C 1C",
        "81 21 12 1B 2C 7C 8B 87 76 16",
        "12 11 81 84 4C",
        "12 21 71 82 8B 7C 2C 1B 12 / 16 86",
        "1C 7C 8B 82 71 21 12 15 26 86",
    ]
    for i, path in enumerate(paths):
        for thick in (8, 11, 13):
            a = np.zeros((100, 80), np.float32)
            for seg in path.split(" / "):
                pts = np.array(
                    [[int(x, 16) * 6 + 10, int(y, 16) * 6 + 9] for x, y in seg.split()]
                )
                cv2.polylines(a, [pts], False, 1.0, thick)
            a = trim(a)
            yield i % 10, a


def fonts():
    inp = np.frombuffer(sys.stdin.buffer.read(), dtype="uint8").reshape(
        (-1, 112 * 112 + 1)
    )
    for g in inp:
        a = trim(g[1:].astype("float32").reshape(112, 112) / 255)
        if min(a.shape) >= 5:
            yield int(g[0]), a


def synthetic(fonts):
    # The target is either a printed digit (also predict whether it has a
    # left/right neighbour), or neither. Teach the detector to abstain on
    # fragments, patterns, other letters, and uncentred digits.
    k = int(rng.integers(28))
    good = k < 15
    single = k < 2
    left = rng.random() > 0.5
    c = int(rng.integers(10))
    lab = [c, 2 if single else (0 if left else 1)] if good else [10, 3]
    hh = float(rng.triangular(11, 17.5, 24))
    ww = hh * rng.uniform(0.35, 0.68)
    x, y = rng.uniform(-2.0, 2.0), rng.uniform(-2.5, 2.5)
    if k in (15, 16):
        x += rng.choice([-1.0, 1.0]) * rng.uniform(6.0, 8.5)
    if k in (17, 18):
        y += rng.choice([-1.0, 1.0]) * rng.uniform(7, 14)
    if k == 19:
        hh *= 0.54
        ww *= 0.54
    if k == 20:
        hh *= 1.85
        ww *= 1.8
    if k in (21, 22):
        c = 10
    width, height = 40, 40
    x += 20
    y += 20
    roll = rng.normal(0, 0.14)
    shear = rng.normal(0, 0.13)
    a = np.zeros((height, width), np.float32)
    mat = np.empty((2, 3), np.float32)
    font = int(rng.integers(len(fonts[1])))

    def stamp(n, x, y, w, h):
        glyphs = fonts[n]
        img = glyphs[font % len(glyphs)]
        sh, sw = img.shape
        mat[0, 0] = w / sw
        mat[0, 1] = (-roll + shear) * h / sh
        mat[1, 0] = roll * w / sw
        mat[1, 1] = h / sh
        mat[0, 2] = x - 0.5 * w + 0.5 * (roll - shear) * h
        mat[1, 2] = y - 0.5 * roll * w - 0.5 * h
        np.maximum(a, cv2.warpAffine(img, mat, (width, height)), out=a)

    if k < 23:
        w = ww * rng.uniform(0.5, 0.94) if c == 1 else ww
        stamp(c, x, y, w, hh)
        if not single and k not in (15, 16):
            other = int(rng.integers(10))
            ow = ww * (rng.uniform(0.5, 0.9) if other == 1 else rng.uniform(0.78, 1.2))
            dx = ((w + ow) * 0.5 + rng.uniform(0.68, 3.9)) * (1 if left else -1)
            stamp(
                other,
                x + dx,
                y + roll * dx + rng.normal(0, 0.65),
                ow,
                hh * rng.uniform(0.9, 1.11),
            )
        if rng.random() < 0.85:
            dx = rng.uniform(-4, 4)
            for j in [-2, -1, 0, 1, 2]:
                stamp(
                    10,
                    x + j * 6 + dx,
                    y - 0.5 * hh - rng.uniform(3.1, 7.5) + roll * j * 6,
                    5.0,
                    rng.uniform(3.2, 7.8),
                )
        if rng.random() < 0.6:
            by = y + hh * 0.5 + rng.uniform(2, 7)
            cv2.line(
                a,
                (3, int(by - 10 * roll)),
                (width - 3, int(by + 10 * roll)),
                rng.uniform(0.4, 1.25),
                int(rng.integers(2, 6)),
            )
    if k >= 23 or rng.random() < 0.72:
        count = 1 if k < 23 else int(rng.integers(1, 10))
        for _ in range(count):
            (px, py, qx, qy) = [int(v) for v in rng.integers(0, 40, size=4)]
            if (
                k < 23
                and abs((20 - px) * (qy - py) - (20 - py) * (qx - px))
                < np.hypot(qy - py, qx - px) * 7
            ):
                continue
            if k < 25 or rng.random() < 0.5:
                cv2.line(
                    a,
                    (px, py),
                    (qx, qy),
                    rng.uniform(0.2, 1.2),
                    int(rng.integers(1, 12 if k >= 23 else 5)),
                )
            elif k == 27:
                stamp(10, px, py, rng.uniform(3, 20), rng.uniform(5, 30))
            else:
                cv2.circle(
                    a, (px, py), int(rng.integers(2, 20)), rng.uniform(0.2, 1.2), -1
                )
    if rng.random() < 0.25:
        k2 = np.ones((2, 2), np.uint8)
        a = cv2.dilate(a, k2) if rng.random() > 0.1 else cv2.erode(a, k2)
    if rng.random() < 0.2:
        a -= cv2.erode(a, np.ones((3, 3), np.uint8)) * rng.uniform(0.2, 0.62)
    if rng.random() < 0.45:
        u = rng.choice([-1, 1]) * rng.uniform(0.15, 0.77)
        a *= np.linspace(1 - u, 1 + u, 40, dtype=np.float32)
    sigma = rng.uniform(0.28, 1.3)
    a = cv2.GaussianBlur(a, (0, 0), sigma, sigmaY=sigma * rng.uniform(0.69, 1.38))
    a *= rng.uniform(0.85, 3.95) * (1 if rng.random() > 0.5 else -1)
    bg = rng.normal(0, rng.uniform(0.06, 0.54), (5, 5)).astype(np.float32)
    a += cv2.resize(bg, (width, height), interpolation=cv2.INTER_CUBIC)
    a -= cv2.blur(a, (15, 15))
    a = a[8:-8, 8:-8]
    a += rng.normal(0, rng.uniform(0.02, 0.15), a.shape).astype(np.float32)
    return np.clip(a, -1.75, 1.75), lab


def samples(n, fonts):
    x = np.empty((n, 24, 24, 1), np.float32)
    y = np.empty((n, 2), np.int32)
    for j in range(n):
        x[j, :, :, 0], y[j] = synthetic(fonts)
    return x, y


def layer(x, k, stride):
    h, w = k
    rows = (x.shape[1] - h) // stride + 1
    cols = (x.shape[2] - w) // stride + 1
    shape = (len(x), rows, cols, h, w, x.shape[-1])
    s = x.strides
    ds = (s[0], s[1] * stride, s[2] * stride, s[1], s[2], s[3])
    fields = np.lib.stride_tricks.as_strided(x, shape=shape, strides=ds)
    return np.ascontiguousarray(fields).reshape((-1, h * w * x.shape[-1])), rows, cols


def accumulate(d, x, k, stride, rows, cols):
    u = np.zeros_like(x)
    v = d.reshape((len(x), rows, cols, *k, x.shape[-1]))
    for j in range(k[0]):
        for i in range(k[1]):
            u[:, j : j + stride * rows : stride, i : i + stride * cols : stride, :] += (
                v[:, :, :, j, i, :]
            )
    return u.reshape((-1, x.shape[-1]))


def batchnet(x, layers, weights, y=None):
    tape = []
    for i, (k, stride, channels) in enumerate(layers):
        w, b = weights[2 * i : 2 * i + 2]
        f, rows, cols = layer(x, k, stride)
        a = f @ w + b
        out = np.maximum(a, 0) if i < len(layers) - 1 else a
        tape.append((x, k, stride, rows, cols, f, out, w))
        x = out.reshape((-1, rows, cols, channels))
    if y is None:
        return out
    pred = np.empty_like(out)
    for j, sl in enumerate([slice(0, 11), slice(11, 15)]):
        z = out[:, sl]
        p = np.exp(z - z.max(axis=1, keepdims=True))
        p /= p.sum(axis=1, keepdims=True)
        p[np.arange(len(y)), y[:, j]] -= 1
        pred[:, sl] = p * (1.0 if not j else 0.65)
    pred /= len(y)
    grads = []
    for i, (x, k, stride, r, c, f, out, w) in reversed(list(enumerate(tape))):
        if i < len(layers) - 1:
            pred *= out > 0
        grads.insert(0, pred.sum(axis=0, keepdims=True))
        grads.insert(0, f.T @ pred)
        if i > 0:
            pred = accumulate(pred @ w.T, x, k, stride, r, c)
    return grads


def train(x, y):
    weights = []
    layers = [((4, 4), 2, 12), ((3, 3), 2, 20), ((5, 5), 1, 72), ((1, 1), 1, 15)]
    ic = 1
    for (h, w), step, n in layers:
        fan = h * w * ic
        weights.extend(
            [
                rng.normal(0, np.sqrt(2 / fan), (fan, n)).astype(np.float32),
                np.zeros((1, n), np.float32),
            ]
        )
        ic = n
    m, v = ([np.zeros_like(w) for w in weights] for _ in range(2))
    x0, y0 = x[-3000:], y[-3000:]
    t = 0
    schedule = 30
    # The distributed model is the checkpoint at epoch 28 of this schedule.
    for epoch in range(28):
        rate = 0.0035 * (0.1 + 0.9 * (0.5 + 0.5 * np.cos(np.pi * epoch / schedule)))
        for ids in np.array_split(
            rng.permutation(len(y) - len(y0)), (len(y) - len(y0)) // 128
        ):
            gradients = batchnet(x[ids], layers, weights, y[ids])
            t += 1
            for k, u in enumerate(gradients):
                m[k] *= 0.9
                m[k] += 0.1 * u
                v[k] *= 0.999
                v[k] += 0.001 * (u * u)
                den = np.sqrt(v[k]) + 1.0e-6
                weights[k] -= rate * (
                    m[k] * np.sqrt(1 - 0.999**t) / (1 - 0.9**t) / den
                    + 1.0e-4 * weights[k]
                )
        result = np.concatenate(
            [batchnet(a, layers, weights) for a in np.array_split(x0, 24)]
        )
        correct = (result[:, :11].argmax(1) == y0[:, 0]) & (
            result[:, 11:].argmax(1) == y0[:, 1]
        )
        print(epoch + 1, correct.mean(), correct[y0[:, 0] != 10].mean(), flush=True)
    save(weights, sys.argv[1])
    return weights


def save(ws, name):
    out = []
    for w, b in zip(ws[::2], ws[1::2]):
        values = np.r_[w.T.flatten(), b.flatten()]
        scale = float(abs(values).max()) / 127
        out.append([round(scale, 9), np.rint(values / scale).astype("int").tolist()])
    pathlib.Path(name).write_text(json.dumps(out, separators=(",", ":")))


if __name__ == "__main__":
    glyphs = [[] for _ in range(11)]
    for c, a in fonts():
        glyphs[c].append(a)
    for c, a in sports():
        glyphs[c] += [a] * 3
    x, y = samples(325000, glyphs)
    print(x.shape, flush=True)
    train(x, y)
