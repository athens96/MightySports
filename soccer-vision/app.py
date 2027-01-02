"""Run with uv run app.py. No outside web server or database is required."""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import re
import select
import socket
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))
from football.clips import reel
from football.jobs import Store, dump_json
from football.live import MAX_BYTES
from football.media import probe
from football.net import MODELS
from football.pose import available as pose_models

WEB = ROOT / "web"
DATA = ROOT / "data"
WATCH = ROOT.parent / "sports-vision" / "web"
if not (WATCH / "watch.mjs").is_file():
    WATCH = ROOT.parent / "web"
sys.path.insert(0, str(WATCH.parent))
import example_media
import speech_assets

ASSETS = {
    **{
        prefix + name: (WATCH / name, "text/css; charset=utf-8" if name.endswith(".css") else "text/javascript; charset=utf-8")
        for prefix in ("/sports-vision/web/", "/web/")
        for name in (
            "sport-motion.mjs", "sport-credits.mjs", "sport-soccer.mjs", "sport-baseball.mjs", "sport-basketball.mjs", "sport-tennis.mjs",
            "watch.mjs", "watch-choice.mjs", "watch-repeat.mjs", "watch-map.mjs", "watch-mini.mjs", "watch-lines.mjs", "watch-plays.mjs", "watch-layout.mjs", "watch-motion.mjs", "watch-notes.mjs",
            "watch-response.mjs", "watch-capture.mjs", "watch-voice.mjs", "voice-track.mjs", "voice-input.mjs", "voice-pcm.mjs", "watch.css",
        )
    },
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{
        "/" + f: (f, "text/javascript; charset=utf-8")
        for f in (
            "app.mjs",
            "match.mjs",
            "pitch.mjs",
            "motion.mjs",
            "stadium.mjs",
            "real.mjs",
            "tactics.mjs",
            "commentary.mjs",
            "nearby.mjs",
            "ball-route.mjs",
            "set-piece.mjs",
            "spacing.mjs",
            "screen-play.mjs",
            "goal-replay.mjs",
            "finish.mjs",
            "channel-run.mjs",
            "tactics-board.mjs",
            "progression.mjs",
            "orientation.mjs",
            "progression-view.mjs",
            "runs.mjs",
            "runs-view.mjs",
            "strategy-report.mjs",
            "transitions.mjs",
            "control-review.mjs",
            "transition-view.mjs",
            "transition-demo.mjs",
            "pose.mjs",
            "coverage.mjs",
            "scene.mjs",
            "ball.mjs",
            "lineup.mjs",
            "landmarks.mjs",
            "clips.mjs",
            "screen.mjs",
            "highlights.mjs",
        )
    },
    "/demo.json": ("demo.json", "application/json"),
    "/demo-reference.json": ("../examples/everton-reference.json", "application/json"),
    "/demo.mp4": ("demo.mp4", "video/mp4"),
    "/kick.json": ("kick.json", "application/json"),
    "/kick.mp4": ("kick.mp4", "video/mp4"),
}


class Review:
    """Only the explicitly selected pair can be served by the review routes."""

    def __init__(self, record: Path, movie: Path | None = None):
        self.record = record.resolve()
        self.movie = movie.resolve() if movie else None
        if self.record.suffix.lower() != ".json" or self.record.stat().st_size > 650 * 1024**2:
            raise ValueError("검토할 경기 기록 JSON을 지정하세요.")
        data = json.loads(self.record.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("frames"), list):
            raise ValueError("Mighty Sports 경기 기록이 아닙니다.")
        with self.record.open("rb") as f:
            key = hashlib.file_digest(f, "sha256").hexdigest()[:20]
        if self.movie:
            info = probe(self.movie)
            ref = data["info"]
            if (
                abs(info["duration"] - ref["duration"]) > 1.5
                or ref.get("bytes", self.movie.stat().st_size) != self.movie.stat().st_size
            ):
                raise ValueError("연결한 영상과 기록의 길이나 크기가 다릅니다.")
            self.mime = mimetypes.guess_type(self.movie.name)[0] or "video/mp4"
            if not self.mime.startswith("video/"):
                self.mime = "video/mp2t" if self.movie.suffix.lower() == ".ts" else "video/mp4"
        self.meta = {
            "id": key,
            "home": data["settings"]["home"],
            "away": data["settings"]["away"],
            "duration": data["info"]["duration"],
            "video": bool(self.movie),
        }


def requested_bytes(value, size):
    if not value:
        return (0, size)
    m = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})", value.strip())
    if not m or (not m[1] and not m[2]):
        return None
    if not m[1]:
        start, stop = max(0, size - int(m[2])), size
    else:
        start = int(m[1])
        stop = min(size, int(m[2]) + 1) if m[2] else size
    return (start, stop) if 0 <= start < stop <= size else None


class Local(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        worker = "script-src 'self' 'wasm-unsafe-eval'; " if urlsplit(self.path).path == "/speech/voice-worker.mjs" else ""
        self.send_header("Permissions-Policy", "camera=(), microphone=(), display-capture=(self)")
        self.send_header(
            "Content-Security-Policy",
            worker + "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
        )
        super().end_headers()

    def allowed(self):
        port = self.server.server_port
        host = self.headers.get("Host")
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return False
        # A link from another application may navigate to the public home page.
        # All record reads, media and worker controls still require a local request.
        if (
            self.command == "GET"
            and urlsplit(self.path).path == "/"
            and self.headers.get("Sec-Fetch-Mode") == "navigate"
            and self.headers.get("Sec-Fetch-Dest") == "document"
        ):
            return True
        if self.headers.get("Origin") not in (None, "http://" + host):
            return False
        return self.headers.get("Sec-Fetch-Site") in (None, "none", "same-origin")

    def reply(self, data, status=200):
        raw = dump_json(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def serve_file(self, path, typ):
        if not path.is_file():
            return self.reply({"error": "요청한 기록이나 파일이 없습니다."}, 404)
        if typ.startswith("text/html"):
            page = example_media.page(path)
            self.send_response(200)
            self.send_header("Content-Type", typ)
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(page)
            return
        size = path.stat().st_size
        rg = self.headers.get("Range") if typ.startswith("video/") else None
        bounds = requested_bytes(rg, size)
        if not bounds:
            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        start, stop = bounds
        self.send_response(206 if rg else 200)
        if typ.startswith("video/"):
            self.send_header("Accept-Ranges", "bytes")
        if rg:
            self.send_header("Content-Range", f"bytes {start}-{stop - 1}/{size}")
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(stop - start))
        self.end_headers()
        if self.command == "HEAD":
            return
        with path.open("rb") as file:
            file.seek(start)
            while start < stop:
                chunk = file.read(min(stop - start, 512 * 1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                start += len(chunk)

    def get(self):
        if not self.allowed():
            return self.reply({"error": "로컬에서만 사용할 수 있습니다."}, 403)
        url = urlsplit(self.path)
        speech = speech_assets.asset(url.path)
        if speech:
            return self.serve_file(*speech)
        if url.path in ASSETS:
            file, typ = ASSETS[url.path]
            return self.serve_file(WEB / file, typ)
        store = self.server.store
        review = self.server.review
        if review and url.path == "/api/review/record.json":
            return self.serve_file(review.record, "application/json")
        if review and review.movie and url.path == "/api/review/video":
            return self.serve_file(review.movie, review.mime)
        if url.path == "/api/catalog":
            return self.reply(
                {
                    **store.catalog(),
                    "review": review.meta if review else None,
                    "poseModels": list(pose_models()),
                    "progression": True,
                    "models": [
                        k
                        for k in ("players", "football", "field", "ball11", "ball")
                        if (MODELS / (k + ".onnx")).is_file()
                    ],
                }
            )
        match = re.fullmatch(r"/api/records/([0-9a-f]{20})", url.path)
        if match:
            return self.serve_file(store.reports / (match[1] + ".json"), "application/json")
        live = store.job
        if live and url.path == "/api/current/" + live.key:
            after = parse_qs(url.query).get("after", ["0"])[0]
            if after.isdigit() and len(after) < 10:
                return self.reply(live.state(int(after)))
        return self.reply({"error": "작업을 찾지 못했습니다."}, 404)

    def do_GET(self):
        try:
            self.get()
        except (ConnectionError, TimeoutError):
            pass

    do_HEAD = do_GET

    def disconnected(self):
        conn = self.connection
        if not isinstance(conn, socket.socket) or not select.select([conn], [], [], 0)[0]:
            return False
        return not conn.recv(1, socket.MSG_PEEK)

    def do_POST(self):
        try:
            if not self.allowed() or self.headers.get("X-Soccer-Local") != "1":
                return self.reply({"error": "로컬 앱에서 실행하세요."}, 403)
            store = self.server.store
            if self.path == "/api/screen":
                cfg = json.loads(unquote(self.headers.get("X-Options", "{}")))
                width = int(self.headers.get("X-Width", "0"))
                height = int(self.headers.get("X-Height", "0"))
                key, fps = store.screen(width, height, cfg)
                return self.reply({"id": key, "fps": fps}, 202)
            packet = re.fullmatch(r"/api/current/([0-9a-f]{20})/(frame/([0-9]{1,6})|heartbeat)", self.path)
            active = store.job
            if packet and active and active.key == packet[1] and active.live is not None:
                if packet[2] == "heartbeat":
                    active.live.heartbeat()
                    return self.reply({"phase": active.phase})
                size = int(self.headers.get("Content-Length", "0"))
                if self.headers.get("Content-Type") != "image/jpeg" or not 0 < size <= MAX_BYTES:
                    raise ValueError("공유 화면 JPEG 표본을 확인하세요.")
                self.connection.settimeout(10)
                data = self.rfile.read(size)
                if len(data) != size:
                    raise ValueError("표본을 전부 읽지 못했습니다.")
                accepted = active.live.push(int(packet[3]), data)
                return self.reply({"accepted": accepted, "phase": active.phase})
            if self.path == "/api/reel":
                self.connection.settimeout(60)
                with reel(
                    self.headers, self.rfile.read, store.data, self.server.review, self.disconnected
                ) as clip:
                    return self.serve_file(clip, "video/mp4")
            if self.path == "/api/analyze":
                self.connection.settimeout(60)
                cfg = json.loads(unquote(self.headers.get("X-Options", "{}")))
                suffix = self.headers.get("X-Extension", "").lower()
                size = int(self.headers.get("Content-Length", "0"))
                key = store.submit(self.rfile.read, size, suffix, cfg)
                return self.reply({"id": key}, 202)
            match = re.fullmatch(r"/api/current/([0-9a-f]{20})/(stop|pause|resume)", self.path)
            if match and active and active.key == match[1]:
                until = self.headers.get("X-Last-Sample")
                active.signal(match[2], int(until) if until else None)
                return self.reply({"phase": active.phase})
            return self.reply({"error": "작업을 찾지 못했습니다."}, 404)
        except (TypeError, ValueError, RuntimeError, KeyError) as e:
            return self.reply({"error": str(e)[:300]}, 400)
        except ConnectionError:
            return
        except OSError:
            return self.reply({"error": "로컬 임시 공간과 영상 파일을 확인하세요."}, 500)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8789)
    parser.add_argument("--cpu", action="store_true")
    parser.add_argument("--review", type=Path, help="기록 열기에서 볼 기존 분석 JSON")
    parser.add_argument("--video", type=Path, help="검토 기록에 연결할 원본 영상")
    opt = parser.parse_args()
    if opt.video and not opt.review:
        parser.error("--video 를 쓰려면 --review 에 분석 기록을 지정하세요.")
    try:
        review = Review(opt.review, opt.video) if opt.review else None
    except (OSError, KeyError, TypeError, RuntimeError, ValueError) as exc:
        parser.error("검토용 기록 확인 실패 · " + str(exc))
    with ThreadingHTTPServer(("127.0.0.1", opt.port), Local) as server:
        server.store = Store(DATA, cpu=opt.cpu)
        server.review = review
        if review:
            print(f"기존 경기 검토   http://127.0.0.1:{server.server_port}/#review", flush=True)
        print(f"Mighty Sports · 축구   http://127.0.0.1:{server.server_port}/   (종료 Ctrl+C)", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            job = server.store.job
            if job and job.phase in {"running", "paused"}:
                job.signal("stop")
                job.thread.join(timeout=12)


if __name__ == "__main__":
    main()
