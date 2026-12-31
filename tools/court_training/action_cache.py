"""Content identities for independently produced action evaluation clips."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def signature(value):
    raw = json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def write(path, value, *, create=False):
    # Scoring and other --part workers may be reading the same directory.
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        try:
            json.dump(
                value, out, allow_nan=False, indent=1 if path.suffix == ".txt" else None
            )
            out.close()
            if create:
                # A competing worker might have finished the manifest first.
                # Read and compare its settings instead of replacing them.
                try:
                    os.link(tmp, path)
                except FileExistsError:
                    pass
            else:
                tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def manifest(folder, dataset, settings=None):
    path = folder / "manifest.json"
    if not path.exists():
        if settings is None or (any(folder.glob("*.json")) and not path.exists()):
            raise ValueError(
                "평가 설정이 없습니다. 새 출력 폴더에서 replay를 실행하세요."
            )
        write(
            path, {"version": 1, "dataset": dataset, "settings": settings}, create=True
        )
    saved = json.loads(path.read_text(encoding="utf-8"))
    if not (
        isinstance(saved, dict)
        and saved.get("version") == 1
        and saved.get("dataset") == dataset
        and isinstance(saved.get("settings"), dict)
        and isinstance(saved["settings"].get("models"), dict)
        and (settings is None or signature(saved["settings"]) == signature(settings))
    ):
        raise ValueError(
            "원본, 정답, 설정 또는 모델이 바뀌었습니다. 새 출력 폴더에서 replay를 실행하세요."
        )
    return saved


def save_clip(path, run, record, seen):
    data = {"record": record, "seen": seen}
    write(path, {**data, "signature": signature([run, path.stem, data])})


def load_clip(path, run):
    if not path.is_file():
        raise ValueError(
            f"{path.stem} 평가 기록이 없습니다. 남은 구간의 replay를 완료하세요."
        )
    doc = json.loads(path.read_text(encoding="utf-8"))
    tag = doc.pop("signature", None) if isinstance(doc, dict) else None
    if not tag or tag != signature([run, path.stem, doc]):
        raise ValueError(
            f"{path.stem} 평가 기록이 손상되었거나 다른 실행에서 만들어졌습니다."
        )
    record, seen = doc["record"], doc["seen"]
    frames = record["frames"]
    settings = run["settings"]
    if not (
        frames
        and record["sport"] == run["dataset"]["sport"]
        and record["fps"] == settings["fps"]
        and record["config"] == settings["config"][path.stem]
        and not record["edits"]
        and set(seen) == set(settings["models"])
        and all(len(values) == len(frames) for values in seen.values())
        and all("swing" not in f and "release" not in f for f in frames)
    ):
        raise ValueError(f"{path.stem}의 표본, 분석 설정 또는 후보 모델을 확인하세요.")
    return doc
