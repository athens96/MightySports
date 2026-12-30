"""Make a personal, local speech test using the existing CC BY free-kick clip.

No network, model inference, precomputed captions or bundled voice recording.
"""

import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from paths import SOCCER
from speech_assets import EXAMPLE


def build():
    ffmpeg, say = shutil.which("ffmpeg"), shutil.which("say")
    if not ffmpeg or not say or sys.platform != "darwin":
        raise SystemExit(
            "선택 예시 생성에는 macOS의 한국어 Yuna 음성과 ffmpeg가 필요합니다."
        )
    web = SOCCER / "web"
    if not (web / "kick.mp4").is_file():
        raise SystemExit(
            "이 실습에는 로컬 예시 soccer-vision/web/kick.mp4가 필요합니다. "
            "앱에서 해설이 있는 녹화 파일을 직접 열어도 됩니다."
        )
    credit = json.loads((web / "kick.json").read_text(encoding="utf-8"))["credit"]
    EXAMPLE.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=EXAMPLE.parent) as folder:
        temp = Path(folder)
        args = [ffmpeg, "-v", "error", "-i", str(web / "kick.mp4")]
        for i, phrase in enumerate(["프리킥입니다.", "골문을 향한 강력한 슈팅입니다."]):
            part = temp / f"{i}.aiff"
            subprocess.run(
                [say, "-v", "Yuna", "-r", "184", "-o", str(part), phrase], check=True
            )
            args.extend(["-i", str(part)])
        dest = temp / "test.mp4"
        mix = (
            "[1:a]aresample=48000,adelay=1650:all=1[a];"
            "[2:a]aresample=48000,adelay=2880:all=1[b];"
            "[a][b]amix=inputs=2:normalize=0,apad[speech]"
        )
        subprocess.run(
            args
            + [
                "-filter_complex",
                mix,
                "-map",
                "0:v:0",
                "-map",
                "[speech]",
                "-t",
                "7.2",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-b:a",
                "112k",
                "-metadata",
                "title=프리킥 · 한국어 합성 해설 연습",
                "-metadata",
                "artist=" + credit["author"],
                "-metadata",
                "comment="
                + credit["license"]
                + " "
                + credit["url"]
                + " · 7.2초 발췌, 한국어 합성 시험 음성 추가",
                "-movflags",
                "+faststart",
                str(dest),
            ],
            check=True,
        )
        dest.replace(EXAMPLE)
    print("프리킥 영상과 한국어 합성 해설을 준비했습니다.", EXAMPLE)


if __name__ == "__main__":
    build()
