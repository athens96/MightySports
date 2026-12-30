"""Model setup must work without a network in a shared installation."""

import hashlib
import io
import zipfile

import pytest

from tools import weights


def remote(monkeypatch, parts):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        for name, content in parts.items():
            z.writestr(name, content)
    monkeypatch.setattr(weights, "urlopen", lambda *a, **kw: io.BytesIO(buffer.getvalue()))


def test_shared_pose_never_requests_duplicate(monkeypatch, tmp_path):
    import football.pose

    monkeypatch.setattr(football.pose, "available", lambda: {"rtmo": tmp_path, "movenet": tmp_path})
    monkeypatch.setattr(weights, "fetch", lambda *a, **kw: pytest.fail("shared model downloaded twice"))
    weights.prepare_pose()


def test_archive_extracts_only_verified_model(monkeypatch, tmp_path):
    target = tmp_path / "model.onnx"
    remote(monkeypatch, {"folder/../a.onnx": b"verified", "side.txt": b"extra"})
    weights.fetch("a", "https://example.test", hashlib.sha256(b"verified").hexdigest(), target, zipped=True)
    assert target.read_bytes() == b"verified"
    assert list(tmp_path.iterdir()) == [target]


@pytest.mark.parametrize("parts", [{"model.onnx": b"corrupt"}, {"a.onnx": b"ok", "b.onnx": b"other"}, {}])
def test_unexpected_archive_preserves_existing_file(monkeypatch, tmp_path, parts):
    target = tmp_path / "model.onnx"
    target.write_bytes(b"old")
    remote(monkeypatch, parts)
    with pytest.raises(ValueError):
        weights.fetch("a", "https://example.test", hashlib.sha256(b"ok").hexdigest(), target, zipped=True)
    assert target.read_bytes() == b"old"
    assert list(tmp_path.iterdir()) == [target]
