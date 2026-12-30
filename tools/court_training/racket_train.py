"""Train and export a compact causal tennis heat map.

Checkpoints contain only locally generated network state. ONNX inference
receives BGR and two earlier grayscale frames in that order, in [-1, 1].
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
from pathlib import Path

import cv2 as cv
import numpy as np
import torch
import torch.nn.functional as F
from racket_data import SIDE
from torch import nn


def block(a, b, stride=1):
    return nn.Sequential(
        nn.Conv2d(a, b, 3, stride, 1, bias=False), nn.BatchNorm2d(b), nn.SiLU()
    )


class Racket(nn.Module):
    def __init__(self):
        super().__init__()
        self.image = nn.Sequential(
            block(5, 16, 2), block(16, 24, 2), block(24, 24), block(24, 24)
        )
        self.context = nn.Sequential(
            block(24, 40, 2), block(40, 40), block(40, 36), block(36, 32)
        )
        self.readout = nn.Sequential(block(56, 36), block(36, 24), nn.Conv2d(24, 3, 1))
        self.readout[-1].bias.data[0] = -4.0

    def forward(self, x):
        f = self.image(x)
        m = F.interpolate(self.context(f), scale_factor=2, mode="nearest")
        return self.readout(torch.cat((f, m), dim=1))


class Patches:
    def __init__(self, path, seed, size=104, also=None):
        self.side = size
        self.rng = np.random.default_rng(seed)
        self.bags = [[], []]
        files = sorted(path.glob("*.json"))
        for directory in also or []:
            extra = sorted(directory.glob("*.json"))
            if not extra:
                raise ValueError("Missing hard examples")
            files += extra
        for meta in files:
            data = json.loads(meta.read_text())
            pixels = np.memmap(
                meta.with_suffix(".u8"),
                mode="r",
                dtype=np.uint8,
                shape=(len(data), SIDE, SIDE, 5),
            )
            for i, (_, _, x, y) in enumerate(data):
                self.bags[int(x >= 0)].append((pixels[i], x, y))
        self.grid = np.mgrid[: size // 4, : size // 4]
        print("patch counts", list(map(len, self.bags)))

    def one(self, k, target):
        rng = self.rng
        bag = self.bags[k]
        src, x, y = bag[rng.integers(len(bag))]
        h = self.side
        if not k:
            x = y = SIDE * 0.5
        a = cv.getRotationMatrix2D(
            (x, y), rng.uniform(-34, 34), rng.uniform(0.64, 1.31)
        )
        u, v = rng.uniform(6, h - 6, size=2)
        a[0, 2] += u - x
        a[1, 2] += v - y
        if rng.random() < 0.5:
            a[0] *= -1
            a[0, 2] += 2 * u
        if rng.random() < 0.14:
            a[1] *= -1
            a[1, 2] += 2 * v
        # All three inputs receive the same geometric augmentation.
        img = cv.warpAffine(src[:, :, :3], a, (h, h), borderValue=(115, 115, 115))
        past = cv.warpAffine(src[:, :, 3:], a, (h, h), borderValue=(115, 115))
        if rng.random() < 0.18:
            a = cv.getRotationMatrix2D((u, v), rng.uniform(-2.2, 2.2), 1.0)
            a[:, 2] += rng.uniform(-6, 6, size=2)
            past = cv.warpAffine(past, a, (h, h), borderMode=cv.BORDER_REFLECT)
        if rng.random() < 0.16:
            sigma = rng.uniform(0.35, 1.08)
            img = cv.GaussianBlur(img, (5, 5), sigma)
            past = cv.GaussianBlur(past, (5, 5), sigma)
        if rng.random() < 0.11:
            img = cv.cvtColor(cv.cvtColor(img, cv.COLOR_BGR2GRAY), cv.COLOR_GRAY2BGR)
        if rng.random() < 0.08:
            past[:] = cv.cvtColor(img, cv.COLOR_BGR2GRAY)[:, :, None]
        if k:
            ix, iy = int(u / 4), int(v / 4)
            d = (self.grid[1] - ix) ** 2 + (self.grid[0] - iy) ** 2
            target[0] = np.exp(-0.60 * d)
            target[1, iy, ix] = u / 4 - ix - 0.5
            target[2, iy, ix] = v / 4 - iy - 0.5
        return np.dstack((img, past))

    def batch(self, n):
        target = np.zeros((n, 3, self.side // 4, self.side // 4), dtype=np.float32)
        raw = np.stack([self.one(i % 2, target[i]) for i in range(n)])
        gain = self.rng.uniform(0.76, 1.27, (n, 1, 1, 1)).astype("f")
        gain = gain * self.rng.uniform(0.91, 1.09, (n, 1, 1, 5)).astype("f")
        gain[:, :, :, 4] = gain[:, :, :, 3]
        offset = self.rng.uniform(-0.26, 0.26, (n, 1, 1, 1)).astype("f")
        pics = (raw.astype("f") / 127.5 - 1.0) * gain + offset
        return torch.from_numpy(pics.transpose(0, 3, 1, 2).copy()), torch.from_numpy(
            target
        )


def fit(
    data, output, epochs=26, steps=440, n=48, weights=None, hard=None, refine=False
):
    output.mkdir(exist_ok=False)
    start = time.monotonic()
    torch.manual_seed(2727)
    cv.setNumThreads(1)
    torch.set_num_threads(3)
    dataset = Patches(
        data, 40632 if refine else 8015 if not weights else 1705, also=hard
    )
    device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    model = Racket().to(device)
    if weights:
        model.load_state_dict(
            torch.load(weights, weights_only=True, map_location="cpu")
        )
    optimiser = torch.optim.AdamW(model.parameters(), 0.002, weight_decay=0.012)
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimiser,
        0.00062 if refine else 0.00125 if weights else 0.0026,
        epochs=epochs,
        steps_per_epoch=steps,
        pct_start=0.12,
    )
    print("parameters", sum(p.numel() for p in model.parameters()), device)
    for epoch in range(1, epochs + 1):
        model.train()
        losses = []
        for step in range(1, steps + 1):
            x, y = (t.to(device) for t in dataset.batch(n))
            optimiser.zero_grad(set_to_none=True)
            z = model(x)
            logit = z[:, 0]
            mask = y[:, 0].eq(1).float()
            prob = logit.sigmoid()
            pos = (1 - prob) ** 2 * F.softplus(-logit) * mask
            neg = prob**2 * F.softplus(logit) * (1 - y[:, 0]) ** 4
            reg = (
                F.smooth_l1_loss(z[:, 1:], y[:, 1:], beta=0.28, reduction="none").sum(1)
                * mask
            )
            loss = (pos + neg + 0.22 * reg).sum() / (n // 2)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 4.0)
            optimiser.step()
            schedule.step()
            losses.append(loss.detach())
            if (epoch == 1 and step == 2) or step == steps or step % 220 == 0:
                score = prob.detach().flatten(1)
                high = score.amax(-1).cpu().numpy()
                ids = score.argmax(-1)[1::2] - y[1::2, 0].flatten(1).argmax(-1)
                print(
                    epoch,
                    step,
                    round(float(torch.stack(losses).mean()), 4),
                    "pos",
                    round(float(high[1::2].mean()), 3),
                    "neg",
                    round(float(high[::2].mean()), 3),
                    "exact",
                    round(float(ids.eq(0).float().mean()), 3),
                    "seconds",
                    round(time.monotonic() - start, 1),
                    flush=True,
                )
                losses.clear()
        torch.save(model.state_dict(), output / f"epoch-{epoch}.pt")


def export(weights, path):
    import onnxruntime as ort

    torch.set_num_threads(1)
    model = Racket()
    model.load_state_dict(torch.load(weights, weights_only=True, map_location="cpu"))
    model.eval()
    x = torch.rand(1, 5, 128, 232) * 2 - 1
    torch.onnx.export(
        model,
        x,
        path,
        input_names=["image"],
        output_names=["maps"],
        opset_version=17,
        dynamic_axes={
            "image": {0: "N", 2: "H", 3: "W"},
            "maps": {0: "N", 2: "Y", 3: "X"},
        },
        dynamo=False,
    )
    net = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    for inp in (x, torch.rand(1, 5, 328, 512) * 2 - 1):
        a = model(inp).detach().numpy()
        b = net.run(None, {"image": inp.numpy()})[0]
        error = float(abs(a - b).max())
        print("output", a.shape, "error", error)
        if not error < 0.001:
            raise ValueError("Conversion error")
    print(path.stat().st_size, hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["fit", "export"])
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--epochs", type=int, default=26)
    parser.add_argument("--steps", type=int, default=440)
    parser.add_argument("--resume", type=Path)
    parser.add_argument("--hard", type=Path, action="append")
    parser.add_argument("--refine", action="store_true")
    args = parser.parse_args()
    if args.action == "fit":
        fit(
            args.input,
            args.output,
            args.epochs,
            args.steps,
            weights=args.resume,
            hard=args.hard,
            refine=args.refine,
        )
    else:
        export(args.input, args.output)
