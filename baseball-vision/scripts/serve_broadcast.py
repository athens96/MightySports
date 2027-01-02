"""Read-only loopback host for the broadcast verifier and collected KBO games. No upload endpoint."""

import argparse
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1] / "broadcast" / "public"
TYPES = {".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".mp4": "video/mp4", ".json": "application/json; charset=utf-8"}
ASSETS = {"/" + p.name: p for p in ROOT.iterdir() if p.is_file() and p.suffix in TYPES}
WORKER = ROOT.parents[1] / "out" / "broadcast" / "vision-worker.mjs"
ASSETS["/vision-worker.mjs"] = WORKER
WATCH = ROOT.parents[2] / "sports-vision" / "web"
if not (WATCH / "watch.mjs").is_file():
    WATCH = ROOT.parents[2] / "web"
sys.path.insert(0, str(WATCH.parent))
import example_media
import speech_assets

for prefix in ("/sports-vision/web/", "/web/"):
    for name in (
        "sport-motion.mjs", "sport-credits.mjs", "sport-soccer.mjs", "sport-baseball.mjs", "sport-basketball.mjs", "sport-tennis.mjs",
        "watch.mjs", "watch-choice.mjs", "watch-repeat.mjs", "watch-map.mjs", "watch-mini.mjs", "watch-lines.mjs", "watch-plays.mjs", "watch-layout.mjs", "watch-motion.mjs",
        "watch-notes.mjs", "watch-response.mjs", "watch-capture.mjs", "watch-voice.mjs", "voice-track.mjs", "voice-input.mjs", "voice-pcm.mjs", "watch.css",
    ):
        ASSETS[prefix + name] = WATCH / name
KBO = WORKER.parents[1] / "kbo"  # written by kbo_games.py, possibly while this server runs


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.serve_asset(head=True)

    def do_GET(self):
        self.serve_asset(head=False)

    def serve_asset(self, head):
        route = urlsplit(self.path).path
        path = ASSETS.get("/index.html" if route == "/" else route)
        speech = speech_assets.asset(route)
        if speech:
            path = speech[0]
        if re.fullmatch(r"/kbo/(index|games/[0-9A-Za-z]+)\.json", route):
            path = KBO / route.removeprefix("/kbo/")
        if not path or not path.is_file():
            self.send_error(404)
            return
        data = example_media.page(path) if path.suffix == ".html" else path.read_bytes()
        total = len(data)
        requested = self.headers.get("Range") if path.suffix == ".mp4" else None
        if requested:
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", requested)
            start = int(match[1]) if match else total
            end = min(total - 1, int(match[2])) if match and match[2] else total - 1
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{total}")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
            data = data[start:end + 1]
        else:
            self.send_response(200)
        if path.suffix == ".mp4":
            self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", speech[1] if speech else TYPES[path.suffix])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), display-capture=(self)")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; "
                         "style-src 'self'; media-src 'self' blob:; "
                         "connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        self.end_headers()
        if not head:
            self.wfile.write(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not WORKER.is_file():
        print("동작 모델이 없습니다. broadcast 폴더에서 npm ci 후 npm run bundle을 실행하세요.", flush=True)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"야구 경기 기록 검증기  http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
