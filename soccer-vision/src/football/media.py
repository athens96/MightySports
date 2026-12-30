"""Read a regular local video at evenly spaced presentation times. Never use its audio."""

from __future__ import annotations

import json
import shutil
import subprocess
from contextlib import closing
from pathlib import Path

import numpy as np

ALLOWED = {".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi", ".ts", ".mpg", ".mpeg"}
FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg"


def receive(read, size, path):
    with path.open("xb") as f:
        while size:
            block = read(min(size, 1024 * 1024))
            if not block:
                raise ValueError("파일이 전부 전달되지 않았습니다.")
            f.write(block)
            size -= len(block)


def local_source(path: Path):
    path = path.resolve()
    if path.suffix.lower() not in ALLOWED or not path.is_file():
        raise ValueError("지원하는 로컬 동영상 파일을 선택하세요.")
    return ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", str(path)]


def number(x):
    try:
        f = float(x)
        if 0 <= f < 10**7:
            return f
    except (ValueError, TypeError):
        pass
    return 0


def probe(path: Path):
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        raise RuntimeError("FFmpeg와 ffprobe를 설치한 뒤 다시 시작하세요.")
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "V:0",
        "-show_entries",
        "stream=width,height,duration,codec_name,avg_frame_rate:stream_side_data=rotation:format=duration",
        "-of",
        "json",
        *local_source(path),
    ]
    try:
        data = json.loads(subprocess.check_output(cmd, stderr=subprocess.PIPE, timeout=25))
        stream = data["streams"][0]
        w, h = int(stream["width"]), int(stream["height"])
        duration = number(stream.get("duration")) or number(data.get("format", {}).get("duration"))
        if any(abs(i.get("rotation", 0)) in (90, 270) for i in stream.get("side_data_list", ())):
            w, h = h, w
    except (KeyError, ValueError, IndexError, subprocess.SubprocessError) as exc:
        raise ValueError(
            "영상 정보를 읽을 수 없습니다. 파일이 손상되었거나 지원하지 않는 형식입니다."
        ) from exc
    if not 1 <= duration <= 8 * 3600 or min(w, h) < 96 or max(w, h) > 8192:
        raise ValueError("1초~8시간, 가로·세로 96~8192픽셀의 영상을 사용하세요.")
    scale = min(1, 1280 / w, 800 / h)
    width, height = [2 * round(z * scale / 2) for z in (w, h)]
    return {
        "width": w,
        "height": h,
        "duration": round(duration, 3),
        "sampleWidth": width,
        "sampleHeight": height,
        "codec": stream.get("codec_name"),
    }


def decode(path: Path, info: dict, fps: int, start: float, end: float):
    """Each timestamp is relative to the original media, even when analysing a subclip."""
    w, h = info["sampleWidth"], info["sampleHeight"]
    length = end - start
    # Keep the last decoded image before the requested time. Seeking directly
    # to a non-frame boundary otherwise promotes the next image to frame zero.
    lead = min(1.0, start)
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-threads",
        "3",
        "-ss",
        f"{start - lead:.6f}",
        *local_source(path),
        "-t",
        f"{length:.6f}",
        "-an",
        "-sn",
        "-dn",
        "-map",
        "0:V:0",
        "-vf",
        f"settb=AVTB,setpts=PTS-{lead:.6f}/TB,fps={fps}:start_time=0:round=up,scale={w}:{h}:flags=bicubic",
        "-pix_fmt",
        "bgr24",
        "-threads",
        "2",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    size = w * h * 3
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=size * 2) as p:
        try:
            n = 0
            with closing(p.stdout):
                while raw := p.stdout.read(size):
                    if len(raw) != size:
                        raise RuntimeError("영상 프레임이 도중에 잘렸습니다.")
                    if n / fps < length:
                        yield round(start + n / fps, 4), np.frombuffer(raw, np.uint8).reshape(h, w, 3)
                    n += 1
            if p.wait() or not n or n / fps < length - max(1.2, 2 / fps):
                raise RuntimeError(
                    f"영상을 끝까지 읽지 못했습니다. {start + n / fps:.1f}초 부근의 원본을 확인하세요."
                )
        finally:
            if p.poll() is None:
                p.kill()
