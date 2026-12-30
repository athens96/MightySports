"""No screen/OTT access. Use in-memory JPEGs with known input time slots."""

from io import BytesIO

import numpy as np
import pytest
from PIL import Image

from football.analysis import Pipeline, settings
from football.jobs import Store
from football.live import MAX_BYTES, ScreenFeed


def jpeg(width=320, height=180, c=(23, 140, 42)):
    out = BytesIO()
    Image.new("RGB", (width, height), c).save(out, format="JPEG", quality=96)
    return out.getvalue()


def test_monotone_capture_and_missing_samples_are_gaps():
    feed = ScreenFeed(320, 180, 6)
    with feed:
        assert feed.push(0, jpeg())
        assert not feed.push(0, jpeg())
        feed.signal("pause")
        assert not feed.push(1, jpeg())
        feed.signal("resume")
        assert feed.push(3, jpeg())
        assert not feed.push(2, jpeg())
        feed.heartbeat()
        feed.signal("stop", 5)
        result = list(feed)
    assert len(result) == 6
    assert [row[0] for row in result] == [0, 0.1667, 0.3333, 0.5, 0.6667, 0.8333]
    assert [i for i, row in enumerate(result) if row[1] is not None] == [0, 3]
    np.testing.assert_allclose(result[0][1][4, 4], [42, 140, 23], atol=2)
    assert feed.stats() == {"input": "screen", "submitted": 2, "gaps": 4, "timeout": False}
    with pytest.raises(ValueError):
        feed.push(6, jpeg())
    with pytest.raises(ValueError):
        feed.heartbeat()


def test_slow_inference_releases_old_images_without_compressing_time():
    feed = ScreenFeed(320, 180, 4)
    for i in range(22):
        feed.push(i, jpeg())
    assert len(feed.queue) == 8
    feed.signal("stop")
    frames = list(feed)
    assert feed.lost == 14
    assert frames[13][1] is None and frames[14][1] is not None
    assert frames[-1][0] == 5.25
    assert not feed.queue


def test_only_a_valid_bounded_jpeg_is_accepted():
    with pytest.raises(ValueError):
        ScreenFeed(1, 96, 6)
    with pytest.raises(ValueError):
        ScreenFeed(1282, 720, 6)
    feed = ScreenFeed(320, 180, 6)
    for index, blob in [
        (0, b""),
        (0, b"x" * (MAX_BYTES + 1)),
        (0, jpeg(324, 180)),
        (0, b"not-a-jpeg"),
        (-1, jpeg()),
        (1.5, jpeg()),
        (10000, jpeg()),
    ]:
        with pytest.raises(ValueError):
            feed.push(index, blob)
    assert not feed.queue
    feed.signal("stop")
    assert not list(feed)


def test_disconnect_terminates_and_preserves_partial_results():
    now = [0]
    feed = ScreenFeed(320, 180, 6, clock=lambda: now[0])
    feed.push(0, jpeg())
    now[0] = 46
    assert len(list(feed)) == 1
    assert feed.expired and feed.closed
    feed = ScreenFeed(320, 180, 6)
    with feed:
        feed.push(0, jpeg())
    assert not feed.queue


def test_stream_gap_is_a_break_for_motion_and_tracking():
    pipeline = Pipeline(settings({"ocr": False}, 20), None)
    pipeline.game.recent.append({"t": 0.0})
    first = pipeline.gap(0.2)
    assert first["state"] == "gap" and not first["p"] and not first["b"] and first["owner"] is None
    assert not pipeline.game.recent
    assert first["scene"] == pipeline.gap(0.3)["scene"]
    assert pipeline.observe(0.4, np.zeros((180, 320, 3), np.uint8))["state"] == "black"
    assert pipeline.gap(0.5)["scene"] > first["scene"]


def test_screen_has_no_file_offsets_or_manual_landmark_settings(tmp_path):
    store = Store(tmp_path)
    for key in ["start", "end", "skip", "views"]:
        with pytest.raises(ValueError):
            store.screen(320, 180, {key: 2})
    assert store.job is None
