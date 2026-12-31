"""Train and export the small network that dates an action in a match video.

Three neighbouring grey pictures become one code of 96 numbers. A window of
fifteen codes gives one score per action. The exported file advances by one
picture, so a session keeps fourteen codes instead of the pictures.

Checkpoints contain only locally generated network state.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

PAST, NEXT, CODES = 10, 4, 96
SIZE = 144, 256
TENNIS = (
    "near_court_serve",
    "near_court_swing",
    "far_court_serve",
    "far_court_swing",
    "near_court_bounce",
    "far_court_bounce",
)
BODY = "mobilenetv4_conv_small_050.e3000_r224_in1k"


class Picture(nn.Module):
    def __init__(self, pretrained):
        super().__init__()
        import timm

        self.body = timm.create_model(
            BODY, pretrained=pretrained, num_classes=0, global_pool="avg", in_chans=3
        )
        self.fc = nn.Linear(self.body.head_hidden_size, CODES)

    def forward(self, x):
        return self.fc(self.body((x - 0.45) / 0.22))


class Each(nn.GroupNorm):
    """Normalise every moment by itself.

    Statistics over a whole window would differ between training and a live
    session, which receives one picture at a time.
    """

    def forward(self, x):
        b, c, t = x.shape
        x = super().forward(x.transpose(1, 2).reshape(b * t, c))
        return x.reshape(b, t, c).transpose(1, 2)


class Moment(nn.Module):
    """Fifteen codes in, one row of scores out. No padding hides the window."""

    def __init__(self, outputs):
        super().__init__()
        self.a, self.b = nn.Conv1d(CODES, CODES, 9), nn.Conv1d(CODES, CODES, 7)
        self.n, self.m = Each(8, CODES), Each(8, CODES)
        self.d = nn.Dropout(0.3)
        self.o = nn.Conv1d(CODES, outputs, 1)
        nn.init.constant_(self.o.bias, -3.5)

    def forward(self, x):
        x = torch.relu(self.n(self.a(self.d(x))))
        return self.o(self.d(torch.relu(self.m(self.b(x)))))


class Action(nn.Module):
    def __init__(self, outputs, pretrained=False):
        super().__init__()
        self.stem = Picture(pretrained)
        self.head = Moment(outputs)

    def forward(self, x):
        b, t, h, w = x.shape
        rows = torch.stack([x[:, :-2], x[:, 1:-1], x[:, 2:]], 2)
        codes = self.stem(rows.reshape(-1, 3, h, w)).reshape(b, t - 2, -1)
        return self.head(codes.transpose(1, 2))


class Step(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, frames, past):
        code = self.net.stem(frames / 255)
        window = torch.cat([past, code[:, :, None]], 2)
        return code, self.net.head(window)[:, :, 0]


def targets(count, events, single):
    """A narrow peak over the marked picture. One output merges every contact."""
    y = np.zeros((count, 1 if single else len(TENNIS)), np.float32)
    for name, t in events:
        column = 0 if name == "release" else TENNIS.index(name)
        if single:
            if column > 3:
                continue
            column = 0
        for k in range(math.floor(t) - 1, math.ceil(t) + 2):
            if 0 <= k < count:
                y[k, column] = max(y[k, column], 1 - abs(k - t) / 1.8, 0)
    return y


def shade(c):
    """Lay light over a window that does not move with the play.

    A stadium shadow over half of the court, a dark or bright exposure and a
    broadcast graphic hid every stroke of one validation match before this.
    """
    h, w = c.shape[1:]
    c = c.pow(random.uniform(0.65, 1.5))
    if random.random() < 0.45:
        turn = random.uniform(0, 2 * math.pi)
        y, x = torch.meshgrid(
            torch.arange(h).float(), torch.arange(w).float(), indexing="ij"
        )
        across = (x - random.uniform(0.15, 0.85) * w) * math.cos(turn)
        across += (y - random.uniform(0.15, 0.85) * h) * math.sin(turn)
        edge = torch.sigmoid(across / random.uniform(0.4, 3))
        c = c * (1 - random.uniform(0.3, 0.75) * edge)
    if random.random() < 0.35:
        c = c.clone()
        for _ in range(random.randint(1, 3)):
            i, j = random.randint(6, 40), random.randint(10, 80)
            rows = random.randint(0, h // 4), random.randint(h * 3 // 4 - i // 2, h - i)
            top, left = random.choice(rows), random.randint(0, w - j)
            marks = F.interpolate(torch.rand(1, 1, 5, 9), size=(i, j))[0, 0]
            c[:, top : top + i, left : left + j] = random.random() * 0.7 + 0.3 * marks
    return c


class Windows(torch.utils.data.IterableDataset):
    """Random windows. Each folder is drawn equally often, whatever its size."""

    def __init__(self, folders, length, single, seed, shaded=False):
        self.length, self.seed, self.sets = length, seed, []
        self.shaded = shaded
        for folder in folders:
            rows = []
            for meta in sorted(Path(folder).glob("*.json")):
                pixels = np.load(
                    meta.with_suffix(".npy"), mmap_mode="r", allow_pickle=False
                )
                events = json.loads(meta.read_text())["events"]
                rows.append((pixels, targets(len(pixels), events, single)))
            if not rows:
                raise ValueError(f"No prepared clips in {folder}")
            self.sets.append(rows)
            print(folder, len(rows), "clips", sum(len(x) for x, _ in rows), "pictures")

    def one(self):
        x, y = random.choice(random.choice(self.sets))
        n, size = len(x), self.length + 2
        start = random.randint(-8, max(-8, n - size + 8))
        when = np.arange(start, start + size)
        index = np.clip(when, 0, n - 1)
        label = y[index].copy()
        label[(when < 0) | (when >= n)] = 0
        c = torch.from_numpy(np.asarray(x[index])).float() / 255
        # Each change below applies to the whole window. Motion stays real.
        if self.shaded:
            c = shade(c)
        if random.random() < 0.5:
            c = c.flip(-1)
        gain, shift = random.uniform(0.7, 1.35), random.uniform(-0.13, 0.13)
        c = ((c - 0.5) * gain + 0.5 + shift).clamp(0, 1)
        if random.random() < 0.7:
            s = random.uniform(0.78, 1)
            h, w = round(SIZE[0] * s), round(SIZE[1] * s)
            i, j = random.randint(0, SIZE[0] - h), random.randint(0, SIZE[1] - w)
            view = c[:, None, i : i + h, j : j + w]
            c = F.interpolate(view, size=SIZE, mode="bilinear", align_corners=False)
            c = c[:, 0]
        if random.random() < 0.25:
            c = F.avg_pool2d(c[:, None], 3, 1, 1)[:, 0]
        if random.random() < 0.3:
            c = (c + torch.randn_like(c) * random.uniform(0, 0.04)).clamp(0, 1)
        return c, torch.from_numpy(label)

    def __iter__(self):
        worker = torch.utils.data.get_worker_info()
        seed = self.seed * 100 + (worker.id if worker else 0)
        random.seed(seed)
        np.random.seed(seed)
        torch.manual_seed(seed)
        while True:
            yield self.one()


def loss_of(z, y):
    p = torch.sigmoid(z)
    raw = F.binary_cross_entropy_with_logits(z, y, reduction="none")
    hard = (p - y).abs().clamp(min=0.02)
    return (raw * (1 + 5 * y) * hard).sum() / max(1, y.gt(0.5).sum())


def fit(args):
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    net = Action(1 if args.single else len(TENNIS), pretrained=True).to(device)
    if args.resume:
        saved = torch.load(args.resume, map_location="cpu", weights_only=True)
        own = net.state_dict()
        # A different number of outputs keeps its fresh last layer.
        net.load_state_dict(
            {k: v if own[k].shape == v.shape else own[k] for k, v in saved.items()}
        )
    slow = list(net.stem.body.parameters())
    fast = [*net.stem.fc.parameters(), *net.head.parameters()]
    optim = torch.optim.AdamW(
        [{"params": slow, "lr": args.rate / 2}, {"params": fast, "lr": args.rate}],
        weight_decay=0.02,
    )
    top = [g["lr"] for g in optim.param_groups]
    data = Windows(args.data, args.length, args.single, args.seed, args.shade)
    feed = iter(
        torch.utils.data.DataLoader(
            data,
            batch_size=args.batch,
            num_workers=4,
            prefetch_factor=4,
            persistent_workers=True,
        )
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    start, run = time.monotonic(), 0.0
    for i in range(1, args.steps + 1):
        scale = min(1, i / 300) * (0.5 + 0.5 * math.cos(math.pi * i / args.steps))
        for group, rate in zip(optim.param_groups, top):
            group["lr"] = rate * scale + 1e-6
        x, y = next(feed)
        y = y[:, 2 + PAST : y.shape[1] - NEXT].transpose(1, 2).to(device)
        loss = loss_of(net(x.to(device)), y)
        optim.zero_grad()
        loss.backward()
        nn.utils.clip_grad_norm_(net.parameters(), 2.0)
        optim.step()
        run += loss.item()
        if i % 100 == 0:
            each = (time.monotonic() - start) / i
            print(i, round(run / 100, 4), round(each, 3), "s/step", flush=True)
            run = 0.0
        if i % 1000 == 0 or i == args.steps:
            torch.save(net.state_dict(), args.output)


def load(path):
    saved = torch.load(path, map_location="cpu", weights_only=True)
    net = Action(saved["head.o.weight"].shape[0])
    net.load_state_dict(saved)
    return net.eval()


def stream(net, pictures):
    """Scores of a clip fed one picture at a time, exactly as in the app."""
    past, out, last = None, [], len(pictures) - 1
    for i in range(len(pictures) + NEXT):
        frames = pictures[np.clip([i - 2, i - 1, i], 0, last)][None]
        feed = {"frames": frames.astype(np.float32)}
        blank = np.zeros((1, CODES, PAST + NEXT), np.float32)
        code, scores = net.run(None, {**feed, "past": blank if past is None else past})
        if past is None:
            past = np.repeat(code[:, :, None], PAST + NEXT, 2)
        past = np.concatenate([past[:, :, 1:], code[:, :, None]], 2)
        if i >= NEXT:
            out.append(scores[0])
    return np.array(out)


def whole(net, pictures):
    """Scores of the same clip in one pass, as during training."""
    index = np.arange(-2 - PAST, len(pictures) + NEXT)
    x = torch.from_numpy(pictures[np.clip(index, 0, len(pictures) - 1)][None])
    with torch.no_grad():
        return net(x.float() / 255)[0].T.numpy()


def export(args):
    import onnxruntime as ort

    own = load(args.checkpoint)
    sample = torch.zeros(1, 3, *SIZE), torch.zeros(1, CODES, PAST + NEXT)
    torch.onnx.export(
        Step(own).eval(),
        sample,
        str(args.output),
        input_names=["frames", "past"],
        output_names=["code", "logits"],
        opset_version=17,
        dynamo=False,
    )
    net = ort.InferenceSession(str(args.output), providers=["CPUExecutionProvider"])
    clip = np.random.default_rng(0).integers(0, 255, (40, *SIZE), np.uint8)
    gap = float(np.abs(stream(net, clip) - whole(own, clip)).max())
    if gap > 1e-3:
        raise ValueError(f"A live session differs from training by {gap}")
    data = args.output.read_bytes()
    print(hashlib.sha256(data).hexdigest(), len(data), "bytes, largest gap", gap)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True)
    p = sub.add_parser("fit")
    p.add_argument("data", nargs="+", type=Path)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--single", action="store_true", help="one score for any release")
    p.add_argument("--shade", action="store_true", help="add shadows and graphics")
    p.add_argument("--resume", type=Path)
    p.add_argument("--steps", type=int, default=4000)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--length", type=int, default=48)
    p.add_argument("--rate", type=float, default=6e-4)
    p.add_argument("--seed", type=int, default=7)
    p.set_defaults(run=fit)
    p = sub.add_parser("export")
    p.add_argument("checkpoint", type=Path)
    p.add_argument("output", type=Path)
    p.set_defaults(run=export)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
