"""Guards for the optional offline detector training tools. No GPU or data checkout."""

import hashlib

import numpy as np
import pytest

from tools.court_training import basket_data as data


def test_train_partitions_use_explicit_names_and_full_official_clips():
    assert [len(data.CLIPS[view]) for view in ("side", "top")] == [11, 15]
    for view, names in data.CLIPS.items():
        assert len(set(names)) == len(names)
        assert all("_" + view + "_" in name for name in names)
    name = data.CLIPS["side"][0]
    approved = [("train", 0, 900, 900, 4, "abc")]
    assert data.training_row(name, approved) == (4, "abc")
    # A missing row, duplicate record or partial video must fail closed.
    for candidates in [
        [],
        approved * 2,
        [("test", 0, 900, 900, 4, "abc")],
        [("train", 1, 900, 900, 4, "abc")],
        [("train", 0, 800, 900, 4, "abc")],
    ]:
        with pytest.raises(ValueError):
            data.training_row(name, candidates)


def test_hash_check_rejects_same_size_corruption(tmp_path):
    source = tmp_path / "sample.mp4"
    source.write_bytes(b"good")
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    data.check(source, digest, 4)
    source.write_bytes(b"oops")
    with pytest.raises(ValueError):
        data.check(source, digest, 4)


def test_ball_target_distinguishes_player_only_patches():
    from io import BytesIO

    for ball in (None, (250.0, 188.0, 20.0, 19.0)):
        buf = BytesIO()
        rows = []
        data.brief(
            np.zeros((720, 1280, 3), np.uint8),
            ball,
            117,
            [[510.0, 80.0, 24.0, 180.0]],
            rows,
            buf,
            np.random.default_rng(17),
        )
        assert len(buf.getvalue()) == len(rows) * 224 * 224 * 3
        assert len(rows) == 2 + int(ball is not None)
        assert (rows[0][3] > 0) == (ball is not None)
        assert all(r[0] == 117 for r in rows)
