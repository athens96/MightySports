"""Exercise the actual handler, including chunked video reads and full analysis, in memory."""

import json
import re
import runpy
import sys
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote, urljoin, urlsplit

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import studio


class Buffer:
    def __init__(self, request):
        self.input = BytesIO(request)
        self.output = BytesIO()

    def makefile(self, mode, *_):
        assert mode == "rb"
        return self.input

    def sendall(self, data):
        self.output.write(data)

    def settimeout(self, _):
        pass


KICK = studio.soccer.WEB / "kick.mp4"


@pytest.fixture
def request_local(tmp_path, request, monkeypatch):
    handler = getattr(request, "param", studio.Studio)
    if handler == "baseball":
        monkeypatch.setattr(sys, "path", sys.path.copy())
        script = studio.BASEBALL.parent / "scripts" / "serve_broadcast.py"
        handler = runpy.run_path(str(script))["Handler"]
    server = SimpleNamespace(
        server_port=8790,
        store=studio.soccer.Store(tmp_path),
        review=studio.soccer.Review(
            studio.soccer.WEB / "kick.json", KICK if KICK.is_file() else None
        ),
    )

    def call(path, method="GET", headers=None, data=b""):
        meta = {
            "Host": "127.0.0.1:8790",
            "Content-Length": len(data),
            **(headers or {}),
        }
        lines = "\r\n".join(f"{k}: {v}" for k, v in meta.items())
        connection = Buffer(
            f"{method} {path} HTTP/1.1\r\n{lines}\r\n\r\n".encode() + data
        )
        handler(connection, ("127.0.0.1", 44500), server)
        headers, payload = connection.output.getvalue().split(b"\r\n\r\n", 1)
        return int(headers.split()[1]), headers, payload

    call.store = server.store
    call.server = server
    return call


def test_review_forward_when_offline_run_finishes(request_local, tmp_path):
    app = request_local.server
    app.review = None
    record = tmp_path / "pending.json"
    app.pending = studio.AwaitReview(record, KICK if KICK.is_file() else None)
    assert json.loads(request_local("/studio/catalog")[2])["pending"]
    assert request_local("/api/review/video")[0] == 404
    record.write_text("{}", encoding="utf-8")
    assert json.loads(request_local("/api/catalog")[2])["review"] is None
    record.write_bytes((studio.soccer.WEB / "kick.json").read_bytes())
    assert json.loads(request_local("/studio/catalog")[2])["review"]["video"] is KICK.is_file()
    assert request_local("/api/review/video", "HEAD")[0] == (200 if KICK.is_file() else 404)


def test_speech_runtime_is_local_and_scoped_to_worker(request_local, monkeypatch, tmp_path):
    speech = studio.speech_assets
    for name in ("voice-worker", "voice-engine", "voice-tap", "voice-pcm"):
        code, headers, body = request_local(f"/speech/{name}.mjs")
        assert code == 200 and b"text/javascript" in headers and body
        assert b"microphone=()" in headers and b"same-origin" in headers
        assert (b"'wasm-unsafe-eval'" in headers) == (name == "voice-worker")
    assert b"'wasm-unsafe-eval'" not in request_local("/studio/court.html")[1]
    assert request_local("/speech/../studio.py")[0] == 404
    assert request_local("/speech/mediabunny/package.json")[0] == 404
    example = tmp_path / "example.mp4"
    monkeypatch.setattr(speech, "EXAMPLE", example)
    assert not json.loads(request_local("/studio/catalog")[2])["engines"]["speech"]["example"]
    example.write_bytes(b"small local fixture")
    state = json.loads(request_local("/studio/catalog")[2])["engines"]["speech"]
    assert state["example"] and state["languages"] == ["ko", "en"]
    status, headers, data = request_local("/speech/kick-ko.mp4", headers={"Range":"bytes=1-3"})
    assert status == 206 and data == b"mal" and b"video/mp4" in headers
    assert request_local("/speech/example.mp4")[0] == 404


def test_speech_setup_checks_pins_and_preserves_cache_on_invalid_download(monkeypatch, tmp_path):
    import hashlib
    speech = studio.speech_assets
    good = b"local test model"
    calls = []
    monkeypatch.setattr(speech, "FOLDER", tmp_path)
    monkeypatch.setattr(speech, "FILES", {"one.wasm": ("fixture", hashlib.sha256(good).hexdigest())})
    def fetch(url, timeout):
        calls.append(url)
        return BytesIO(good if len(calls) == 1 else b"truncated")
    monkeypatch.setattr(speech, "urlopen", fetch)
    speech.install()
    speech.install()
    assert calls == ["fixture"]
    model = tmp_path / "one.wasm"
    assert model.read_bytes() == good
    model.write_bytes(b"prior bytes")
    with pytest.raises(RuntimeError, match="파일 검증"):
        speech.install()
    assert model.read_bytes() == b"prior bytes"
    assert not list(tmp_path.glob("*.part"))


@pytest.mark.parametrize("request_local", [studio.Studio, studio.soccer.Local, "baseball"], indirect=True)
def test_watch_plays_assets(request_local):
    for prefix in ("/web/", "/sports-vision/web/"):
        status, headers, body = request_local(prefix + "watch-plays.mjs")
        assert status == 200
        assert body == (studio.WEB / "watch-plays.mjs").read_bytes()
        assert b"Content-Type: text/javascript; charset=utf-8" in headers
        assert b"X-Content-Type-Options: nosniff" in headers
        assert b"Cache-Control: no-store" in headers
        assert b"frame-ancestors 'none'" in headers
        assert b"camera=(), microphone=()" in headers
        assert request_local(prefix + "court-poses.mjs")[0] == 404
        assert request_local(prefix + "court-result.mjs")[0] == 404
        assert request_local(prefix + "finish.mjs")[0] == 404
        assert request_local(prefix + "../package.py")[0] == 404


@pytest.mark.parametrize(
    "request_local, soccer",
    [(studio.soccer.Local, True), ("baseball", False)],
    indirect=["request_local"],
)
def test_standalone_import_graph(request_local, soccer):
    status, _, body = request_local("/")
    assert status == 200
    seen = _import_graph(request_local, "/", body)
    assert "/web/watch.mjs" in seen
    assert ("/finish.mjs" in seen) == soccer


def _import_graph(request_local, path, body):
    pending = [
        urljoin(path, p)
        for p in re.findall(r'(?:src|href)="([^"]+)"', body.decode())
        if (p.startswith("/") or not urlsplit(p).scheme)
        and p.endswith((".mjs", ".svg", ".css"))
    ]
    seen = set()
    while pending:
        item = pending.pop()
        if item in seen:
            continue
        seen.add(item)
        status, headers, raw = request_local(item)
        assert status == 200, item
        if item.endswith(".mjs"):
            assert b"text/javascript" in headers
            for dep in re.findall(
                r"""(?:from\s+|import\()\s*['"]([./][^'"]+\.mjs)['"]""", raw.decode()
            ):
                # Browser imports always have an origin. Resolving a path-only
                # base can incorrectly remove the leading slash above root.
                resolved = urlsplit(urljoin("http://127.0.0.1:8790" + item, dep))
                assert resolved.netloc == "127.0.0.1:8790"
                pending.append(resolved.path)
    assert len(seen) >= 5
    return seen


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/baseball/?studio=1&input=screen",
        "/soccer/?studio=1",
        "/studio/court.html?sport=basketball",
        "/studio/court.html?sport=tennis",
    ],
)
def test_workspace_local_documents_and_import_graph(request_local, path):
    status, headers, body = request_local(path)
    assert status == 200
    assert b"text/html" in headers
    assert (
        b"frame-ancestors 'self'" if path != "/" else b"frame-ancestors 'none'"
    ) in headers
    assert (b"wasm-unsafe-eval" in headers) == path.startswith("/baseball/")
    assert b"camera=(), microphone=()" in headers
    seen = _import_graph(request_local, path, body)
    if path.startswith(("/baseball/", "/soccer/", "/studio/court.html")):
        for shared in ("watch.mjs", "watch-choice.mjs", "watch-repeat.mjs", "watch-map.mjs", "watch-mini.mjs", "watch-layout.mjs", "watch-motion.mjs", "watch-notes.mjs", "watch-response.mjs", "watch-capture.mjs", "watch.css"):
            assert any(p.endswith("/" + shared) for p in seen), shared
    if path.startswith("/baseball/"):
        assert "/baseball/analysis-ui.mjs" in seen and "/baseball/live.mjs" in seen
        assert {
            "/baseball/mound-motion.mjs",
            "/baseball/park-motion.mjs",
            "/baseball/park-pose.mjs",
            "/baseball/park-uniform.mjs",
            "/web/watch-plays.mjs",
        } <= seen
    elif path.startswith("/soccer/"):
        assert "/pose.mjs" in seen and "/match.mjs" in seen
        assert {"/real.mjs", "/finish.mjs"} <= seen
    elif path.startswith("/studio/court.html"):
        assert {
            "/studio/court-app.mjs",
            "/studio/court-input.mjs",
            "/studio/court-capture.mjs",
            "/studio/court-hoops.mjs",
            "/studio/court-poses.mjs",
            "/studio/court-result.mjs",
            "/studio/court-tennis.mjs",
            "/studio/court-tennis-display.mjs",
            "/studio/court.css",
        } <= seen
        for img in ("/studio/hoops.svg", "/studio/racket.svg"):
            assert request_local(img)[0] == 200
        status, headers, geometry = request_local("/studio/court-geometry.json")
        assert status == 200 and b"application/json" in headers
        assert set(json.loads(geometry)) == {"basketball", "tennis"}
    else:
        assert {
            "/studio/pitch.svg",
            "/studio/diamond.svg",
            "/studio/library.mjs",
        } <= seen


def test_without_movies_serve_four_desks_and_their_records(request_local, tmp_path, monkeypatch):
    import example_media
    monkeypatch.setattr(example_media, "CLIPS", {key: tmp_path / (key + ".mp4") for key in example_media.CLIPS})
    for path in ("/", "/soccer/", "/baseball/", "/studio/court.html"):
        status, headers, payload = request_local(path)
        assert status == 200
        assert b'data-missing-clips="' in payload
        assert "Mighty Sports" in payload.decode()
        assert f"Content-Length: {len(payload)}".encode() in headers
        assert str(tmp_path).encode() not in payload
    for path in ("/kick.json", "/baseball/practice.json", "/studio/court-teamtrack.json", "/studio/court-davis.json"):
        status, _, data = request_local(path)
        assert status == 200 and json.loads(data)


def test_only_same_origin_application_files(request_local):
    for url in (
        "/baseball/../engine/ball.onnx",
        "/baseball/engine/wide-mound.mjs",
        "/baseball/wide-mound.mjs",
        "/engine/wide-mound.mjs",
        "/studio/../studio.py",
        "/baseball/%2E%2E/out/",
        "/kbo/games/../../data.json",
        "/soccer/models/football.onnx",
        "/data/belmont.mp4",
        "/api/records/../review",
        "/baseball/recorded-clips.mjs.bak",
    ):
        assert request_local(url)[0] == 404, url
    for headers in (
        {"Host": "remote.example.test"},
        {"Origin": "https://external.test"},
        {"Sec-Fetch-Site": "cross-site"},
        {"Host": "localhost:8789"},
    ):
        for path in (
            "/studio/catalog",
            "/api/catalog",
            "/api/review/video",
            "/baseball/app.mjs",
            "/finish.mjs",
            "/studio/court-result.mjs",
        ):
            assert request_local(path, headers=headers)[0] == 403
    assert request_local("/api/analyze", "POST", data=b"test")[0] == 403
    assert (
        request_local(
            "/api/stop", "POST", {"X-Soccer-Local": "1", "Sec-Fetch-Site": "cross-site"}
        )[0]
        == 403
    )


@pytest.mark.parametrize(
    "path", ["/baseball/practice.mp4", "/kick.mp4", "/api/review/video", "/studio/court-davis.mp4", "/studio/court-teamtrack.mp4", "/studio/court-overview.mp4"]
)
def test_seek_same_server(request_local, path, monkeypatch, tmp_path):
    # The HTTP byte-range contract is independent of the original recordings.
    if path == "/api/review/video":
        present = KICK.is_file()
    else:
        present = (KICK if path == "/kick.mp4" else studio.ASSETS.get(path, tmp_path)).is_file()
    if not present:
        assert request_local(path, "HEAD")[0] == 404
        fixture = tmp_path / "range.mp4"
        fixture.write_bytes(bytes(4) + b"ftyp" + bytes(range(64)))
        monkeypatch.setitem(studio.ASSETS, path, fixture)
    status, head, none = request_local(path, "HEAD")
    assert (status, none) == (200, b"") and b"Accept-Ranges: bytes" in head
    size = int(re.search(rb"Content-Length: (\d+)", head).group(1))
    status, headers, chunk = request_local(path, headers={"Range": "bytes=4-13"})
    assert status == 206 and len(chunk) == 10 and chunk[:4] == b"ftyp"
    assert f"bytes 4-13/{size}".encode() in headers
    assert request_local(path, headers={"Range": f"bytes={size}-"})[0] == 416


def test_catalog_and_worker(request_local):
    catalog = json.loads(request_local("/studio/catalog")[2])
    original = json.loads(request_local("/api/catalog")[2])
    assert original["review"] == catalog["review"]
    assert catalog["engines"]["pose"] == original["poseModels"]
    assert catalog["engines"]["soccer"]["contact"]
    assert {"role", "jersey", "ball"} <= set(catalog["engines"]["baseball"]["models"])
    code, headers, none = request_local("/baseball/vision-worker.mjs", "HEAD")
    assert (
        code == (200 if catalog["engines"]["baseball"]["ready"] else 404) and not none
    )
    if code == 200:
        assert b"text/javascript" in headers and b"wasm-unsafe-eval" in headers
        assert str(studio.WORKER.stat().st_size).encode() in headers


@pytest.mark.skipif(not KICK.is_file(), reason="로컬 프리킥 영상이 필요한 실영상 검사")
def test_local_match_goes_from_video_to_pose_then_history(request_local, tmp_path):
    state = studio.models()
    if (
        not state["soccer"]["ready"]
        or set(state["pose"]) != {"rtmo", "movenet"}
        or "ball11" not in state["soccer"]["ball"]
    ):
        pytest.skip("전체 모델을 설치하면 실제 영상도 검사합니다.")
    settings = {
        "home": "갈라타사라이",
        "away": "아다나 데미르스포르",
        "mode": "detail",
        "shirts": True,
        "pose": "auto",
    }
    source = (studio.soccer.WEB / "kick.mp4").read_bytes()
    headers = {
        "X-Soccer-Local": "1",
        "X-Extension": ".mp4",
        "X-Options": quote(json.dumps(settings)),
    }
    status, _, response = request_local("/api/analyze", "POST", headers, source)
    assert status == 202, response
    ident = json.loads(response)["id"]
    assert json.loads(request_local("/studio/catalog")[2])["active"] == ident
    request_local.store.job.thread.join(180)
    saved = json.loads(request_local("/api/records/" + ident)[2])
    catalog = json.loads(request_local("/studio/catalog")[2])
    assert catalog["active"] is None and catalog["matches"][0]["id"] == ident
    assert not list(tmp_path.glob("video-*"))
    assert len(saved["frames"]) == 72
    pose = saved["models"]["pose"]
    assert pose["calls"]["rtmo"] > 0 and pose["calls"]["movenet"] > 0
    assert pose["matched"] > 10 and pose["contacts"] >= 1
    shot = next(event for event in saved["events"] if event["type"] == "shot")
    touch = next(frame for frame in saved["frames"] if frame["t"] == shot["contactAt"])
    assert (
        touch["contact"]["state"] == "touch"
        and touch["contact"]["track"] == shot["track"]
    )
    assert touch["t"] <= shot["known"] and not any(
        event["type"] == "goal" for event in saved["events"]
    )
    assert {x["no"] for x in saved["shirts"]} >= {"9", "77"}


def test_batch_archive_is_visible_only_once_complete(request_local, tmp_path):
    root = tmp_path / "records"
    folder = root / ("1a" * 10)
    folder.mkdir(parents=True)
    request_local.server.games = root
    record = (studio.soccer.WEB / "kick.json").read_bytes()
    (folder / "game.json").write_bytes(record)

    def library():
        return json.loads(request_local("/studio/catalog")[2])["games"]

    assert not library()
    url = "/studio/games/" + folder.name
    assert request_local(url)[0] == 404
    meta = {
        "sport": "soccer",
        "title": "홈 vs 원정",
        "subtitle": "분석 1건",
        "created": 1,
        "duration": 7.2,
        "path": "private",
    }
    (folder / "index.json").write_text(json.dumps(meta), encoding="utf-8")
    assert len(library()) == 1 and "path" not in library()[0]
    assert request_local(url)[2] == record
    assert request_local(url + "/game.json")[0] == 404
    assert request_local(url, headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
    (folder / "index.json").write_text("{}", encoding="utf-8")
    assert not library()
    assert request_local(url)[0] == 404


@pytest.mark.parametrize(
    "args",
    [
        ["baseball", "--example", "--pose", "auto"],
        ["soccer", "--example", "--resume", "missing"],
        ["soccer", "--example", "--start", "30"],
        ["baseball"],
        ["hockey", "--example"],
    ],
)
def test_command_line_rejects_cross_sport_options(args):
    import analyze

    with pytest.raises(SystemExit):
        analyze.parse(args)


def test_completed_cli_examples_when_present():
    from games import FOLDER, recent

    for clip in recent():
        folder = FOLDER / clip["id"]
        if not clip["subtitle"].startswith(("타석 실습", "프리킥 · 기준점")):
            continue
        raw = json.loads((folder / "game.json").read_text(encoding="utf-8"))
        assert (folder / "report.html").stat().st_size > 3000
        if clip.get("sample"):
            trace = (folder / "timeline.csv").read_text(encoding="utf-8-sig")
            assert "장면(초)" in trace and "수집(초)" in trace
            assert len(trace.splitlines()) >= 2
        if clip["sport"] == "baseball":
            assert raw["example"] and raw["sourceType"] == "practice"
            assert any(
                e["kind"] == "pitch" for e in raw["analysis"]["vision"]["events"]
            )
        else:
            assert raw["projection"]["method"] == "landmarks"
            assert json.loads((folder / "audit.json").read_text(encoding="utf-8"))[
                "streamChecked"
            ]
            assert raw["credit"]["author"] == "beIN SPORTS Türkiye"


def test_local_court_session_guards_camera_and_ends_without_files(
    request_local, tmp_path
):
    import cv2 as cv
    import numpy as np

    from courts.session import Registry

    server = request_local.server
    server.courts = Registry()
    url = "/studio/court/start"
    opts = quote(json.dumps({"sport": "tennis", "mode": "fast", "camera": "fixed"}))
    headers = {"X-Court-Local": "1", "X-Options": opts}
    assert request_local(url, "POST")[0] == 403
    for extra in [
        {"Origin": "https://remote.invalid"},
        {"Sec-Fetch-Site": "cross-site"},
        {"Host": "unknown"},
    ]:
        assert request_local(url, "POST", {**headers, **extra})[0] == 403
    assert request_local(url, "POST", {**headers, "X-Options": "%7B%7D"})[0] == 400
    ready = studio.models()["tennis"]["ready"]
    status, _, body = request_local(url, "POST", headers)
    if not ready:
        assert status == 503, body
        pytest.skip("테니스와 자세 모델을 설치하면 표본 처리도 검사합니다.")
    assert status == 201, body
    assert json.loads(body)["tennisHistory"] is True
    key = json.loads(body)["id"]
    base = "/studio/court/" + key
    packet = {**headers, "Content-Type": "image/jpeg", "X-Time": "1.22"}
    assert request_local(base + "/frame", "POST", packet, b"fake")[0] == 400
    sample = cv.imencode(".jpg", np.tile(np.arange(192, dtype=np.uint8), (120, 1)))[
        1
    ].tobytes()
    assert request_local(base + "/reference", "POST", packet, sample)[0] == 200
    assert request_local(base + "/reference", "POST", packet, sample)[0] == 400
    black = cv.imencode(".jpg", np.zeros((360, 640, 3), np.uint8))[1].tobytes()
    status, _, body = request_local(base + "/frame", "POST", packet, black)
    assert status == 200 and json.loads(body)["status"] == "off"
    assert request_local(base + "/frame", "POST", packet, black)[0] == 400
    assert (
        request_local(base + "/frame", "POST", {**packet, "X-Time": "nan"}, black)[0]
        == 400
    )
    strip = cv.imencode(".jpg", np.zeros((720, 640), np.uint8))[1].tobytes()
    pair = {
        **packet,
        "X-Time": "1.47",
        "Content-Type": "application/octet-stream",
        "X-Tennis-History": str(len(strip)),
    }
    for wrong in ("-1", "0", "invalid", str(len(black) + len(strip))):
        assert (
            request_local(
                base + "/frame",
                "POST",
                {**pair, "X-Tennis-History": wrong},
                black + strip,
            )[0]
            == 400
        )
    assert (
        request_local(
            base + "/frame",
            "POST",
            {**pair, "Content-Type": "image/jpeg"},
            black + strip,
        )[0]
        == 400
    )
    assert request_local(base + "/reference", "POST", pair, black + strip)[0] == 400
    status, _, body = request_local(base + "/frame", "POST", pair, black + strip)
    assert (
        status == 200
        and json.loads(body)["t"] == 1.47
        and json.loads(body)["ball"] is None
    )
    assert request_local(base + "/stop", "POST", headers)[0] == 200
    assert request_local(base + "/frame", "POST", packet, black)[0] == 404
    assert not list(tmp_path.glob("*.jpg"))


def test_court_catalog_has_external_detectors_without_model_paths(request_local):
    data = json.loads(request_local("/studio/catalog")[2])
    assert data["engines"]["courts"] is True
    assert data["engines"]["basketball"]["engine"] == "yolox"
    assert data["engines"]["tennis"]["engine"] == "tennis"
    assert ".onnx" not in json.dumps(data["engines"])
    assert request_local("/studio/court-geometry.json")[0] == 200


def test_sport_motion_assets(request_local):
    for prefix in ("/web/", "/sports-vision/web/", "/studio/"):
        for module in ("motion", "credits", "soccer", "baseball", "basketball", "tennis"):
            name = f"sport-{module}.mjs"
            status, headers, body = request_local(prefix + name)
            assert status == 200
            assert body == (studio.WEB / name).read_bytes()
            assert b"Content-Type: text/javascript; charset=utf-8" in headers
