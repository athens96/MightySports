"""One loopback application. Each sport keeps its own recording format."""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import speech_assets
from courts.geometry import Settings
from courts.session import MAX_BYTES as MAX_COURT_BYTES
from courts.session import Registry
from courts.weights import installed
from games import FOLDER, read_game, recent
from paths import BASEBALL, BUILD, HERE, SOCCER


def load_soccer():
    spec = importlib.util.spec_from_file_location("pitchlog_local", SOCCER / "app.py")
    app = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(app)
    return app


soccer = load_soccer()
PUBLIC = BASEBALL / "public"
WORKER = BUILD / "vision-worker.mjs"
KBO = BUILD.parent / "kbo"
WEB = HERE / "web"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".mp4": "video/mp4",
}
ASSETS = {
    "/": WEB / "index.html",
    "/baseball/": PUBLIC / "index.html",
    "/baseball/vision-worker.mjs": WORKER,
    "/baseball/practice.json": BASEBALL.parent / "docs/broadcast/practice.json",
    "/soccer/": soccer.WEB / "index.html",
    **{
        prefix + file.name: file
        for prefix, folder in (("/studio/", WEB), ("/baseball/", PUBLIC))
        for file in folder.iterdir()
        if file.is_file()
        and file.suffix in TYPES
        and not file.is_symlink()
        and not file.name.startswith(".")
    },
}


def present(file: Path) -> bool:
    try:
        return file.is_file() and file.stat().st_size > 0
    except OSError:
        return False


def models():
    """Read from installed files. A ready worker still needs browser runtime initialization."""
    pose = soccer.pose_models()
    ball = [
        name for name in ("ball11", "ball") if present(soccer.MODELS / (name + ".onnx"))
    ]
    people = [
        name
        for name in ("football", "players")
        if present(soccer.MODELS / (name + ".onnx"))
    ]
    engine = BASEBALL / "engine"
    field = present(soccer.MODELS / "field.onnx")
    ready = present(WORKER)
    return {
        "courts": True,
        "speech": {
            "ready": speech_assets.ready(),
            "languages": ["ko", "en"],
            "example": bool(speech_assets.asset("/speech/kick-ko.mp4")),
        },
        "basketball": {
            "engine": "yolox",
            "ready": bool(installed("basketball")),
        },
        "tennis": {
            "engine": "tennis",
            "ready": bool(installed("tennis") and pose),
        },
        "pose": list(pose),
        "shared": [
            key for key, path in pose.items() if path.parent == BUILD / "models"
        ],
        "baseball": {
            "worker": ready,
            "models": [
                key
                for key, f in (
                    ("role", "roles.bin"),
                    ("ball", "ball.onnx"),
                    ("jersey", "jersey.onnx"),
                )
                if present(engine / f)
            ],
            "ready": ready,
        },
        "soccer": {
            "people": people,
            "ball": ball,
            "field": field,
            "contact": present(SOCCER / "src" / "football" / "foot-contact-v1.json"),
            "ready": bool(field and len(people) == 2 and ball),
        },
    }


class AwaitReview:
    """Let a long file analysis finish off-line while the studio is in use."""

    def __init__(self, record, movie):
        self.record = record.resolve()
        self.movie = movie.resolve() if movie else None
        self.lock = threading.Lock()
        self.revision = None

    def load(self, server):
        if server.review or not self.record.is_file():
            return
        with self.lock:
            if server.review:
                return
            revision = self.record.stat().st_mtime_ns
            if self.revision == revision:
                return
            self.revision = revision
            try:
                server.review = soccer.Review(self.record, self.movie)
                print("완료된 검토 기록을 연결했습니다.", flush=True)
            except (ValueError, TypeError, KeyError, RuntimeError, OSError) as exc:
                print(f"검토 기록을 열 수 없습니다. {exc}", flush=True)


class Studio(soccer.Local):
    """Only trusted app documents may be embedded on this origin."""

    def end_headers(self):
        path = urlsplit(self.path).path
        child = path in {
            "/baseball/",
            "/baseball/index.html",
            "/soccer/",
            "/studio/court.html",
        }
        wasm = " 'wasm-unsafe-eval'" if path.startswith("/baseball/") or path == "/speech/voice-worker.mjs" else ""
        parent = "'self'" if child else "'none'"
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Permissions-Policy", "camera=(), microphone=(), display-capture=(self)"
        )
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'self'; script-src 'self'{wasm}; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self'; "
            f"frame-src 'self'; frame-ancestors {parent}; form-action 'self'; object-src 'none'; base-uri 'none'",
        )
        BaseHTTPRequestHandler.end_headers(self)

    def do_POST(self):
        if not self.path.startswith("/studio/court/"):
            return super().do_POST()
        if not self.allowed() or self.headers.get("X-Court-Local") != "1":
            return self.reply({"error": "이 기기의 분석 화면에서 시작해 주세요."}, 403)
        reg = self.server.courts
        try:
            if self.path == "/studio/court/start":
                opts = self.headers.get("X-Options", "{}")
                if len(opts) > 6000:
                    raise ValueError("코트 설정이 너무 큽니다.")
                cfg = Settings.from_dict(json.loads(unquote(opts)))
                if not models()[cfg.sport]["ready"]:
                    return self.reply(
                        {
                            "error": "종목 모델을 준비해 주세요. python3 start.py --setup"
                        },
                        503,
                    )
                info = {"id": reg.start(cfg), "fps": cfg.fps}
                if cfg.sport == "tennis":
                    info["tennisHistory"] = True
                return self.reply(info, 201)
            action = re.fullmatch(
                r"/studio/court/([a-f0-9]{24})/(frame|reference|stop)", self.path
            )
            if action:
                if action[2] == "stop":
                    reg.end(action[1])
                    return self.reply({"stopped": True})
                size = int(self.headers.get("Content-Length", 0))
                content = self.headers.get("Content-Type")
                history = int(self.headers.get("X-Tennis-History", "0"))
                if not 0 < size <= MAX_COURT_BYTES:
                    raise ValueError("JPEG 영상 표본을 확인해 주세요.")
                if history:
                    if (
                        action[2] != "frame"
                        or content != "application/octet-stream"
                        or not 0 < history < size
                    ):
                        raise ValueError("테니스 보조 영상 길이를 확인하세요.")
                elif content != "image/jpeg":
                    raise ValueError("JPEG 영상 표본을 확인해 주세요.")
                t = float(self.headers.get("X-Time", "-1"))
                self.connection.settimeout(12)
                payload = self.rfile.read(size)
                if len(payload) != size:
                    raise ValueError("불완전한 영상 표본입니다.")
                if action[2] == "reference":
                    return self.reply(reg.reference(action[1], payload))
                if history:
                    return self.reply(
                        reg.sample(
                            action[1], t, payload[:-history], history=payload[-history:]
                        )
                    )
                return self.reply(reg.sample(action[1], t, payload))
        except (ValueError, TypeError, RecursionError, OverflowError):
            return self.reply(
                {"error": "영상 표본의 시간 순서, 크기와 코트 설정을 확인해 주세요."},
                400,
            )
        except RuntimeError as exc:
            return self.reply({"error": str(exc)}, 409)
        except KeyError:
            return self.reply({"error": "종료된 분석입니다. 다시 시작해 주세요."}, 404)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as exc:  # noqa: BLE001 - native runtimes have backend-specific error types
            print("코트 프레임 처리 실패 ·", type(exc).__name__, file=sys.stderr)
            return self.reply(
                {
                    "error": "영상 한 장을 처리하지 못했습니다. 모델 상태를 확인해 주세요."
                },
                500,
            )
        return self.reply({"error": "지원하지 않는 코트 요청입니다."}, 404)

    def get(self):
        if not self.allowed():
            return self.reply({"error": "이 기기에서만 열 수 있습니다."}, 403)
        path = urlsplit(self.path).path
        if path in ASSETS:
            file = ASSETS[path]
            return self.serve_file(file, TYPES[file.suffix])
        pending = getattr(self.server, "pending", None)
        if path in ("/studio/catalog", "/api/catalog") and pending:
            pending.load(self.server)
        folder = getattr(self.server, "games", FOLDER)
        batch = re.fullmatch(r"/studio/games/([a-f0-9]{20})", path)
        if batch:
            candidate = folder / batch[1]
            if read_game(candidate):
                return self.serve_file(candidate / "game.json", "application/json")
            return self.reply({"error": "완료된 경기 기록이 없습니다."}, 404)
        if path == "/studio/catalog":
            review = self.server.review
            return self.reply(
                {
                    "engines": models(),
                    "review": review.meta if review else None,
                    "pending": bool(pending and not review),
                    "games": recent(folder),
                    **self.server.store.catalog(),
                }
            )
        if re.fullmatch(r"/kbo/(?:index|games/[a-zA-Z0-9]+)\.json", path):
            target = (KBO / path.removeprefix("/kbo/")).resolve()
            if target.is_relative_to(KBO.resolve()):
                return self.serve_file(target, "application/json")
        return super().get()


def main():
    parser = argparse.ArgumentParser(
        description="야구·축구·농구·테니스 Mighty Sports"
    )
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--review", type=Path, help="연결할 축구 분석 JSON 한 개")
    parser.add_argument(
        "--wait-for-review",
        action="store_true",
        help="서버 실행 후 완성되는 --review 기록을 보관함에서 연결",
    )
    parser.add_argument("--video", type=Path, help="위 분석과 일치하는 경기 영상")
    parser.add_argument("--cpu", action="store_true", help="축구에서 CPU 추론 사용")
    parser.add_argument("--check", action="store_true", help="로컬 모델 상태만 확인")
    args = parser.parse_args()
    if args.video and not args.review:
        parser.error("--video 사용 시 --review 가 필요합니다.")
    if args.wait_for_review and not args.review:
        parser.error("--wait-for-review 사용 시 --review 가 필요합니다.")
    if args.check:
        state = models()
        print(json.dumps(state, ensure_ascii=False, indent=2))
        return (
            0
            if all(state[k]["ready"] for k in ("soccer", "baseball"))
            and len(state["shared"]) == 2
            else 1
        )
    try:
        pending = AwaitReview(args.review, args.video) if args.wait_for_review else None
        review = (
            soccer.Review(args.review, args.video)
            if args.review and not pending
            else None
        )
    except (ValueError, TypeError, KeyError, RuntimeError, OSError) as exc:
        parser.error(f"경기 자료를 읽을 수 없습니다. {exc}")
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Studio)
    except OSError as exc:
        parser.error(f"서버 시작 실패 · {exc} · --port 로 다른 포트를 지정하세요.")
    with server:
        server.store = soccer.Store(soccer.DATA, cpu=args.cpu)
        server.courts = Registry()
        server.review = review
        server.pending = pending
        print(
            f"Mighty Sports   http://127.0.0.1:{server.server_port}/   (종료 Ctrl+C)",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            job = server.store.job
            if job and job.phase in {"running", "paused"}:
                job.signal("stop")
                job.thread.join(timeout=12)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
