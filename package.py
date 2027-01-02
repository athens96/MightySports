"""Create a source bundle with four sports, their analysis tools and examples.

Installation still needs the pinned dependencies and model weights. Do not sweep
entire workspaces, previously processed videos, caches or saved game histories.
"""

import argparse
import hashlib
import json
import os
import tempfile
import zipfile
from pathlib import Path

from paths import BASEBALL, HERE, SOCCER

TOP = "MightySports"
SOURCES = [
    (HERE, "", ("tests", "tools", "web", "courts")),
    (SOCCER, "soccer-vision", ("examples", "web", "tests", "src", "tools")),
    (BASEBALL, "baseball-vision/broadcast", ("public", "engine", "licenses", "tests")),
]
EXTRA = (
    "scripts/kbo_convert.py",
    "scripts/kbo_games.py",
    "scripts/serve_broadcast.py",
    "scripts/ball",
    "scripts/roles",
    "docs/broadcast",
)
SUFFIXES = {
    ".mjs",
    ".py",
    ".html",
    ".css",
    ".svg",
    ".txt",
    ".csv",
    ".json",
    ".md",
    ".toml",
}
ROOT_FILES = {
    "LICENSE",
    ".gitignore",
    ".python-version",
    "package-lock.json",
    "package.json",
    "pyproject.toml",
    "uv.lock",
    "start.py",
    "games.py",
    "analyze.py",
    "paths.py",
    "studio.py",
    "speech_assets.py",
    "example_media.py",
    "package.py",
    "app.py",
    "README.md",
    "GUIDE.md",
    "VALIDATION.md",
    "COURTS.md",
    "WATCH.md",
    "watch-fixtures.mjs",
    "PROGRESSION.md",
    "TACTICS.md",
    "analyze-game.mjs",
    "bundle.mjs",
    "export-report.mjs",
    "prepare-vision.mjs",
    "resume.mjs",
    "verify.mjs",
}
MEDIA = {
    "courts/action-basketball-v1.onnx",
    "courts/action-tennis-v1.onnx",
    "courts/hoop-v1.onnx",
    "courts/overhead-v1.onnx",
    "courts/racket-v1.onnx",
    "web/court-overview.json",
    "web/court-davis.json",
    "web/court-teamtrack.json",
    "baseball-vision/broadcast/engine/roles.bin",
    "baseball-vision/broadcast/engine/ball.onnx",
    "baseball-vision/broadcast/engine/jersey.onnx",
}
# The two desks are siblings in development and children in the portable
# folder. Only their relative file references change. The HTTP routes do not.
WATCH_CLIENTS = {
    "soccer-vision/web/app.mjs",
    "soccer-vision/web/pitch.mjs",
    "soccer-vision/tools/bundle.mjs",
    "baseball-vision/broadcast/public/app.mjs",
    "baseball-vision/broadcast/bundle.mjs",
}
# Local replay checks imported by the basketball and tennis suites.
# Include just these helpers, never the evaluation data or cached clips.
WATCH_CHECKS = {
    "validation/watch_hoops.mjs",
    "validation/watch_tennis.mjs",
    "validation/watch_choices.mjs",
}
REQUIRED = MEDIA | WATCH_CLIENTS | WATCH_CHECKS | {
    "LICENSE",
    "README.md",
    "GUIDE.md",
    "baseball-vision/broadcast/README.md",
    "soccer-vision/README.md",
    "tools/watch-book.mjs",
    "tools/watch-book-ui.mjs",
    "tools/watch-book.css",
    "tools/watch-book.html",
    "tools/watch-audit.mjs",
    "tools/voice_example.py",
    "WATCH.md",
    "tools/convert_sport_motion.py",
    "web/sport-motion.mjs",
    "web/sport-credits.mjs",
    "web/sport-soccer.mjs",
    "web/sport-baseball.mjs",
    "web/sport-basketball.mjs",
    "web/sport-tennis.mjs",
    "web/watch.mjs",
    "web/watch-map.mjs",
    "web/watch-mini.mjs",
    "web/watch-lines.mjs",
    "web/watch-plays.mjs",
    "web/watch-layout.mjs",
    "web/watch-motion.mjs",
    "web/watch-choice.mjs",
    "web/watch-repeat.mjs",
    "web/watch-notes.mjs",
    "web/watch-response.mjs",
    "web/watch-capture.mjs",
    "web/watch-voice.mjs",
    "web/voice-track.mjs",
    "web/voice-input.mjs",
    "web/voice-engine.mjs",
    "web/voice-worker.mjs",
    "web/voice-tap.mjs",
    "web/voice-pcm.mjs",
    "speech_assets.py",
    "example_media.py",
    "web/watch.css",
    "web/court-watch.mjs",
    "baseball-vision/broadcast/watch-fixtures.mjs",
    "baseball-vision/broadcast/public/diamond-watch.mjs",
    "baseball-vision/broadcast/public/defense-map.mjs",
    "baseball-vision/broadcast/public/defense-editor.mjs",
    "baseball-vision/broadcast/public/dugout.mjs",
    "baseball-vision/broadcast/public/dugout-ui.mjs",
    "baseball-vision/broadcast/public/dugout-sheet.mjs",
    "baseball-vision/broadcast/public/dugout-report.mjs",
    "baseball-vision/broadcast/public/mound-motion.mjs",
    "baseball-vision/broadcast/public/park-motion.mjs",
    "baseball-vision/broadcast/public/park-pose.mjs",
    "baseball-vision/broadcast/public/park-uniform.mjs",
    "baseball-vision/broadcast/public/watch-pitches.mjs",
    "baseball-vision/broadcast/public/watch-examples.mjs",
    "soccer-vision/web/commentary.mjs",
    "soccer-vision/web/nearby.mjs",
    "soccer-vision/web/ball-route.mjs",
    "soccer-vision/web/set-piece.mjs",
    "soccer-vision/web/spacing.mjs",
    "soccer-vision/web/screen-play.mjs",
    "soccer-vision/web/goal-replay.mjs",
    "soccer-vision/web/finish.mjs",
    "soccer-vision/web/channel-run.mjs",
    "COURTS.md",
    "VALIDATION.md",
    "soccer-vision/TACTICS.md",
    "soccer-vision/PROGRESSION.md",
    "soccer-vision/src/football/possession.py",
    "soccer-vision/src/football/broadcast_wipe.py",
    "soccer-vision/src/football/highview.py",
    "soccer-vision/src/football/endview.py",
    "soccer-vision/src/football/fieldlines.py",
    "soccer-vision/src/football/projection.py",
    "soccer-vision/src/football/air.py",
    "soccer-vision/tools/coordinate_match.py",
    "soccer-vision/tools/report.mjs",
    *(
        f"soccer-vision/web/{module}.mjs"
        for module in (
            "control-review",
            "orientation",
            "runs",
            "runs-view",
            "transitions",
            "transition-view",
            "transition-demo",
            "strategy-report",
        )
    ),
    "courts/__init__.py",
    "courts/action.py",
    "courts/action-choice.json",
    "courts/choice.py",
    "courts/geometry.py",
    "courts/autocourt.py",
    "courts/pan.py",
    "courts/flight.py",
    "courts/hoop.py",
    "courts/overhead.py",
    "courts/racket.py",
    "courts/session.py",
    "courts/features.py",
    "courts/tracking.py",
    "courts/small_ball.py",
    "courts/small-ball-v1.json",
    "web/court.css",
    "web/court.html",
    "web/court-geometry.json",
    "web/court-traces.json",
    "web/court-scenes.mjs",
    "web/hoops.svg",
    "web/racket.svg",
    *(
        f"web/court-{module}.mjs"
        for module in (
            "analysis",
            "app",
            "arena",
            "camera",
            "capture",
            "demos",
            "design",
            "desk",
            "basket-flight",
            "flight",
            "hoops",
            "input",
            "live-ball",
            "math",
            "panel",
            "plan",
            "poses",
            "region",
            "render",
            "report",
            "result",
            "schema",
            "summary",
            "stabilize",
            "tennis",
            "tennis-display",
        )
    ),
    "tools/court-report.mjs",
    "tools/check-motion.mjs",
    "tools/court_training/README.md",
    *(
        f"tools/court_training/{module}.py"
        for module in (
            "action_data",
            "action_train",
            "action_check",
            "racket_data",
            "racket_train",
            "racket_mine",
            "racket_check",
            "basket_data",
            "basket_train",
            "basket_mine",
        )
    ),
    "tools/court_audit.py",
    "tools/racket_audit.py",
    "tools/train_small_ball.py",
    "start.py",
    "analyze.py",
    "web/index.html",
    "courts/weights.py",
    "courts/detector.py",
    "soccer-vision/web/progression.mjs",
    "soccer-vision/web/progression-view.mjs",
    "web/app.mjs",
    "web/stage.mjs",
    "web/session.mjs",
    "web/moments.mjs",
    "web/ready.mjs",
    "tools/timeline.mjs",
    "tools/review.mjs",
    "tools/preview-tactics.mjs",
    "tools/compare-motion.mjs",
    "tools/offline-ui.mjs",
    "tools/sources.mjs",
    "package.py",
    "baseball-vision/broadcast/engine/role-net.mjs",
    "baseball-vision/broadcast/engine/wide-mound.mjs",
    "baseball-vision/broadcast/public/app.mjs",
    "baseball-vision/broadcast/public/tactics.mjs",
    "soccer-vision/app.py",
    "soccer-vision/web/app.mjs",
    "soccer-vision/web/stadium.mjs",
    "soccer-vision/web/real.mjs",
    "soccer-vision/web/motion.mjs",
    "soccer-vision/web/tactics.mjs",
    "soccer-vision/web/tactics-board.mjs",
    "soccer-vision/uv.lock",
    "soccer-vision/src/football/foot-contact-v1.json",
    "soccer-vision/src/football/pose.py",
}


def members():
    def add_folder(root, entry, prefix):
        if (
            entry.is_symlink()
            or entry.name.startswith(".")
            or entry.name
            in {"__pycache__", "node_modules", "out", "data", "reports", "models"}
        ):
            return
        if entry.is_dir():
            for path in entry.iterdir():
                yield from add_folder(root, path, prefix)
        elif entry.is_file():
            name = (Path(prefix) / entry.relative_to(root)).as_posix()
            if name in MEDIA or entry.suffix in SUFFIXES:
                yield name, entry

    for root, prefix, dirs in SOURCES:
        for name in ROOT_FILES:
            path = root / name
            if not path.is_symlink() and path.is_file():
                yield (Path(prefix) / name).as_posix(), path
        for name in dirs:
            yield from add_folder(root, root / name, prefix)
    for name in WATCH_CHECKS:
        yield from add_folder(HERE, HERE / name, "")
    for name in EXTRA:
        yield from add_folder(
            BASEBALL.parent, BASEBALL.parent / name, "baseball-vision"
        )


# The optional spectator release adds only the public example and
# aggregate results and cited methods. Never enumerate a user's reports or archive directory.
WATCH_EXTRAS = (
    "validation/README.md",
    "validation/PLAYBACK_STATE.md",
    "validation/PHASES.md",
    "validation/GAMESTATE.md",
    "validation/ACB.md",
    "validation/TRACKNET_INPUT.md",
    "validation/RACKET_REVIEW.md",
    "validation/DIAMOND_MOTION.md",
    "validation/TACDEC.md",
    "WATCH_RESULTS.md",
    "validation/WATCH_METHOD.md",
    "validation/WATCH_REPLAY.md",
    "reports/Watch-Validation.json",
    "reports/Watch-Replay.html",
    "reports/MightySports-Watch.html",
)


def watch_extras(root):
    base = root.resolve()
    extras = {}
    for name in WATCH_EXTRAS:
        path = base / name
        if path.resolve() != path or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"관전 예시 파일을 확인하세요 · {name}")
        extras[name] = path
    return extras


def build(out, *, with_watch=False):
    entries = dict(members())
    if with_watch:
        entries.update(watch_extras(HERE))
    missing = REQUIRED - entries.keys()
    if missing:
        raise SystemExit("필요한 파일이 없습니다. " + ", ".join(sorted(missing)))
    if out.suffix.lower() != ".zip":
        raise SystemExit("출력 파일은 .zip으로 지정하세요.")
    out.parent.mkdir(parents=True, exist_ok=True)
    hashes = {}
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        target = Path(tmp) / "bundle.zip"
        with zipfile.ZipFile(target, "w") as z:

            def write(name, data):
                item = zipfile.ZipInfo(TOP + "/" + name)
                item.external_attr = 0o100644 << 16
                z.writestr(
                    item,
                    data,
                    compress_type=zipfile.ZIP_STORED
                    if name.endswith(".mp4")
                    else zipfile.ZIP_DEFLATED,
                    compresslevel=6,
                )

            for name, src in sorted(entries.items()):
                data = src.read_bytes()
                if name == "README.md":
                    for sibling in (b"soccer-vision/", b"baseball-vision/"):
                        data = data.replace(b"](../" + sibling, b"](" + sibling)
                if name in WATCH_CLIENTS or (
                    name.startswith(("soccer-vision/tests/", "baseball-vision/broadcast/tests/"))
                    and name.endswith(".mjs")
                ):
                    data = data.replace(b"../sports-vision/web/watch", b"../web/watch")
                hashes[name] = hashlib.sha256(data).hexdigest()
                write(name, data)
            write("SHA256.json", json.dumps(hashes, indent=2).encode())
        with zipfile.ZipFile(target) as z:
            if z.testzip():
                raise RuntimeError("압축 검증에 실패했습니다.")
        os.replace(target, out)
    print(f"{len(entries)}개 파일 · {out.stat().st_size / 1e6:.1f} MB · {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="축구·야구·농구·테니스 분석기와 예시를 한 폴더로 묶습니다."
    )
    parser.add_argument(
        "-o", "--output", default=HERE / "reports" / "MightySports.zip", type=Path
    )
    parser.add_argument(
        "--with-watch", action="store_true", help="무음 관전 예시와 검증 요약 포함"
    )
    args = parser.parse_args()
    build(args.output, with_watch=args.with_watch)
