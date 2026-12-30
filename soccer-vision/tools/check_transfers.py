"""Check past transfer candidates using the same evidence tests as the online analyzer."""

from __future__ import annotations

import argparse
import json
import sys
from bisect import bisect_left, bisect_right
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from football.game import transfer_issue


def issues(record):
    """Return reasons by original event id. Do not change any frame or event."""
    frames = record["frames"]
    times = [f["t"] for f in frames]
    result = {}
    for e in record["events"]:
        if e["type"] not in ("pass", "turnover") or e.get("source") != "motion":
            continue
        start, end = e["from"], e["known"]
        at = bisect_left(times, start - 0.30)
        until = bisect_right(times, end)
        recent = [f for f in frames[at:until] if f["state"] == "play" and f["scene"] == e["scene"]]
        passed = e["type"] == "pass"
        sender, receiver = (e["track"], e["other"]) if passed else (e["other"], e["track"])
        why = transfer_issue(recent, sender, receiver, start, e["t"], passed)
        if why:
            result[e["id"]] = why
    return result


def checked(record, problems):
    ed = record.get("edits") or {"patches": [], "hidden": [], "skip": [], "players": {}}
    reviewed = {e["id"] for e in ed["patches"]}
    hidden = list(dict.fromkeys([*ed["hidden"], *(k for k in problems if k not in reviewed)]))
    return {**record, "edits": {**ed, "hidden": hidden, "transferChecks": problems}}


def main():
    parser = argparse.ArgumentParser(
        description="기존 패스 및 소유 전환 후보를 저장한 관측 좌표로 재검사합니다."
    )
    parser.add_argument("record", type=Path)
    parser.add_argument("-o", "--out", type=Path, help="불확실한 후보를 제외 목록으로 옮긴 새 검토 JSON")
    args = parser.parse_args()
    if args.out and (args.out.suffix.lower() != ".json" or args.out.exists()):
        parser.error("새 JSON 파일 경로를 지정하세요.")
    data = json.loads(args.record.read_text(encoding="utf8"))
    problems = issues(data)
    for e in data["events"]:
        if e["id"] in problems:
            print(f"{e['t']:.3f}초 · {e['id']} · {problems[e['id']]}")
    print(f"재검토 대상 {len(problems)}건")
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with args.out.open("x", encoding="utf8") as out:
            json.dump(
                checked(data, problems), out, ensure_ascii=False, allow_nan=False, separators=(",", ":")
            )


if __name__ == "__main__":
    main()
