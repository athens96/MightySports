"""Mighty Sports: python3 start.py [--setup] [--port 8790]."""

import os
import shutil
import subprocess
import sys

from paths import BASEBALL, HERE, SOCCER

PYTHON = SOCCER / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def setup_speech():
    import speech_assets

    if not speech_assets.asset("/speech/mediabunny.mjs"):
        npm = shutil.which("npm")
        if not npm:
            raise SystemExit("중계 자막을 준비하려면 Node.js(npm)가 필요합니다.")
        subprocess.run([npm, "ci"], cwd=HERE, check=True)
    speech_assets.install()
    print("중계 자막 · 한국어와 영어 준비 완료")


def setup(lite=False):
    uv = shutil.which("uv")
    npm = shutil.which("npm")
    if not (uv and npm and shutil.which("node")):
        raise SystemExit(
            "준비에는 uv와 Node.js(npm)가 필요합니다. README의 설치 항목을 확인하세요."
        )
    subprocess.run([uv, "sync", "--locked"], cwd=SOCCER, check=True)
    for app in (BASEBALL, SOCCER, HERE):
        if not (app / "node_modules" / "esbuild" / "package.json").exists():
            subprocess.run([npm, "ci"], cwd=app, check=True)
    subprocess.run([npm, "run", "build:vision"], cwd=BASEBALL, check=True)
    subprocess.run(
        [str(PYTHON), "tools/weights.py", *(["--lite"] if lite else [])],
        cwd=SOCCER,
        check=True,
    )
    if not lite:
        subprocess.run([str(PYTHON), "-m", "courts.weights"], cwd=HERE, check=True)
        setup_speech()


def main(args):
    if "--setup-speech" in args:
        setup_speech()
        args = [item for item in args if item != "--setup-speech"]
        if not args:
            return
    if "--setup" in args or "--setup-lite" in args:
        setup("--setup-lite" in args)
        args = [item for item in args if item not in {"--setup", "--setup-lite"}]
    if not PYTHON.is_file():
        raise SystemExit(
            "첫 실행은 python3 start.py --setup 으로 모델과 실행 환경을 준비하세요."
        )
    os.execv(str(PYTHON), [str(PYTHON), str(HERE / "studio.py"), *args])


if __name__ == "__main__":
    main(sys.argv[1:])
