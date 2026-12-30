"""Pinned local speech runtimes. No network activity from the player or on import."""

import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
FOLDER = ROOT / "models" / "tinyasr"
EXAMPLE = ROOT / "reports" / "speech" / "kick-ko.mp4"
BUNNY = ROOT / "node_modules" / "mediabunny"
REVISION = "c2e03f26442ab2e4b9e14c3919a85eede2f86d84"
RAW = f"https://raw.githubusercontent.com/dkaraush/tinyasr/{REVISION}"
FILES = {
    "tinyasr.wasm": (
        f"{RAW}/web/tinyasr.wasm",
        "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
    ),
    "tinyasr-relaxed.wasm": (
        f"{RAW}/web/tinyasr-relaxed.wasm",
        "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
    ),
    "silero_vad.onnx.gz": (
        f"{RAW}/models/silero_vad.onnx.gz",
        "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    ),
    "ko.tzf.gz": (
        f"{RAW}/models/ko.tzf.gz",
        "90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0",
    ),
    "en-ru-uk.tzf.gz": (
        f"{RAW}/models/en-ru-uk.tzf.gz",
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    ),
    "tinyasr-LICENSE.txt": (
        f"{RAW}/LICENSE",
        "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    ),
    "silero-LICENSE.txt": (
        "https://raw.githubusercontent.com/snakers4/silero-vad/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/LICENSE",
        "2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b",
    ),
}
# Workers use the same root-relative paths in each of the three loopback hosts.
ASSETS = {
    **{"/speech/" + name: FOLDER / name for name in FILES},
    "/speech/mediabunny.mjs": BUNNY / "dist" / "bundles" / "mediabunny.min.mjs",
    "/speech/mediabunny-LICENSE.txt": BUNNY / "LICENSE",
    **{
        "/speech/" + name: ROOT / "web" / name
        for name in (
            "voice-worker.mjs",
            "voice-engine.mjs",
            "voice-pcm.mjs",
            "voice-tap.mjs",
        )
    },
}
TYPES = {
    ".mjs": "text/javascript; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".mp4": "video/mp4",
    ".wasm": "application/wasm",
    ".gz": "application/gzip",
}


def asset(path):
    file = EXAMPLE if path == "/speech/kick-ko.mp4" else ASSETS.get(path)
    if file and file.is_file() and not file.is_symlink():
        return file, TYPES[Path(path).suffix]
    return None


def ready():
    return all(asset(key) for key in ASSETS)


def install():
    FOLDER.mkdir(exist_ok=True, parents=True)
    for name, (url, digest) in FILES.items():
        destination = FOLDER / name
        if (
            destination.is_file()
            and not destination.is_symlink()
            and hashlib.sha256(destination.read_bytes()).hexdigest() == digest
        ):
            continue
        print("중계 자막 모델 준비 ·", name, flush=True)
        with urlopen(url, timeout=60) as source:
            content = source.read(45 * 1024 * 1024)
        if hashlib.sha256(content).hexdigest() != digest:
            raise RuntimeError(f"{name} 파일 검증에 실패했습니다.")
        with NamedTemporaryFile(dir=FOLDER, delete=False, suffix=".part") as output:
            output.write(content)
        os.replace(output.name, destination)


if __name__ == "__main__":
    install()
