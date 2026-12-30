"""Reproduce the silent demonstration and measured JSON, never embedding the source audio."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from football.analysis import run
from football.jobs import dump_json

SOURCE = "https://upload.wikimedia.org/wikipedia/commons/7/78/LADIES_HIGHLIGHTS-_EVERTON_4-0_OXFORD.webm"
CREDIT = {
    "name": "LADIES HIGHLIGHTS – EVERTON 4-0 OXFORD",
    "author": "Everton Football Club",
    "url": "https://commons.wikimedia.org/wiki/File:LADIES_HIGHLIGHTS-_EVERTON_4-0_OXFORD.webm",
    "license": "CC BY 3.0",
    "changes": "무음, 960×540, 25fps, H.264 변환. 추적 정보는 별도 표시.",
}
options = {"home": "에버턴", "away": "옥스퍼드", "mode": "standard", "colors": ["#5c54b5", "#fff267"]}
KICK_CREDIT = {
    "name": "37. Haftanın En İyi Golü (2021-22 Süper Lig) - Mario Balotelli (Adana Demirspor)",
    "author": "beIN SPORTS Türkiye",
    "url": "https://commons.wikimedia.org/wiki/File:37._Haftan%C4%B1n_En_%C4%B0yi_Gol%C3%BC_(2021-22_S%C3%BCper_Lig)_-_Mario_Balotelli_(Adana_Demirspor).webm",
    "license": "CC BY 3.0",
    "changes": "앞부분 7.2초 발췌, 무음, H.264 변환. 추적 정보는 별도 표시.",
}


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument(
        "--kick", action="store_true", help="등번호와 프리킥 검토용 7.2초 예시를 다시 분석합니다."
    )
    cli.add_argument("--analysis", type=Path, help="사용할 기존 자동 분석 JSON")
    a = cli.parse_args()
    if a.kick:
        video = ROOT / "web/kick.mp4"
        cfg = {
            "home": "갈라타사라이",
            "away": "아다나 데미르스포르",
            "mode": "detail",
            "shirts": True,
            "pose": "auto",
        }
        record = json.loads(a.analysis.read_text(encoding="utf-8")) if a.analysis else run(video, cfg)
        if (
            abs(record["info"]["duration"] - 7.2) > 0.05
            or record["info"].get("bytes", video.stat().st_size) != video.stat().st_size
        ):
            cli.error("프리킥 예시 영상과 분석 파일의 길이 또는 크기가 일치하지 않습니다.")
        record.update(credit=KICK_CREDIT)
        video.with_suffix(".json").write_text(dump_json(record), encoding="utf8")
        print(record["summary"], record["shirts"])
        return
    path = ROOT / "data/everton.webm"
    path.parent.mkdir(exist_ok=True)
    if not path.exists():
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-n",
                "-user_agent",
                "soccer-vision/0.1 (football analysis)",
                "-i",
                SOURCE,
                "-map",
                "0:v:0",
                "-an",
                "-map_metadata",
                "-1",
                "-c:v",
                "copy",
                str(path),
            ],
            check=True,
        )
    dest = ROOT / "web"
    if not (dest / "demo.mp4").exists():
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-n",
                "-i",
                str(path),
                "-an",
                "-map_metadata",
                "-1",
                "-vf",
                "fps=25,scale=960:540",
                "-c:v",
                "libx264",
                "-threads",
                "4",
                "-crf",
                "23",
                "-preset",
                "veryfast",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(dest / "demo.mp4"),
            ],
            check=True,
        )
    record = (
        json.loads(a.analysis.read_text(encoding="utf-8"))
        if a.analysis
        else run(path, {**options, "pose": "auto"})
    )
    # The viewer pairs a smaller, muted derivative with the original coordinates.
    record["info"].pop("bytes", None)
    record.update(credit=CREDIT)
    (dest / "demo.json").write_text(dump_json(record), encoding="utf8")
    print(record["summary"])


if __name__ == "__main__":
    main()
