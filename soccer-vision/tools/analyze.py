"""Batch analysis, without starting a web server."""

import argparse
import json
import sys
from contextlib import nullcontext
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from football.analysis import run
from football.jobs import dump_json


class EventFeed:
    """A line per change. A late caption updates the existing event by id."""

    def __init__(self, output):
        self.output = output
        self.seen = {}

    def update(self, record):
        t = record["frames"][-1]["t"] if record["frames"] else record["settings"]["start"]
        for event in record["events"]:
            key = event["id"]
            if self.seen.get(key) == event:
                continue
            op = "update" if key in self.seen else "add"
            self.output.write(dump_json({"op": op, "at": t, "event": event}) + "\n")
            self.seen[key] = deepcopy(event)
        for key in ("finish", "endHint"):
            value = record.get(key)
            if self.seen.get(key) != value:
                self.output.write(dump_json({"op": key, "at": t, "value": value}) + "\n")
                self.seen[key] = deepcopy(value)
        self.output.flush()


def cli():
    p = argparse.ArgumentParser(description="축구 녹화 영상을 로컬에서 분석하고 JSON으로 저장합니다.")
    p.add_argument("video", type=Path)
    p.add_argument("-o", "--output", type=Path, required=True)
    p.add_argument("--home", default="홈")
    p.add_argument("--away", default="원정")
    p.add_argument("--colors", nargs=2, metavar=("HOME", "AWAY"))
    p.add_argument("--mode", choices=["fast", "standard", "detail"], default="standard")
    p.add_argument(
        "--pose",
        choices=["off", "auto", "rtmo", "movenet"],
        default="auto",
        help="선수 자세와 공 접촉 분석. auto는 RTMO와 MoveNet을 교차 확인합니다.",
    )
    p.add_argument("--start", type=float, default=0)
    p.add_argument("--end", type=float)
    p.add_argument("--no-ocr", dest="ocr", action="store_false")
    p.add_argument(
        "--shirts", action="store_true", help="같은 선수에게 반복 관측된 등번호 후보를 저장합니다."
    )
    p.add_argument("--region", nargs=4, type=float, metavar=("X", "Y", "WIDTH", "HEIGHT"))
    p.add_argument("--skip", nargs=2, action="append", default=[], type=float, metavar=("FROM", "TO"))
    p.add_argument("--cpu", action="store_true")
    camera = p.add_mutually_exclusive_group()
    camera.add_argument("--camera", type=Path, help="이 영상에서 측정한 고정 카메라 기준점 JSON")
    camera.add_argument("--landmarks", type=Path, help="영상 시각별 경기장 기준점 JSON")
    p.add_argument("--events", type=Path, help="분석 도중 새 기록과 수정 사항을 받을 JSONL 파일")
    a = p.parse_args()
    if (
        a.output.suffix.lower() != ".json"
        or a.output.resolve() == a.video.resolve()
        or (a.camera and a.camera.resolve() == a.output.resolve())
        or (a.landmarks and a.landmarks.resolve() == a.output.resolve())
    ):
        p.error("JSON 파일을 별도 경로로 지정하세요.")
    if a.landmarks:
        try:
            a.views = json.loads(a.landmarks.read_text(encoding="utf8"))
        except (OSError, ValueError) as e:
            p.error("경기장 기준점 파일을 읽을 수 없습니다. " + str(e))
    if a.events:
        if a.events.suffix.lower() != ".jsonl" or a.events.resolve() in {
            a.video.resolve(),
            a.output.resolve(),
            a.camera.resolve() if a.camera else None,
            a.landmarks.resolve() if a.landmarks else None,
        }:
            p.error("이벤트는 별도 JSONL 파일로 지정하세요.")
        a.events.parent.mkdir(parents=True, exist_ok=True)

    def show(record):
        if feed:
            feed.update(record)
        pos = record["frames"][-1]["t"] if record["frames"] else 0.0
        print(
            f"\r{pos:7.1f}초 / {record['settings']['end']:.1f}초   후보 {len(record['events'])}건",
            end="",
            flush=True,
        )

    with a.events.open("w", encoding="utf8") if a.events else nullcontext() as stream:
        feed = EventFeed(stream) if stream else None
        item = run(a.video, vars(a), cpu=a.cpu, progress=show, profile=a.camera)
    item["info"]["bytes"] = a.video.stat().st_size
    a.output.parent.mkdir(parents=True, exist_ok=True)
    part = a.output.with_suffix(".json.part")
    part.write_text(
        json.dumps(item, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf8"
    )
    part.replace(a.output)
    print("\n", a.output, item["summary"], f"{item['elapsed']}초 소요")


if __name__ == "__main__":
    cli()
