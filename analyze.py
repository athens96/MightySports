"""Run the selected local recorder and preserve the native interchange format."""

import argparse
import json
import secrets
import shutil
import subprocess
import sys
import time
from pathlib import Path

from games import FOLDER
from paths import BASEBALL, HERE, SOCCER
from start import PYTHON

COURTS = ("basketball", "tennis")


def command(arguments):
    subprocess.run([str(arg) for arg in arguments], check=True)


def recorded_example(sport, dest):
    """Render the saved example directly when optional footage is absent."""
    print("원본 영상 없이 저장된 예시 기록에서 리포트를 만듭니다.", flush=True)
    game = dest / "game.json"
    if sport == "baseball":
        shutil.copyfile(BASEBALL.parent / "docs/broadcast/practice.json", game)
        with (dest / "report.html").open("wb") as target:
            subprocess.run(
                ["node", BASEBALL / "export-report.mjs", game],
                check=True,
                stdout=target,
            )
        data = json.loads(game.read_text(encoding="utf-8"))
        return {
            "title": data["teams"]["away"] + " vs " + data["teams"]["home"],
            "subtitle": "타석 실습 · 가상 자막 · 저장된 기록",
            "duration": data["sourceMs"] / 1000,
        }

    shutil.copyfile(SOCCER / "web/kick.json", game)
    data = json.loads(game.read_text(encoding="utf-8"))
    soccer_report(game, dest)
    return {
        "title": data["settings"]["home"] + " vs " + data["settings"]["away"],
        "subtitle": "프리킥 · 저장된 기록",
        "duration": data["info"]["duration"],
    }


def baseball(opts, dest):
    args = ["node", BASEBALL / "analyze-game.mjs"]
    if opts.example:
        args += ["--practice", dest]
    else:
        args += [
            opts.video.resolve(),
            opts.profile.resolve() if opts.profile else "--auto",
            dest,
        ]
    if opts.resume:
        args += ["--resume", opts.resume.resolve()]
    command(args)
    # The native CLI creates a new subdirectory for every run.
    nested = next(dest.glob("*/game.json")).parent
    for name in ("game.json", "report.html", "resume.json.gz"):
        result = nested / name
        if result.is_file():
            result.rename(dest / name)
    if not any(nested.iterdir()):
        nested.rmdir()
    data = json.loads((dest / "game.json").read_text(encoding="utf-8"))
    names = data.get("teams") or {"away": "원정", "home": "홈"}
    final = data["scorecard"]["final"]
    result = final.get("score")
    description = {
        "confirmed": "검토한 종료 점수",
        "caption": "종료 자막 추정",
        "open": "마지막 관측",
    }.get(final.get("status"), "관측")
    line = description + " " + " – ".join(map(str, result)) if result else "점수 미확인"
    if opts.example:
        line = "타석 실습 · 가상 자막"
    return {
        "title": names["away"] + " vs " + names["home"],
        "subtitle": line,
        "duration": (data.get("recording", {}).get("durationMs") or data["sourceMs"])
        / 1000,
    }


def soccer(opts, dest):
    mode = opts.mode or ("detail" if opts.example else "standard")
    path = SOCCER / "web" / "kick.mp4" if opts.example else opts.video.resolve()
    result = dest / "game.json"
    feed = dest / "events.jsonl"
    args = [
        PYTHON,
        SOCCER / "tools" / "analyze.py",
        path,
        "--mode",
        mode,
        "--pose",
        opts.pose or "auto",
        "--events",
        feed,
        "-o",
        result,
    ]
    if opts.example:
        args += [
            "--home",
            "갈라타사라이",
            "--away",
            "아다나 데미르스포르",
            "--landmarks",
            SOCCER / "examples/kick-landmarks.json",
        ]
    else:
        if opts.home:
            args += ["--home", opts.home]
        if opts.away:
            args += ["--away", opts.away]
        for name in ("camera", "landmarks", "start", "end"):
            value = getattr(opts, name)
            if value is not None:
                args += ["--" + name, value]
    if opts.example or opts.shirts:
        args += ["--shirts"]
    if opts.cpu:
        args += ["--cpu"]
    command(args)
    data = json.loads(result.read_text(encoding="utf8"))
    if opts.example:
        data["credit"] = json.loads(
            (SOCCER / "web/kick.json").read_text(encoding="utf8")
        )["credit"]
        result.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
        )
    meta = {
        "title": data["settings"]["home"] + " vs " + data["settings"]["away"],
        "subtitle": ("프리킥 · 기준점 보정" if opts.example else "영상 분석")
        + " · 기록 "
        + str(len(data["events"]))
        + "건",
        "duration": data["info"]["duration"],
    }
    del data
    with (dest / "audit.json").open("w", encoding="utf-8") as target:
        subprocess.run(
            [
                "node",
                str(SOCCER / "tools/audit.mjs"),
                str(result),
                "--events",
                str(feed),
            ],
            check=True,
            stdout=target,
        )
    soccer_report(result, dest)
    return meta


def soccer_report(result, dest):
    command(
        [
            "node",
            SOCCER / "tools/report.mjs",
            result,
            "-o",
            dest / "report",
            "--contacts",
            "--strategy",
        ]
    )


def court(opts, dest):
    reporter = HERE / "tools" / "court-report.mjs"
    game = dest / "game.json"
    if opts.example:
        command(
            [
                "node",
                reporter,
                "--demo",
                opts.sport,
                *(["--doubles"] if opts.doubles else []),
                "-o",
                dest,
            ]
        )
        (dest / "record.json").replace(game)
    else:
        from courts.geometry import Settings
        from courts.session import analyse_clip
        from courts.weights import installed

        if not installed(opts.sport):
            raise SystemExit(
                "먼저 python3 start.py --setup 으로 코트 분석 모델을 준비하세요."
            )
        if opts.court and opts.court.stat().st_size > 8192:
            raise ValueError("코트 설정 파일 크기를 확인하세요.")
        config = (
            json.loads(opts.court.read_text(encoding="utf-8"))
            if opts.court
            else {"autoCourt": True}
        )
        if (
            not isinstance(config, dict)
            or config.get("sport", opts.sport) != opts.sport
        ):
            raise ValueError("종목에 맞는 코트 설정을 선택하세요.")
        config["sport"] = opts.sport
        if opts.mode:
            config["mode"] = "auto" if opts.mode == "standard" else opts.mode
        if opts.fps is not None:
            config["fps"] = opts.fps
        if opts.doubles:
            config["match"] = "doubles"
        if opts.attack is not None:
            config["attack"] = opts.attack
        cfg = Settings.from_dict(config)
        if cfg.autoCourt:
            print(
                "코트 자동 탐색 · 선이 보이지 않는 구간은 화면 위치로 기록합니다.",
                flush=True,
            )
        elif not cfg.anchors:
            print("저장된 설정에 따라 화면 위치로 기록합니다.", flush=True)
        names = [
            (v or fallback).strip()
            for v, fallback in [(opts.home, "A"), (opts.away, "B")]
        ]
        if not all(1 <= len(s) <= 80 for s in names):
            raise ValueError("팀명은 1~80글자입니다.")
        last = -1

        def progress(frame, until):
            nonlocal last
            if int(frame["t"]) != last:
                last = int(frame["t"])
                print(
                    f"\r  {frame['t']:.1f}초 / {until:.1f}초 · 선수 {len(frame['players'])}명",
                    end="",
                    flush=True,
                )

        data = analyse_clip(
            opts.video, cfg, opts.start or 0.0, opts.end, teams=names, progress=progress
        )
        print()
        if cfg.autoCourt and not any(f["status"] == "play" for f in data["frames"]):
            print(
                "코트를 찾지 못했습니다. 영상 설정에서 기준점 네 곳을 찍고 설정을 저장한 뒤 "
                "--court config.json 옵션으로 다시 분석할 수 있습니다."
            )
        with game.open("w", encoding="utf-8") as out:
            json.dump(
                data, out, ensure_ascii=False, separators=(",", ":"), allow_nan=False
            )
        del data
        command(["node", reporter, game, "-o", dest])
    (dest / "review.html").replace(dest / "report.html")
    summary = json.loads((dest / "summary.json").read_text(encoding="utf-8"))
    if opts.portable:
        shutil.copyfile(dest / "report.html", dest / "timeline.html")
    note = (
        "가상 훈련"
        if opts.example
        else "코트 분석"
        if summary["coverage"]["mapped"]
        else "화면 관측"
    )
    if opts.sport == "tennis":
        note += " · " + ("복식" if summary["match"] == "doubles" else "단식")
    return {
        "title": " vs ".join(a["name"] for a in summary["teams"]),
        "subtitle": f"{note} · 표본 {summary['samples']}개 · 후보 {summary['pending']}건",
        "duration": round(summary["until"] - summary["from"], 4),
    }


def parse(argv):
    p = argparse.ArgumentParser(
        description="야구·축구·농구·테니스 녹화 파일 분석과 리포트 생성"
    )
    p.add_argument("sport", choices=["baseball", "soccer", *COURTS])
    p.add_argument("video", type=Path, nargs="?")
    p.add_argument(
        "--example",
        action="store_true",
        help="축구·야구는 영상이 없으면 저장된 예시 기록을 복기합니다. 농구·테니스는 가상 좌표 훈련입니다.",
    )
    p.add_argument(
        "--portable",
        action="store_true",
        help="영상 없이 경기장과 수집 시계를 재생할 HTML도 만들기",
    )
    p.add_argument(
        "-o",
        "--output",
        type=Path,
        default=FOLDER,
        help="결과 상위 폴더. 기본 폴더에 저장하면 통합 보관함에 표시됩니다.",
    )
    b = p.add_argument_group("야구")
    b.add_argument(
        "--profile", type=Path, help="야구 설정 JSON. 생략하면 자막 자동 탐색"
    )
    b.add_argument("--resume", type=Path, help="중단된 야구 분석의 저장 지점")
    s = p.add_argument_group("축구·농구·테니스")
    s.add_argument("--home")
    s.add_argument("--away")
    s.add_argument("--start", type=float, help="시작 시각(초)")
    s.add_argument("--end", type=float, help="종료 시각(초)")
    s.add_argument("--mode", choices=("fast", "standard", "detail"))
    s = p.add_argument_group("축구")
    s.add_argument("--pose", choices=("auto", "off", "rtmo", "movenet"))
    s.add_argument("--shirts", action="store_true")
    s.add_argument("--cpu", action="store_true")
    cal = s.add_mutually_exclusive_group()
    cal.add_argument("--camera", type=Path)
    cal.add_argument("--landmarks", type=Path)
    c = p.add_argument_group("농구·테니스")
    c.add_argument(
        "--court", type=Path, help="저장한 코트 설정 JSON. 생략하면 자동 탐색"
    )
    c.add_argument("--fps", type=float, help="초당 표본 수 2~60")
    c.add_argument("--doubles", action="store_true", help="테니스 복식")
    c.add_argument(
        "--attack",
        type=int,
        choices=(-1, 0, 1),
        help="농구 A팀 공격 방향 (왼쪽 -1, 미정 0, 오른쪽 1)",
    )
    opts = p.parse_args(argv)
    if bool(opts.video) == opts.example:
        p.error("동영상 파일 또는 --example 중 하나를 선택하세요.")
    if opts.sport != "baseball" and (opts.profile or opts.resume):
        p.error("야구에서만 사용하는 설정을 확인하세요.")
    if (opts.sport not in COURTS or opts.example) and (
        opts.court or opts.fps is not None or opts.attack is not None
    ):
        p.error("농구·테니스 녹화 파일에 적용할 설정을 확인하세요.")
    if opts.doubles and opts.sport != "tennis":
        p.error("복식은 테니스에서만 선택할 수 있습니다.")
    if opts.attack is not None and opts.sport != "basketball":
        p.error("공격 방향은 농구 설정입니다.")
    if opts.sport in COURTS and (
        opts.camera
        or opts.landmarks
        or opts.pose
        or opts.cpu
        or opts.shirts
        or (opts.mode and opts.example)
    ):
        p.error("해당 종목의 분석 옵션을 확인하세요.")
    fields = ("camera", "landmarks", "home", "away", "start", "end")
    if (opts.sport == "baseball" or opts.example) and any(
        getattr(opts, k) is not None for k in fields
    ):
        p.error("녹화 파일에 적용할 설정을 확인하세요.")
    if opts.sport == "baseball" and (opts.mode or opts.pose or opts.cpu or opts.shirts):
        p.error("축구 전용 설정은 야구에 적용할 수 없습니다.")
    if opts.example and opts.profile:
        p.error("야구 실습에는 내장한 설정이 사용됩니다.")
    for value in (
        opts.video,
        opts.profile,
        opts.resume,
        opts.camera,
        opts.landmarks,
        opts.court,
    ):
        if value and not value.is_file():
            p.error(f"파일을 찾을 수 없습니다. {value}")
    return opts


def main(argv):
    opts = parse(argv)
    is_court = opts.sport in COURTS
    if (
        not shutil.which("node")
        or not is_court
        and (not shutil.which("ffmpeg") or not shutil.which("ffprobe"))
    ):
        raise SystemExit(
            "Node.js와 FFmpeg가 필요합니다. README의 설치 항목을 확인하세요."
        )
    if (
        opts.sport == "soccer" or is_court and not opts.example
    ) and not PYTHON.is_file():
        raise SystemExit("먼저 python3 start.py --setup 으로 분석 환경을 준비하세요.")
    if (
        is_court
        and not opts.example
        and Path(sys.prefix).resolve() != PYTHON.parent.parent.resolve()
    ):
        return command([PYTHON, HERE / "analyze.py", *argv])
    dest = opts.output.resolve() / secrets.token_hex(10)
    dest.mkdir(parents=True)
    print("경기 폴더 ·", dest, flush=True)
    if opts.example and not is_court:
        sample = (
            SOCCER / "web/kick.mp4"
            if opts.sport == "soccer"
            else BASEBALL / "public/practice.mp4"
        )
    else:
        sample = None
    if sample is not None and not sample.is_file():
        meta = recorded_example(opts.sport, dest)
    else:
        analyze = (
            court if is_court else baseball if opts.sport == "baseball" else soccer
        )
        meta = analyze(opts, dest)
    if not is_court:
        command(
            [
                "node",
                HERE / "tools" / "timeline.mjs",
                opts.sport,
                dest / "game.json",
                dest / "timeline.csv",
            ]
        )
    if opts.portable and not is_court:
        command(
            [
                "node",
                HERE / "tools" / "review.mjs",
                dest / "game.json",
                "-o",
                dest / "timeline.html",
            ]
        )
    meta.update(created=int(time.time()), sport=opts.sport)
    if opts.example and not is_court:
        meta["sample"] = "kick" if opts.sport == "soccer" else "practice"
    index = dest / "index.part"
    index.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf8")
    index.replace(dest / "index.json")
    print("경기 기록 ·", dest / "game.json")
    print("경기 리포트 ·", dest / "report.html")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    except subprocess.CalledProcessError as exc:
        raise SystemExit(
            f"분석 명령을 완료할 수 없습니다. 종료 코드 {exc.returncode}"
        ) from exc
