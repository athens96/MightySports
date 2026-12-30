from pathlib import Path

import numpy as np
import pytest

from courts import weights
from courts.detector import decode_basketball, decode_tennis, prepare_image


def test_basketball_preserves_bgr_scale_and_keeps_player_ball_and_referee_distinct():
    image = np.full((360, 960, 3), (13, 24, 35), np.uint8)
    blob, scale, offset = prepare_image(image, "basketball")
    assert blob.shape == (1, 3, 640, 640)
    assert np.allclose(blob[0, :, 0, 0], [13, 24, 35])
    assert np.allclose(blob[0, :, -1, 0], 114)
    assert offset == (0, 0)
    rows = np.zeros((6, 15), float)
    rows[:, :5] = [
        [120, 120, 40, 100, 0.9],
        [121, 120, 40, 100, 0.8],
        [120, 120, 10, 10, 0.87],
        [280, 110, 30, 60, 0.91],
        [480, 116, 65, 10, 0.86],
        [150, 150, 20, 15, 0.1],
    ]
    rows[np.arange(6), np.array([3, 4, 0, 8, 9, 3]) + 5] = 0.95
    detections = decode_basketball(rows, scale, offset, (960, 360))
    assert [d.kind for d in detections].count("person") == 1
    assert {d.kind for d in detections} == {"person", "referee", "ball", "rim"}
    ball = next(d for d in detections if d.kind == "ball")
    assert ball.center == pytest.approx([180, 180])
    assert ball.score == pytest.approx(0.87 * 0.95)


def test_tennis_rectangular_input_undoes_padding_and_rejects_impossible_boxes():
    frame = np.full((720, 1280, 3), (25, 64, 255), np.uint8)
    blob, scale, offset = prepare_image(frame, "tennis")
    assert blob.shape == (1, 3, 736, 1280)
    assert np.allclose(blob[0, :, 128, 128], [1, 64 / 255, 25 / 255])
    raw = np.array(
        [
            [80, 100, 8, 8, 0.8],
            [81, 100, 8, 8, 0.7],
            [32, 40, 130, 50, 0.9],
            [240, -6, 8, 9, 0.99],
            [70, np.nan, 5, 6, 0.89],
        ],
        dtype=np.float32,
    ).T
    rows = decode_tennis(raw, scale, offset, (1280, 720))
    assert len(rows) == 1
    assert rows[0].center == pytest.approx((80, 92))


def test_models_are_not_loaded_from_unverified_or_partial_files(tmp_path):
    for sport, spec in weights.MODELS.items():
        (tmp_path / spec.name).write_bytes(b"partial model")
        assert weights.installed(sport, tmp_path) is None
    assert weights.installed("tennis", Path("/missing-court-models")) is None
    with pytest.raises(ValueError):
        weights.installed("../other", tmp_path)
