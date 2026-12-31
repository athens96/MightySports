"""Run the Node suites, isolating any generated test patterns from the app."""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import package
from example_media import CLIPS

BASEBALL = Path("baseball-vision/broadcast")
SOCCER = Path("soccer-vision")
SUITES = {"studio": Path("."), "soccer": SOCCER, "baseball": BASEBALL}
INPUTS = {
    "studio": ("practice", "kick", "demo", "teamtrack", "overview", "davis"),
    "soccer": ("kick",),
    "baseball": ("example", "batting", "pitching", "practice"),
}


def pattern(path, size, fps, duration):
    # Vary the brightness so play/pause, seeking and crop tests see motion.
    source = (
        f"color=c=0x56854a:s={size}:r={fps}:d={duration},"
        "noise=alls=48:all_seed=78:allf=u,drawgrid=w=80:h=60:t=2:c=white@0.8,"
        "drawbox=x=30:y=ih/2:w=iw-60:h=80:color=tan@0.8:t=fill,"
        "eq=brightness=0.07*sin(6*t):eval=frame"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            source,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-preset",
            "ultrafast",
            "-crf",
            "22",
            "-threads",
            "2",
            str(path),
        ],
        check=True,
    )


def practice_fixture(dest):
    # Only the disposable studio tree gets a matching example and test builder.
    # Keep watch-tour.mjs intact so we can also test its production pin.
    clip = dest / BASEBALL / "public/practice.mp4"
    digest = hashlib.sha256(clip.read_bytes()).hexdigest()
    original = "e98071359ecc05a22819cf0b1bd3e3630392bdaf87fa693ea625f499b2fd2edd"
    example = clip.with_name("watch-examples.mjs")
    builder = dest / "tools/watch-tour.mjs"
    for source, target in (
        (example, example),
        (builder, builder.with_name("watch-tour-fixture.mjs")),
    ):
        content = source.read_text(encoding="utf-8")
        if content.count(original) != 1:
            raise ValueError(f"타석 실습 원본 검증값을 확인하세요: {source}")
        target.write_text(content.replace(original, digest), encoding="utf-8")


def fixture_tree(dest, suite):
    # Copy only distributable files. Never read a recording or generate mock
    # footage in a user's public directory. Each test process has a private tree.
    for name, src in package.members():
        path = dest / name
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, path)
    for path in [
        *(root / "node_modules" for root in SUITES.values()),
        Path("models/tinyasr"),
    ]:
        if (ROOT / path).is_dir():
            (dest / path).parent.mkdir(parents=True, exist_ok=True)
            (dest / path).symlink_to((ROOT / path).resolve(), target_is_directory=True)

    def video(key, *args):
        pattern(dest / CLIPS[key].relative_to(ROOT), *args)

    if suite in ("baseball", "studio"):
        video("batting", "960x540", 30, 15.967)
        subprocess.run(
            ["node", "tests/make-practice.mjs"], cwd=dest / BASEBALL, check=True
        )
    if suite == "baseball":
        video("pitching", "960x540", 30, 14.6)
        subprocess.run(
            ["node", "tests/make-fixture.mjs"], cwd=dest / BASEBALL, check=True
        )
    if suite in ("soccer", "studio"):
        video("kick", "1280x720", 25, 7.2)
        # Test the media-size check against the generated file in this tree.
        path = dest / SOCCER / "web/kick.json"
        record = json.loads(path.read_text(encoding="utf-8"))
        record["info"]["bytes"] = path.with_suffix(".mp4").stat().st_size
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
    if suite == "studio":
        practice_fixture(dest)
        video("demo", "960x540", 4, 70.3)
        video("teamtrack", "1920x1080", 3, 30)
        video("overview", "1920x1080", 3, 29.93)
        video("davis", "1280x720", 3, 17)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=SUITES)
    args, options = parser.parse_known_args()
    suite = args.suite
    with TemporaryDirectory(prefix="mighty-tests-") as folder:
        root = ROOT
        if not all(CLIPS[key].is_file() for key in INPUTS[suite]):
            print(
                "원본 영상 없이 임시 시험 패턴으로 화면과 파일 처리를 검사합니다.",
                flush=True,
            )
            root = Path(folder)
            fixture_tree(root, suite)
        cwd = root / SUITES[suite]
        tests = sorted(
            str(p.relative_to(cwd)) for p in (cwd / "tests").glob("*.test.mjs")
        )
        if not tests:
            raise SystemExit("테스트 파일을 확인하세요.")
        return subprocess.call(
            ["node", "--test", "--test-concurrency=3", *options, *tests], cwd=cwd
        )


if __name__ == "__main__":
    sys.exit(main())
