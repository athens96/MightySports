"""Render short silent review clips using the same local renderer as the CLI."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from .media import ALLOWED, receive

ROOT = Path(__file__).resolve().parents[2]
_worker = threading.Lock()


def selections(text):
    ranges = json.loads(text)
    if not isinstance(ranges, list) or not 1 <= len(ranges) <= 120:
        raise ValueError("한 번에 1~120개 구간을 고르세요.")
    length = 0.0
    parts = []
    for item in ranges:
        if (
            not isinstance(item, list)
            or len(item) != 2
            or any(type(x) not in (int, float) for x in item)
            or not 0 <= item[0] < item[1] <= 28800
        ):
            raise ValueError("저장할 영상 구간의 시각을 확인하세요.")
        a, b = item
        length += b - a
        parts += ["--clip", f"{a:.8f}-{b:.8f}"]
    if length > 300.000001:
        raise ValueError("브라우저에서는 합계 5분 이내로 고르세요. 더 긴 영상은 일괄 내보내기를 이용하세요.")
    return parts


def render(args, disconnected):
    with subprocess.Popen(
        args,
        cwd=ROOT,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as task:
        try:
            end = time.monotonic() + 900
            while True:
                try:
                    code = task.wait(timeout=0.45)
                    break
                except subprocess.TimeoutExpired:
                    if disconnected():
                        raise ConnectionError("다운로드를 취소했습니다.")
                    if time.monotonic() >= end:
                        raise RuntimeError("MP4 준비가 오래 걸립니다. 구간을 줄여서 다시 시도하세요.")
            if code:
                raise ValueError("MP4를 만들 수 없습니다. 선택 구간과 연결된 원본을 확인하세요.")
        finally:
            if task.poll() is None:
                task.kill()


@contextmanager
def reel(headers, read, directory, review, disconnected):
    # The request is a UTF-8 record followed by optional local video bytes.
    # Neither input nor output paths are taken from JSON or request headers.
    size = int(headers.get("Content-Length", "0"))
    record_size = int(headers.get("X-Record-Bytes", "0"))
    source = headers.get("X-Source", "")
    if not 0 < record_size <= min(size, 650 * 1024**2):
        raise ValueError("경기 기록 용량을 확인하세요.")
    movie_size = size - record_size
    if (source in ALLOWED and not 0 < movie_size <= 32 * 1024**3) or (
        source not in ALLOWED and (movie_size or source not in {"demo", "kick", "review", "none"})
    ):
        raise ValueError("영상을 다시 연결해 주세요.")
    clips = selections(headers.get("X-Intervals", "[]"))
    movie = None
    if source in ("demo", "kick"):
        movie = ROOT / "web" / (source + ".mp4")
    if source == "review":
        if not review or not review.movie:
            raise ValueError("검토용 원본 영상을 연결하세요.")
        movie = review.movie
    node = shutil.which("node")
    if not node or not (ROOT / "node_modules/@napi-rs/canvas/package.json").is_file():
        raise RuntimeError("MP4를 저장하려면 Node.js 22 이상을 준비하고 프로젝트에서 npm ci를 실행하세요.")
    if not _worker.acquire(blocking=False):
        raise RuntimeError("다른 MP4가 만들어지고 있습니다. 잠시 뒤 다시 시도하세요.")
    try:
        with tempfile.TemporaryDirectory(prefix="reel-", dir=directory) as tmp:
            path = Path(tmp)
            record = path / "record.json"
            output = path / "clip.mp4"
            receive(read, record_size, record)
            if movie_size:
                movie = path / ("input" + source)
                receive(read, movie_size, movie)
            args = [node, str(ROOT / "tools/reel.mjs"), str(record), "-o", str(output), *clips]
            if movie:
                args += ["--video", str(movie)]
            if headers.get("X-Flat") == "1":
                args += ["--flat"]
            elif headers.get("X-Follow") == "1":
                args += ["--follow"]
            render(args, disconnected)
            yield output
    finally:
        _worker.release()
