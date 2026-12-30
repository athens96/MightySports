"""Install only the pinned ONNX artifacts. The server never downloads at runtime."""

from __future__ import annotations

import argparse
import hashlib
import tempfile
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1] / "models"


@dataclass(frozen=True)
class Model:
    name: str
    digest: str
    size: int
    url: str


MODELS = {
    "basketball": Model(
        "basketball-yolox-m-640.onnx",
        "5f2f05c6890f513a06e6c94154363b351c1eefde0c57b2c9b16c2d48557d5c77",
        101223226,
        "https://huggingface.co/ortizeg/basketball-yolox-m-640/resolve/"
        "ad60ffd84c819ed2e0e73e90ef872a99810eae60/yolox_m_basketball_640.onnx",
    ),
    "tennis": Model(
        "tennis-ball.onnx",
        "0020f0356923712947d223fcbbe053748ee862f5642c963041a6dc67ca8f910d",
        12091096,
        "https://huggingface.co/Maxwelli/tennis-ball-detection/resolve/"
        "6602c9e44b7962dc462ab0939c1fb16b62d49b78/best.onnx",
    ),
}


@lru_cache(maxsize=12)
def _digest(path, size, updated):
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def installed(sport, root=ROOT):
    if sport not in MODELS:
        raise ValueError("모델 종목을 확인하세요.")
    spec = MODELS[sport]
    path = root / spec.name
    try:
        stat = path.stat()
        if (
            not path.is_symlink()
            and path.is_file()
            and stat.st_size == spec.size
            and _digest(path, stat.st_size, stat.st_mtime_ns) == spec.digest
        ):
            return path
    except OSError:
        pass
    return None


def install(sport):
    if installed(sport):
        return installed(sport)
    spec = MODELS[sport]
    ROOT.mkdir(exist_ok=True)
    source = ROOT / spec.name
    if source.exists() or source.is_symlink():
        raise ValueError(
            f"기존 {source.name}을 확인하세요. 등록된 파일과 달라 덮어쓰지 않았습니다."
        )
    with tempfile.TemporaryDirectory(dir=ROOT) as scratch:
        path = Path(scratch) / spec.name
        with urlopen(spec.url, timeout=90) as data, path.open("xb") as f:
            while part := data.read(1024 * 256):
                if f.tell() + len(part) > spec.size:
                    raise ValueError("모델 파일의 크기가 맞지 않습니다.")
                f.write(part)
        if not installed(sport, Path(scratch)):
            raise ValueError(f"{spec.name} 검증에 실패했습니다.")
        path.rename(source)
    return source


def main():
    cli = argparse.ArgumentParser(description="농구·테니스 영상 분석 모델 준비")
    cli.add_argument("--sport", choices=MODELS)
    opts = cli.parse_args()
    for key in [opts.sport] if opts.sport else MODELS:
        print(install(key))


if __name__ == "__main__":
    main()
