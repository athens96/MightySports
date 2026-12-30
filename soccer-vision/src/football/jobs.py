"""A single local inference worker. Input files live only for the lifetime of a job."""

from __future__ import annotations

import json
import secrets
import tempfile
import threading
import time
from collections.abc import Callable
from copy import deepcopy
from pathlib import Path

from .analysis import run, settings
from .live import MAX_SECONDS, ScreenFeed
from .media import ALLOWED, probe, receive
from .net import MODES


def dump_json(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


class Job:
    def __init__(self, key):
        self.key = key
        self.condition = threading.Condition()
        self.phase = "loading"
        self.error = ""
        self.frames = []
        self.snapshot = {}
        self.thread = None
        self.live = None

    @property
    def active(self):
        return self.phase in {"loading", "running", "paused", "stopping"}

    def publish(self, result):
        with self.condition:
            self.frames.extend(result["frames"][len(self.frames) :])
            self.snapshot = deepcopy({k: v for k, v in result.items() if k != "frames"})

    def state(self, after=0):
        with self.condition:
            return {
                "id": self.key,
                "phase": self.phase,
                "error": self.error,
                "total": len(self.frames),
                "after": after,
                "record": {**self.snapshot, "frames": self.frames[after : after + 1000]},
            }

    def signal(self, command, until=None):
        with self.condition:
            if command == "pause" and self.phase == "running":
                phase = "paused"
            elif command == "resume" and self.phase == "paused":
                phase = "running"
            elif command == "stop" and self.active and self.phase != "loading":
                phase = "stopping"
            else:
                raise ValueError("현재 상태에서 사용할 수 없는 조작입니다.")
            if self.live is not None:
                self.live.signal(command, until)
            self.phase = phase
            self.condition.notify_all()

    def proceed(self):
        with self.condition:
            self.condition.wait_for(lambda: self.phase != "paused")
            return self.phase != "stopping"

    def finish(self, phase, error=""):
        with self.condition:
            self.phase, self.error = phase, error
            self.condition.notify_all()


class Store:
    def __init__(self, directory: Path, analyzer: Callable = run, cpu=False):
        self.data = directory
        self.reports = directory / "matches"
        self.reports.mkdir(parents=True, exist_ok=True)
        self.job = None
        self.lock = threading.Lock()
        self.analyze = analyzer
        self.cpu = cpu

    def submit(self, read, size, suffix, options):
        if suffix not in ALLOWED or not 0 < size <= 32 * 1024**3:
            raise ValueError("최대 32GB의 지원 영상만 열 수 있습니다.")
        if not isinstance(options, dict):
            raise TypeError("분석 설정 형식을 확인하세요.")
        with self.lock:
            if self.job and self.job.active:
                raise ValueError("이미 처리 중인 경기가 있습니다.")
            job = Job(secrets.token_hex(10))
            temp = tempfile.TemporaryDirectory(prefix="video-", dir=self.data)
            self.job = job
        try:
            path = Path(temp.name) / ("input" + suffix)
            receive(read, size, path)
            info = probe(path)
            cfg = settings(options, info["duration"])
            info.update(bytes=size)
            job.snapshot = {"info": info, "settings": cfg}
            job.phase = "running"
            job.thread = threading.Thread(target=self._work, args=(job, temp, path, info, cfg), daemon=True)
            job.thread.start()
            return job.key
        except Exception:
            temp.cleanup()
            job.finish("failed", "파일을 열지 못했습니다.")
            raise

    def screen(self, width, height, options):
        if not isinstance(options, dict) or any(options.get(k) for k in ("views", "skip", "start", "end")):
            raise ValueError("화면 공유에는 녹화 구간 설정을 적용할 수 없습니다.")
        cfg = settings(options, MAX_SECONDS)
        feed = ScreenFeed(width, height, MODES[cfg["mode"]][0])
        with self.lock:
            if self.job and self.job.active:
                raise ValueError("이미 처리 중인 경기가 있습니다.")
            job = Job(secrets.token_hex(10))
            self.job = job
            job.live = feed
            job.snapshot = {
                "settings": {**cfg, "end": 0},
                "info": {**feed.info, "duration": 0},
                "stream": feed.stats(),
            }
            job.phase = "running"
            job.thread = threading.Thread(
                target=self._work, args=(job, feed, None, feed.info, cfg), daemon=True
            )
            job.thread.start()
        return job.key, feed.fps

    def _work(self, job, temp, path, info, cfg):
        try:
            with temp:
                source = {"proceed": job.proceed} if job.live is None else {"live": job.live}
                result = self.analyze(path, cfg, info=info, cpu=self.cpu, progress=job.publish, **source)
            if result["frames"]:
                job.publish(result)
                self.save(job.key, result)
            job.finish("done" if result["complete"] else "stopped")
        except Exception as e:  # noqa: BLE001 - a failed worker must always release the slot
            # Keep measurement data available in memory if archiving fails.
            job.finish(
                "failed",
                str(e)[:360]
                if isinstance(e, (RuntimeError, ValueError))
                else "분석을 완료하지 못했습니다. 영상 형식, 디스크 여유와 모델 설치를 확인하세요.",
            )
            print(f"분석 오류 ({type(e).__name__}): {e}", flush=True)

    def save(self, key, result):
        meta = {
            "id": key,
            "created": int(time.time()),
            "home": result["settings"]["home"],
            "away": result["settings"]["away"],
            "duration": result["info"]["duration"],
            "complete": result["complete"],
        }
        full = self.reports / (key + ".json")
        partial = full.with_suffix(".part")
        with partial.open("w", encoding="utf8") as stream:
            stream.write(dump_json({k: v for k, v in result.items() if k != "frames"})[:-1] + ',"frames":[')
            for i, row in enumerate(result["frames"]):
                stream.write(("," if i else "") + dump_json(row))
            stream.write("]}")
        partial.replace(full)
        (self.reports / (key + ".meta")).write_text(dump_json(meta), encoding="utf8")

    def catalog(self):
        data = []
        paths = sorted(self.reports.glob("*.meta"), key=lambda p: p.stat().st_mtime, reverse=True)
        for path in paths[:40]:
            try:
                data.append(json.loads(path.read_text(encoding="utf8")))
            except (ValueError, OSError):
                continue
        live = self.job
        return {"matches": data, "active": live.key if live and live.active else None}
