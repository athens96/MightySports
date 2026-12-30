# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["torch==2.10.0", "ultralytics==8.3.253", "onnx>=1.16,<1.20", "onnxslim>=0.1.60", "onnxruntime>=1.20"]
# ///
"""Optional isolated, one-time export of the checksum-pinned ball11n checkpoint."""

import hashlib
import os
import tempfile
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
STAGE = ROOT / "data"
STAGE.mkdir(exist_ok=True)
(STAGE / "export-config").mkdir(exist_ok=True)
for key in ("MPLCONFIGDIR", "YOLO_CONFIG_DIR"):
    os.environ[key] = str(STAGE / "export-config")
os.environ["YOLO_OFFLINE"] = "true"

URL = "https://huggingface.co/boxerab/gst-python-ml-football/resolve/6ff6c36efe5d319d53dde44b2a93377caba74172/ball11n.pt"
SHA = "f0c1041f43806454083ad851fe2fbb3db48bc3d51a42430be219a22bedbb1714"


def main():
    import onnx
    import onnxslim
    import torch
    from torch import nn
    from ultralytics.nn.modules import block, conv, head
    from ultralytics.nn.tasks import DetectionModel

    ckpt = STAGE / "ball11n.pt"
    if not ckpt.exists():
        with urlopen(URL, timeout=60) as stream:
            blob = stream.read(6_000_000)
        if hashlib.sha256(blob).hexdigest() != SHA:
            raise ValueError("공 모델 검증 실패")
        ckpt.write_bytes(blob)
    if hashlib.sha256(ckpt.read_bytes()).hexdigest() != SHA:
        raise ValueError("공 모델 검증 실패")
    modules = [
        nn.SiLU,
        nn.BatchNorm2d,
        nn.ModuleList,
        nn.Sequential,
        nn.Conv2d,
        nn.Identity,
        nn.MaxPool2d,
        nn.Upsample,
        block.Attention,
        block.Bottleneck,
        block.C2PSA,
        block.C3k,
        block.C3k2,
        block.DFL,
        block.PSABlock,
        block.SPPF,
        conv.Concat,
        conv.Conv,
        conv.DWConv,
        head.Detect,
        DetectionModel,
    ]
    with torch.serialization.safe_globals(modules):
        data = torch.load(ckpt, map_location="cpu", weights_only=True)
    model = (data.get("ema") or data["model"]).float().eval()
    model = model.fuse(verbose=False)
    for layer in model.modules():
        if isinstance(layer, head.Detect):
            layer.dynamic = False
            layer.export = True
            layer.format = "onnx"
            layer.shape = None
    out = ROOT / "models" / "ball11.onnx"
    out.parent.mkdir(exist_ok=True)
    # Use a static square to support hardware-accelerated inference on Apple Silicon.
    example = torch.zeros((1, 3, 1280, 1280))
    with tempfile.TemporaryDirectory(dir=out.parent) as d, torch.inference_mode():
        raw = Path(d) / "raw.onnx"
        model(example)
        torch.onnx.export(
            model, example, raw, dynamo=False, opset_version=17, input_names=["images"], output_names=["ball"]
        )
        final = onnxslim.slim(onnx.load(str(raw)))
        onnx.checker.check_model(final)
        dst = Path(d) / "ball11.onnx"
        onnx.save(final, str(dst))
        dst.replace(out)
    print(out)


if __name__ == "__main__":
    main()
