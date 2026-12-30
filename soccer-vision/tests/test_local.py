"""Request/response tests with memory buffers. They use no listening sockets."""

import json
import shutil
import subprocess
from io import BytesIO
from types import SimpleNamespace
from urllib.parse import quote

import pytest

from app import ASSETS, WEB, Local, Review
from football.clips import selections
from football.jobs import Store


class Connection:
    def __init__(self, raw):
        self.raw = BytesIO(raw)
        self.out = BytesIO()

    def makefile(self, mode, *args):
        assert mode == "rb"
        return self.raw

    def sendall(self, payload):
        self.out.write(payload)

    def settimeout(self, seconds):
        pass


@pytest.fixture
def call(tmp_path):
    server = SimpleNamespace(
        server_port=8789,
        store=Store(tmp_path),
        review=Review(WEB / "demo.json", WEB / "demo.mp4" if (WEB / "demo.mp4").is_file() else None),
    )

    def request(path, headers=None, method="GET", body=b""):
        lines = {"Host": "127.0.0.1:8789", "Content-Length": str(len(body)), **(headers or {})}
        board = "\r\n".join(f"{k}: {v}" for k, v in lines.items())
        conn = Connection(f"{method} {path} HTTP/1.1\r\n{board}\r\n\r\n".encode() + body)
        Local(conn, ("127.0.0.1", 45098), server)
        header, payload = conn.out.getvalue().split(b"\r\n\r\n", 1)
        return int(header.split()[1]), header, payload

    request.store = server.store
    return request


@pytest.mark.skipif(not (WEB / "kick.mp4").is_file(), reason="로컬 축구 영상이 필요한 검사")
def test_analyze_a_real_user_clip_pause_read_incrementally_and_reopen(call, tmp_path):
    needed = {"football", "players", "field", "ball11"}
    if not needed.issubset(json.loads(call("/api/catalog")[2])["models"]):
        pytest.skip("정밀 모드 모델을 설치하면 실제 업로드 시험을 진행합니다.")
    cfg = {
        "home": "갈라타사라이",
        "away": "아다나 데미르스포르",
        "mode": "detail",
        "shirts": True,
        "views": json.loads((WEB.parent / "examples/kick-landmarks.json").read_text()),
    }
    media = (WEB / "kick.mp4").read_bytes()
    request = {
        "X-Soccer-Local": "1",
        "X-Extension": ".mp4",
        "X-Options": quote(json.dumps(cfg, ensure_ascii=False)),
        "Content-Type": "application/octet-stream",
    }
    status, _, data = call("/api/analyze", request, "POST", media)
    assert status == 202
    key = json.loads(data)["id"]
    url = "/api/current/" + key
    try:
        assert json.loads(call(url + "/pause", request, "POST")[2])["phase"] == "paused"
        assert json.loads(call("/api/catalog")[2])["active"] == key
        first = json.loads(call(url + "?after=0")[2])
        assert first["phase"] == "paused" and first["id"] == key
        assert call("/api/analyze", request, "POST", b"abc")[0] == 400
    finally:
        call(url + "/resume", request, "POST")
        call.store.job.thread.join(120)
    frames = first["record"]["frames"]
    last = json.loads(call(url + f"?after={len(frames)}")[2])
    assert last["phase"] == "done" and last["total"] == 72, last.get("error")
    assert not list(tmp_path.glob("video-*"))
    catalog = json.loads(call("/api/catalog")[2])
    assert catalog["active"] is None and catalog["matches"][0]["id"] == key
    saved = json.loads(call("/api/records/" + key)[2])
    assert saved["frames"] == frames + last["record"]["frames"]
    assert saved["settings"]["home"] == cfg["home"]
    assert saved["settings"]["views"] == cfg["views"]
    assert saved["info"]["bytes"] == len(media)
    assert saved["projection"]["method"] == "landmarks"
    assert sum(bool(f.get("calibrated")) for f in saved["frames"]) > 25
    assert {row["no"] for row in saved["shirts"]} >= {"9", "77"}
    assert any(e["type"] == "shot" for e in saved["events"])
    assert not any(e["type"] == "goal" for e in saved["events"])


@pytest.mark.parametrize(
    "selection",
    [
        [],
        ["0-3"],
        [None],
        [[1]],
        [[True, 2]],
        [[0, 2, 5]],
        [[0, "3"]],
        [[-1, 1]],
        [[3, 2]],
        [[2, 2]],
        [[0, 301]],
        [[0, 160], [170, 320]],
        [[1, 2]] * 121,
        [[0, float("nan")]],
        [[0, 28801]],
    ],
)
def test_bad_clip_limit(selection):
    with pytest.raises(ValueError):
        selections(json.dumps(selection))


@pytest.mark.parametrize(
    "source", ["/etc/passwd", "file://film", ".webm", "../../file.mp4", "none?x", "/demo.mp4"]
)
def test_reel_rejects_paths_and_missing_data(call, source):
    data = b"{}"
    headers = {"X-Soccer-Local": "1", "X-Intervals": "[[0,0.1]]", "X-Source": source, "X-Record-Bytes": "2"}
    assert call("/api/reel", headers, "POST", data)[0] == 400
    assert call("/api/reel", method="POST", body=data)[0] == 403


@pytest.mark.parametrize(("header", "option"), [("X-Flat", "--flat"), ("X-Follow", "--follow")])
def test_reel_request_is_ephemeral_and_cannot_supply_command_arguments(
    call, tmp_path, monkeypatch, header, option
):
    def mock(args, disconnected):
        assert args[-5:] == ["--clip", "0.00000000-0.08000000", "--video", str(WEB / "demo.mp4"), option]
        assert len(list(tmp_path.glob("reel-*/record.json"))) == 1
        assert not disconnected()
        raise RuntimeError("취소")

    monkeypatch.setattr("football.clips.render", mock)
    if not (WEB.parent / "node_modules/@napi-rs/canvas/package.json").exists() or not shutil.which("node"):
        pytest.skip("npm ci로 MP4 도구를 설치하세요.")
    headers = {
        "X-Soccer-Local": "1",
        "X-Intervals": "[[0,0.08]]",
        "X-Source": "demo",
        "X-Record-Bytes": "2",
        header: "1",
    }
    status, _, message = call("/api/reel", headers, "POST", b"{}")
    assert status == 400 and "취소" in json.loads(message)["error"]
    assert not list(tmp_path.glob("reel-*"))


@pytest.mark.parametrize("source", ["kick", "review", "none", ".mp4"])
def test_reel_real_render_against_local_media_and_coordinates(call, tmp_path, source):
    if source != "none" and not (WEB / ("demo.mp4" if source == "review" else "kick.mp4")).is_file():
        pytest.skip("로컬 축구 영상이 필요한 내보내기 검사")
    if not (WEB.parent / "node_modules/@napi-rs/canvas/package.json").exists() or not shutil.which("node"):
        pytest.skip("npm ci로 MP4 도구를 설치하세요.")
    data = (WEB / ("demo.json" if source == "review" else "kick.json")).read_bytes()
    headers = {
        "X-Soccer-Local": "1",
        "X-Intervals": "[[1.5,1.62],[2,2.04]]",
        "X-Source": source,
        "X-Record-Bytes": str(len(data)),
    }
    body = data + ((WEB / "kick.mp4").read_bytes() if source == ".mp4" else b"")
    status, header, mp4 = call("/api/reel", headers, "POST", body)
    assert status == 200 and b"video/mp4" in header and b"ftyp" in mp4[:32]
    assert not list(tmp_path.glob("reel-*"))
    streams = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-of",
                "json",
                "-show_entries",
                "stream=codec_name,width,height,nb_frames",
                "pipe:0",
            ],
            input=mp4,
        )
    )["streams"]
    assert streams == [{"codec_name": "h264", "width": 1600, "height": 864, "nb_frames": "4"}]


def test_all_studio_assets_and_public_example_sheet_available(call):
    for path, (_, media_type) in ASSETS.items():
        status, header, body = call(path, method="HEAD")
        if media_type.startswith("video/") and not (WEB / ASSETS[path][0]).is_file():
            assert status == 404
            continue
        assert status == 200 and media_type.encode() in header and not body, path
    assert json.loads(call("/demo-reference.json")[2])["score"] == [4, 0]
    assert json.loads(call("/api/catalog")[2])["review"]["video"] is (WEB / "demo.mp4").is_file()
    assert json.loads(call("/api/review/record.json")[2])["settings"]["home"] == "에버턴"


@pytest.mark.skipif(not (WEB / "demo.mp4").is_file(), reason="로컬 축구 영상이 필요한 검사")
def test_review_video_can_seek_and_limits_ranges(call):
    size = (WEB / "demo.mp4").stat().st_size
    for value, start, end in [("bytes=0-1", 0, 2), ("bytes=-4", size - 4, size), ("bytes=91-245", 91, 246)]:
        status, header, body = call("/api/review/video", {"Range": value})
        assert status == 206
        assert f"Content-Range: bytes {start}-{end - 1}/{size}".encode() in header
        assert b"Accept-Ranges: bytes" in header
        assert body == (WEB / "demo.mp4").read_bytes()[start:end]
    assert call("/api/review/video", {"Range": f"bytes={size}-"})[0] == 416


def test_local_page_navigation_allows_no_unrelated_origin_to_read_private_records(call):
    navigation = {"Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "cross-site"}
    assert call("/", navigation)[0] == 200
    assert call("/api/catalog", navigation)[0] == 403
    assert call("/api/catalog", {"Origin": "https://example.org"})[0] == 403
    assert call("/api/catalog", {"Host": "other.test:8789"})[0] == 403
    assert call("/api/analyze", method="POST")[0] == 403
    assert call("/api/analyze", headers={"X-Soccer-Local": "1"}, method="POST")[0] == 400
    assert call("/data/matches/any.json")[0] == 404
    assert call("/models/field.onnx")[0] == 404
    assert call("/api/current/invalid")[0] == 404


@pytest.mark.skipif(not (WEB / "kick.mp4").is_file(), reason="로컬 축구 영상이 필요한 검사")
def test_screen_adapter_real_football_frames_and_paused_gap(call, tmp_path):
    """Use real decoded footage re-encoded as the JPEGs sent by the sharing UI."""
    import time

    import cv2 as cv

    from football.media import decode, probe

    status = json.loads(call("/api/catalog")[2])
    if not status["poseModels"] or not {"field", "football", "ball11"} <= set(status["models"]):
        pytest.skip("공유 영상 검사에는 축구와 자세 모델이 필요합니다.")
    cfg = {
        "mode": "detail",
        "pose": "auto",
        "ocr": False,
        "home": "갈라타사라이",
        "away": "아다나 데미르스포르",
    }
    headers = {
        "X-Soccer-Local": "1",
        "X-Width": "1280",
        "X-Height": "720",
        "X-Options": quote(json.dumps(cfg)),
    }
    assert call("/api/screen", method="POST")[0] == 403
    assert call("/api/screen", {**headers, "X-Width": "1400"}, "POST")[0] == 400
    code, _, raw = call("/api/screen", headers, "POST")
    assert code == 202
    ident = json.loads(raw)["id"]
    base = "/api/current/" + ident + "/"
    assert json.loads(raw)["fps"] == 10
    assert call("/api/screen", headers, "POST")[0] == 400
    jpg = {**headers, "Content-Type": "image/jpeg"}
    assert call(base + "frame/0", jpg, "POST", b"bad")[0] == 400
    assert call(base + "heartbeat", headers, "POST")[0] == 200
    path = WEB / "kick.mp4"
    info = probe(path)
    job = call.store.job
    try:
        for i, (t, img) in enumerate(decode(path, info, 10, 0, 4.3)):
            assert abs(t - i / 10) < 0.001
            ok, data = cv.imencode(".jpg", img, [cv.IMWRITE_JPEG_QUALITY, 96])
            assert ok
            deadline = time.monotonic() + 60
            while len(job.live.queue) >= 6 and time.monotonic() < deadline:
                time.sleep(0.02)
            assert not job.live.expired
            result = call(base + "frame/" + str(i), jpg, "POST", data.tobytes())
            assert result[0] == 200 and json.loads(result[2])["accepted"]
        assert call(base + "pause", headers, "POST")[0] == 200
        assert not json.loads(call(base + "frame/43", jpg, "POST", data.tobytes())[2])["accepted"]
        assert call(base + "resume", headers, "POST")[0] == 200
        assert json.loads(call(base + "frame/47", jpg, "POST", data.tobytes())[2])["accepted"]
    finally:
        call(base + "stop", {**headers, "X-Last-Sample": "48"}, "POST")
        job.thread.join(90)
    assert job.phase == "done", job.error
    saved = json.loads(call("/api/records/" + ident)[2])
    assert saved["stream"] == {"input": "screen", "submitted": 44, "gaps": 5, "timeout": False}
    assert saved["info"]["duration"] == saved["settings"]["end"] == 4.9
    assert len(saved["frames"]) == 49
    assert [i for i, f in enumerate(saved["frames"]) if f["state"] == "gap"] == [43, 44, 45, 46, 48]
    assert all(x["owner"] is None and not x["b"] for x in saved["frames"][43:47])
    assert saved["models"]["pose"]["matched"] > 10
    assert not any(e["type"] == "goal" for e in saved["events"])
    assert any(e["type"] == "shot" for e in saved["events"])
    assert not job.live.queue and not list(tmp_path.glob("video-*"))
    assert call(base + "frame/49", jpg, "POST", data.tobytes())[0] == 400
