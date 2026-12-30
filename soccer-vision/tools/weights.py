"""Download pinned ONNX files. Video analysis itself is entirely local."""

import argparse
import hashlib
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
POSE_SOURCE = {
    "rtmo": "https://download.openmmlab.com/mmpose/v1/projects/rtmo/onnx_sdk/"
    "rtmo-s_8xb32-600e_body7-640x640-dac2bf74_20231211.zip",
    "movenet": "https://huggingface.co/Xenova/movenet-multipose-lightning/resolve/"
    "8506174df310cf154b97352afa98d1ea4b1e4b47/onnx/model.onnx",
}
SOURCES = {
    "players": (
        "lukasiktar11/football-player-detector/resolve/813e4535a3e0697f2f9de8a09efd24775df09acb/best.onnx",
        "42b55d638a2d0f6253260e026311b4f6f5fbc373ef17eebf7e0e3acbb5b49c2f",
    ),
    "field": (
        "SzymonKulpinski/football-pitch-detection-onnx/resolve/43bbb4cae8fd525e4dbdc91f456262c7c67dbe45/football-pitch-detection.onnx",
        "49a3363bd132752d4b96751ab4b69eadcd5135f65fae0cc43d81ed2537b44484",
    ),
    "ball": (
        "acatorcini/yolov9-soccer-ball/resolve/b30df5abc9f3eda4a9d326d953be12b3541a14b4/v9b_best.onnx",
        "9fd2031e5bced9dff47a48bae8c6809dd56493124ef8924ae28a3ce26a17a441",
    ),
    "football": (
        "boxerab/gst-python-ml-football/resolve/6ff6c36efe5d319d53dde44b2a93377caba74172/football.onnx",
        "80c093f8f67e866232f3e31e71809071cf4f6c97914ab7c0cd82cbb8d6e30dfb",
    ),
}


def check(path, digest):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def fetch(name, url, expected, path, *, zipped=False):
    path.parent.mkdir(exist_ok=True)
    if path.exists() and check(path, expected):
        print(f"{name} 준비됨")
        return
    print(f"{name} 모델 준비 중", flush=True)
    request = Request(url, headers={"User-Agent": "soccer-vision-local/0.1"})
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        file = Path(tmp) / "download"
        with urlopen(request, timeout=90) as source, file.open("wb") as target:
            while buf := source.read(1024 * 1024):
                target.write(buf)
        if zipped:
            with zipfile.ZipFile(file) as archive:
                entries = [info for info in archive.infolist() if info.filename.endswith(".onnx")]
                if len(entries) != 1 or entries[0].file_size > 128 * 1024 * 1024:
                    raise ValueError(f"{name} 압축 파일의 ONNX 구성을 확인하세요.")
                file = Path(tmp) / "weights"
                with archive.open(entries[0]) as source, file.open("wb") as target:
                    shutil.copyfileobj(source, target)
        if not check(file, expected):
            raise ValueError(f"{name} 모델의 SHA256이 원본과 다릅니다.")
        file.replace(path)
    print(f"{name} 준비됨", flush=True)


def prepare(name):
    resource, expected = SOURCES[name]
    fetch(name, "https://huggingface.co/" + resource, expected, ROOT / "models" / (name + ".onnx"))


def prepare_pose():
    sys.path.insert(0, str(ROOT / "src"))
    from football.pose import WEIGHTS, available

    installed = available()
    for name, (file, expected) in WEIGHTS.items():
        if name in installed:
            print(f"{name} 준비됨 · {installed[name]}")
            continue
        fetch(name, POSE_SOURCE[name], expected, ROOT / "models" / file, zipped=name == "rtmo")


def main():
    parser = argparse.ArgumentParser(description="선수, 경기장, 공 추적 모델 준비")
    parser.add_argument("names", nargs="*", help="개별 모델 이름. 생략하면 권장 모델 전체")
    parser.add_argument("--lite", action="store_true", help="PyTorch 변환 없이 보조 공 모델 사용")
    parser.add_argument("--pose", action="store_true", help="야구와 공유할 자세 모델이 없으면 내려받기")
    options = parser.parse_args()
    names = options.names or ["players", "football", "field", "ball" if options.lite else "ball11"]
    unknown = set(names) - {*SOURCES, "ball11"}
    if unknown:
        parser.error(f"모델명 확인 필요 {sorted(unknown)}")
    for key in names:
        if key != "ball11":
            prepare(key)
        elif not (ROOT / "models" / "ball11.onnx").is_file():
            subprocess.run(
                ["uv", "run", "--python", "3.12", "--script", str(ROOT / "tools" / "ball_export.py")],
                cwd=ROOT,
                check=True,
            )
        else:
            print("ball11 준비됨")
    if options.pose:
        prepare_pose()


if __name__ == "__main__":
    main()
