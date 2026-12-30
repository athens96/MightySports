"""Offline basketball detector training and checked CPU ONNX export.

The two camera views use the same trunk. The side view predicts the
ball's centre and diameter. The overhead view estimates centres,
sub-cell offsets and box dimensions separately for players and ball.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import time
from pathlib import Path

import cv2 as cv
import numpy as np
import torch
import torch.nn.functional as F
from torch import nn


def conv(a, b, stride=1, k=3):
    return nn.Sequential(
        nn.Conv2d(a, b, k, stride, k // 2, bias=False), nn.BatchNorm2d(b), nn.SiLU()
    )


class Detector(nn.Module):
    def __init__(self, top=False):
        super().__init__()
        self.first = nn.Sequential(
            conv(3, 12, 2), conv(12, 20, 2), conv(20, 24), conv(24, 24)
        )
        self.ctx = nn.Sequential(
            conv(24, 36, 2), conv(36, 36), conv(36, 32), conv(32, 28)
        )
        self.head = nn.Sequential(
            conv(52, 32), conv(32, 20), nn.Conv2d(20, 10 if top else 2, 1)
        )
        with torch.no_grad():
            self.head[-1].bias[: 2 if top else 1].fill_(-4.0)

    def forward(self, x):
        f = self.first(x)
        b = F.interpolate(self.ctx(f), scale_factor=2, mode="nearest")
        return self.head(torch.cat((f, b), dim=1))


def pack(path):
    arr = []
    for p in sorted(path.glob("*.json")):
        rows = json.loads(p.read_bytes())
        pixels = np.memmap(
            p.with_suffix(".u8"),
            mode="r",
            dtype=np.uint8,
            shape=(len(rows), 224, 224, 3),
        )
        arr.extend([(pixels[i], r[1:], p.stem == "ebard") for i, r in enumerate(rows)])
    return arr


class Batches:
    def __init__(self, root, hard=None, seed=6288, size=128):
        self.data = pack(Path(root))
        prior = len(self.data)
        self.hard = hard is not None
        if self.hard:
            self.data += pack(Path(hard))
        self.group = {}
        self.size = size
        self.rng = np.random.default_rng(seed)
        for idx, (im, (x, y, s), b) in enumerate(self.data):
            self.group.setdefault((s > 0, b, idx >= prior), []).append(idx)
        if len(self.group) != (6 if self.hard else 4):
            raise ValueError("Incomplete side training data")
        print("population", {k: len(v) for k, v in self.group.items()}, flush=True)
        self.grid = np.mgrid[: self.size // 4, : self.size // 4]

    def one(self, pos, eb, xy, tag):
        side = self.size
        rng = self.rng
        hard = self.hard and not pos and self.rng.random() < 0.61
        indices = self.group[pos, eb, hard]
        k = indices[int(rng.integers(0, len(indices)))]
        img, (x, y, d), _ = self.data[k]
        desire = rng.uniform(7.8, 17.0)
        rescale = np.clip(desire / max(d, 1), 0.42 if eb else 0.56, 1.27)
        if not pos:
            rescale = rng.uniform(
                0.66 if hard else (0.5 if eb else 0.62), 1.34 if self.hard else 1.24
            )
        diff = rng.uniform(0.85, 1.19)
        center = (x, y) if pos else (rng.uniform(63, 161), rng.uniform(63, 161))
        if hard:
            center = (112.0, 112.0)
        if pos or hard:
            u, v = rng.uniform(6.0, side - 6.0, size=2)
        else:
            u, v = side / 2, side / 2
        a = cv.getRotationMatrix2D(center, rng.uniform(-17, 17), float(rescale))
        a[0, 2] += u - center[0]
        a[1, 2] += v - center[1]
        a[0, :] *= diff
        a[0, 2] += u * (1 - diff)
        if rng.random() < 0.5:
            a[0, :] *= -1
            a[0, 2] += 2 * u
        # Constant padding prevents mirror duplicates.
        tile = cv.warpAffine(
            img,
            a,
            (side, side),
            borderMode=cv.BORDER_CONSTANT,
            borderValue=(105, 105, 105),
        )
        if rng.random() < 0.21:
            tile = cv.GaussianBlur(tile, (5, 5), rng.uniform(0.33, 1.2))
        if rng.random() < 0.11:
            tile = cv.imdecode(
                cv.imencode(".jpg", tile, [1, int(rng.integers(50, 94))])[1], 1
            )
        if rng.random() < 0.10:
            tile = cv.cvtColor(cv.cvtColor(tile, cv.COLOR_BGR2GRAY), cv.COLOR_GRAY2BGR)
        if pos:
            sx = int(u / 4)
            sy = int(v / 4)
            diameter = d * rescale * math.sqrt(diff)
            distance = (self.grid[1] - sx) ** 2 + (self.grid[0] - sy) ** 2
            xy[:] = np.exp(-distance * 0.5 / (0.72 + diameter * 0.043) ** 2)
            tag[sy, sx] = math.log(max(3, diameter) / 11.0)
        return tile

    def get(self, n):
        dim = self.size // 4
        y = np.zeros((n, dim, dim), dtype="f")
        z = np.zeros_like(y)
        rng = self.rng
        b = np.stack(
            [self.one(i % 2 == 0, rng.random() < 0.32, y[i], z[i]) for i in range(n)]
        )
        gain = rng.uniform(0.72, 1.25, size=(n, 1, 1, 1)).astype("f") * rng.uniform(
            0.88, 1.12, size=(n, 1, 1, 3)
        ).astype("f")
        shift = rng.uniform(-0.26, 0.26, size=(n, 1, 1, 1)).astype("f")
        b = (b.astype("f") / 127.5 - 1.0) * gain + shift
        return (
            torch.from_numpy(b).permute(0, 3, 1, 2).contiguous(),
            torch.from_numpy(y),
            torch.from_numpy(z),
        )


class Patches:
    def __init__(self, path, n, seed):
        self.rng = np.random.default_rng(seed)
        self.n = n
        self.pool = [[], [], []]
        for p in sorted(Path(path).glob("*.json")):
            lst = json.loads(p.read_bytes())
            pixels = np.memmap(
                p.with_suffix(".u8"),
                mode="r",
                dtype=np.uint8,
                shape=(len(lst), 224, 224, 3),
            )
            for i, (_, coords) in enumerate(lst):
                arr = np.asarray(coords, dtype="f").reshape(-1, 5)
                self.pool[int(np.max(arr[:, 0]) == 10) + 1 if coords else 0].append(
                    (pixels[i], arr)
                )
        print("windows", list(map(len, self.pool)), flush=True)
        if not all(self.pool):
            raise ValueError("Incomplete overhead training data")
        self.Y, self.X = np.mgrid[-4:5, -4:5]

    def one(self, i, x, y, z):
        rng = self.rng
        n = self.n
        # Mix ball, player and background tiles with random quarter-turn rotations.
        pool = self.pool[[2, 1, 2, 1, 0, 2][i % 6]]
        img, labels = pool[int(rng.integers(len(pool)))]
        angle = rng.uniform(-17, 17) + int(rng.integers(4)) * 90
        scale = rng.uniform(0.57, 1.23)
        m = cv.getRotationMatrix2D((112, 112), angle, scale)
        if rng.random() < 0.5:
            m[0] = np.array([0, 0, 223]) - m[0]
        m[:, 2] += ((n - 224) * 0.5) + rng.uniform(-12, 12, 2)
        cv.warpAffine(
            img,
            m,
            (n, n),
            dst=x,
            borderMode=cv.BORDER_CONSTANT,
            borderValue=(91, 92, 94),
        )
        if rng.random() < 0.12:
            cv.GaussianBlur(x, (3, 3), 0.65, dst=x)
        if not len(labels):
            return
        xy = labels[:, 1:3] @ m[:, :2].T + m[:, 2]
        mat = m[:, :2] ** 2
        wh = np.sqrt((labels[:, 3:5] ** 2) @ mat.T)
        for k, ((a, b), (w, h)) in enumerate(zip(xy, wh, strict=True)):
            if not (0 <= a < n and 0 <= b < n):
                continue
            c = int(labels[k, 0] == 10)
            ax, by = int(a / 4), int(b / 4)
            sigma = max(0.92, min(1.9, (w * h) ** 0.5 / 26))
            patch = np.exp(-0.5 * (self.Y**2 + self.X**2) / (sigma * sigma))
            left, t, r, bt = (
                max(0, ax - 4),
                max(0, by - 4),
                min(n // 4, ax + 5),
                min(n // 4, by + 5),
            )
            region = y[c, t:bt, left:r]
            np.maximum(
                region,
                patch[t - by + 4 : bt - by + 4, left - ax + 4 : r - ax + 4],
                out=region,
            )
            baseline = 12 if c else 40
            z[c, :, by, ax] = [
                (a / 4 - ax) - 0.5,
                (b / 4 - by) - 0.5,
                math.log(w / baseline),
                math.log(h / baseline),
            ]

    def get(self, b):
        n = self.n
        m = n // 4
        x = np.empty((b, n, n, 3), np.uint8)
        y = np.zeros((b, 2, m, m), "f")
        z = np.zeros((b, 2, 4, m, m), "f")
        for i in range(b):
            self.one(i, x[i], y[i], z[i])
        gain = self.rng.uniform(0.73, 1.32, (b, 1, 1, 1)).astype("f")
        offset = self.rng.uniform(-0.19, 0.19, (b, 1, 1, 3)).astype("f")
        x = ((x.astype("f") / 127.5 - 1) * gain + offset).clip(-1, 1)
        return (
            torch.from_numpy(x).permute(0, 3, 1, 2).contiguous(),
            torch.from_numpy(y),
            torch.from_numpy(z),
        )


def top_loss(raw, y, z):
    conf = raw[:, :2].contiguous()
    reg = raw[:, 2:].reshape_as(z)
    pos = (y == 1.0).float()
    p = conf.sigmoid()
    fg = (1 - p) ** 2 * F.softplus(-conf) * pos
    bg = p**2 * F.softplus(conf) * (1 - y) ** 4
    loc = F.smooth_l1_loss(reg, z, beta=0.26, reduction="none").sum(dim=2) * pos
    scale = pos.sum((0, 2, 3)).clamp_min(1)
    return ((fg + bg + 0.43 * loc).sum((0, 2, 3)) / scale).sum()


def side_loss(q, y, z):
    lg = q[:, 0].contiguous()
    sz = q[:, 1].contiguous()
    pos = (y == 1.0).float()
    p = lg.sigmoid()
    a = (1 - p) ** 2 * F.softplus(-lg) * pos
    b = p**2 * F.softplus(lg) * (1 - y) ** 4
    c = F.smooth_l1_loss(sz, z, beta=0.25, reduction="none") * pos
    return (a + b + 0.24 * c).sum() / (len(y) // 2)


def fit(root, dest, top, epochs=None, steps=None, weights=None, extra=None):
    if bool(weights) != bool(extra) or (top and weights):
        raise ValueError("Only side supports --resume and --hard together")
    seed = 9229 if top else 1554
    epochs = epochs if epochs is not None else (25 if top else 20 if weights else 29)
    steps = steps if steps is not None else (235 if top else 380)
    n = 36 if top else 56
    torch.set_num_threads(2 if top else 3)
    torch.manual_seed(seed)
    cv.setNumThreads(1)
    data = Patches(root, 160, seed) if top else Batches(root, extra)
    net = Detector(top)
    if weights:
        net.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    net.to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=0.002, weight_decay=0.009)
    sched = torch.optim.lr_scheduler.OneCycleLR(
        opt,
        0.00082 if weights else 0.003,
        epochs=epochs,
        steps_per_epoch=steps,
        pct_start=0.115 if top else 0.11,
    )
    print("training", device, sum(p.numel() for p in net.parameters()), flush=True)
    dest.mkdir(exist_ok=False)
    t0 = time.monotonic()
    criterion = top_loss if top else side_loss
    for e in range(epochs):
        net.train()
        bucket = []
        for j in range(steps):
            x, y, z = [m.to(device) for m in data.get(n)]
            opt.zero_grad(set_to_none=True)
            loss = criterion(net(x), y, z)
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 5.0 if top else 4.0)
            opt.step()
            sched.step()
            bucket.append(loss.detach())
            if (j == 3 and e == 0) or (j + 1) % 95 == 0 or j + 1 == steps:
                score = float(torch.stack(bucket).mean())
                if not math.isfinite(score):
                    raise ValueError("Training diverged")
                print(
                    e + 1,
                    j + 1,
                    round(score, 4),
                    "seconds",
                    round(time.monotonic() - t0, 1),
                    flush=True,
                )
                bucket = []
        torch.save(net.state_dict(), dest / f"epoch-{e + 1}.pt")


def export(path, name, top):
    import onnxruntime as rt

    if name.exists():
        raise FileExistsError(name)
    torch.set_num_threads(1)
    net = Detector(top)
    net.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
    net.eval()
    x = torch.rand(1, 3, 176, 400)
    torch.onnx.export(
        net,
        x,
        name,
        input_names=["image"],
        output_names=["maps"],
        opset_version=17,
        dynamic_axes={
            "image": {0: "N", 2: "H", 3: "W"},
            "maps": {0: "N", 2: "Y", 3: "X"},
        },
        dynamo=False,
    )
    sess = rt.InferenceSession(str(name), providers=["CPUExecutionProvider"])
    for v in [x, torch.rand(1, 3, 344, 624) * 2 - 1]:
        y = net(v).detach().numpy()
        got = sess.run(None, {"image": v.numpy()})[0]
        print(y.shape, "max_error", float(abs(y - got).max()))
        if not abs(y - got).max() < 0.001:
            raise ValueError("Conversion error")
    print(
        name,
        Path(name).stat().st_size,
        hashlib.sha256(Path(name).read_bytes()).hexdigest(),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    train = actions.add_parser("fit")
    save = actions.add_parser("export")
    for command in (train, save):
        command.add_argument("view", choices=["side", "top"])
        command.add_argument("input", type=Path)
        command.add_argument("output", type=Path)
    train.add_argument("--epochs", type=int)
    train.add_argument("--steps", type=int)
    train.add_argument("--resume", type=Path)
    train.add_argument("--hard", type=Path)
    args = parser.parse_args()
    if args.action == "fit":
        fit(
            args.input,
            args.output,
            args.view == "top",
            args.epochs,
            args.steps,
            args.resume,
            args.hard,
        )
    else:
        export(args.input, args.output, args.view == "top")
