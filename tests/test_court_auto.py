"""Practical broadcast layouts and a deliberately misleading rectangle."""

import json
from pathlib import Path

import cv2 as cv
import numpy as np
import pytest

from courts.geometry import CourtCamera, Settings

WEB = Path(__file__).parents[1] / "web"


def automatic(sport):
    return CourtCamera(
        Settings.from_dict({"sport": sport, "autoCourt": True, "anchors": []})
    )


def stroke(img, matrix, points, thick=3, tone=(245, 245, 245)):
    xy = cv.perspectiveTransform(np.float32([points]), matrix)[0]
    cv.polylines(img, [np.int32(np.round(xy))], False, tone, thick, cv.LINE_AA)


def tennis():
    img = np.full((450, 800, 3), (116, 83, 38), np.uint8)
    ground = [(0, 0), (23.77, 0), (23.77, 10.97), (0, 10.97)]
    pixels = [(111, 372), (244, 91), (550, 94), (697, 378)]
    m = cv.getPerspectiveTransform(np.float32(ground), np.float32(pixels))
    for y in (0, 1.37, 9.6, 10.97):
        stroke(img, m, [(0, y), (23.77, y)])
    for x in (0, 23.77):
        stroke(img, m, [(x, 0), (x, 10.97)])
    for x in (5.485, 18.285):
        stroke(img, m, [(x, 1.37), (x, 9.6)])
    stroke(img, m, [(5.485, 5.485), (18.285, 5.485)])
    stroke(img, m, [(11.885, -0.8), (11.885, 11.77)], 6, (33, 35, 33))
    return img, ground, pixels


def basketball(right=False):
    img = np.full((450, 800, 3), (151, 195, 222), np.uint8)
    ground = [(0, 0), (14, 0), (14, 15), (0, 15)]
    pixels = [(191, 80), (685, 119), (779, 411), (-199, 449)]
    m = cv.getPerspectiveTransform(np.float32(ground), np.float32(pixels))
    box = [(0, 5.05), (5.8, 5.05), (5.8, 9.95), (0, 9.95)]
    key = cv.perspectiveTransform(np.float32([box]), m)[0]
    cv.fillConvexPoly(img, np.int32(key), (104, 62, 34))
    for line in [
        ground + [ground[0]],
        box + [box[0]],
        [
            (1.575 + 6.75 * np.cos(x), 7.5 + 6.75 * np.sin(x))
            for x in np.linspace(-1.36, 1.36, 90)
        ],
        [
            (5.8 + 1.8 * np.cos(x), 7.5 + 1.8 * np.sin(x))
            for x in np.linspace(-1.57, 1.57, 70)
        ],
    ]:
        stroke(img, m, line, 2, (38, 41, 39))
    if right:
        img = cv.flip(img, 1)
        box = [(28 - x, y) for x, y in box]
        key[:, 0] = 799 - key[:, 0]
    return img, box, key


def verify(shot, world, pixels, tolerance):
    assert shot.status == "play" and shot.reason.startswith("auto")
    assert 0 < shot.quality <= 1
    errors = [
        np.linalg.norm(np.array(shot.plane.field(p)) - q) for p, q in zip(pixels, world)
    ]
    assert max(errors) < tolerance, errors


def test_automatic_registration_needs_independent_line_evidence():
    for sport in ("tennis", "basketball"):
        image = np.full((450, 800, 3), (80, 106, 147), np.uint8)
        cv.rectangle(image, (75, 105), (702, 381), (251, 251, 251), 3)
        cv.putText(
            image, "12 : 08", (300, 232), cv.FONT_HERSHEY_SIMPLEX, 1.3, (0, 0, 0), 2
        )
        shot = automatic(sport).update(image, 0)
        assert shot.status == "unmapped" and shot.plane is None
        with pytest.raises(ValueError):
            Settings.from_dict({"sport": sport, "autoCourt": "yes"})
        with pytest.raises(ValueError):
            Settings.from_dict(
                {
                    "sport": sport,
                    "autoCourt": True,
                    "anchors": [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
                }
            )


def test_tennis_auto_tracking_relocks_after_blackout_without_reusing_old_points():
    img, ground, pixels = tennis()
    camera = automatic("tennis")
    a = camera.update(img, 0)
    verify(a, ground, pixels, 0.53)
    step = np.float32([[1, 0, -10], [0, 1, 6]])
    b = camera.update(cv.warpAffine(img, step, (800, 450)), 0.1)
    verify(b, ground, np.array(pixels) + [-10, 6], 0.55)
    assert b.scene == a.scene
    off = camera.update(np.zeros_like(img), 0.2)
    assert off.status == "off" and off.plane is None
    c = camera.update(
        np.full_like(img, 35)
        + np.random.default_rng(42).integers(0, 91, img.shape, dtype=np.uint8),
        0.3,
    )
    assert c.status == "unmapped" and c.plane is None
    d = camera.update(img, 0.4)
    verify(d, ground, pixels, 0.53)
    assert d.scene != b.scene


@pytest.mark.parametrize("name", ["teamtrack", "overview"])
def test_full_basketball_real_video_never_reads_manual_corners(name):
    if not (WEB / f"court-{name}.mp4").is_file():
        pytest.skip("로컬 농구 영상이 필요한 자동 보정 검사")
    reader = cv.VideoCapture(str(WEB / f"court-{name}.mp4"))
    try:
        ok, img = reader.read()
        assert ok
    finally:
        reader.release()
    img = cv.resize(img, (1280, 720), interpolation=cv.INTER_AREA)
    shot = automatic("basketball").update(img, 0)
    # The packaged clip's manual calibration is used for scoring only.
    manual = json.loads((WEB / f"court-{name}.json").read_text())["config"]["anchors"]
    verify(
        shot, [(0, 0), (28, 0), (28, 15), (0, 15)], np.array(manual) * [1280, 720], 1.05
    )


@pytest.mark.parametrize("right", [False, True])
def test_halfcourt_with_one_baseline_uses_the_paint_and_backcourt_lines(right):
    img, world, pixels = basketball(right)
    shot = automatic("basketball").update(img, 0)
    verify(shot, world, pixels, 0.75)


def test_saved_explicit_screen_mode_does_not_manufacture_a_ground_plane():
    for sport, pic in [("basketball", basketball()[0]), ("tennis", tennis()[0])]:
        camera = CourtCamera(
            Settings.from_dict({"sport": sport, "anchors": [], "autoCourt": False})
        )
        assert camera.update(pic, 0).status == "unmapped"


def test_marginal_lines_need_a_second_agreeing_picture_and_expire(monkeypatch):
    from courts import autocourt

    image = basketball()[0]
    m = autocourt.detect(image, "basketball").matrix
    weak = autocourt.Fit(m, 0.56, "left")
    opposite = autocourt.Fit(
        np.array([[1, 0, 180], [0, 1, 0], [0, 0, 1]]) @ m, 0.56, "left"
    )
    answers = iter([weak, opposite, opposite, None, None, None])
    monkeypatch.setattr(autocourt, "detect", lambda *args: next(answers))
    camera = automatic("basketball")
    assert camera.update(image, 0).status == "unmapped"
    assert camera.update(image, 0.31).status == "unmapped"
    locked = camera.update(image, 0.62)
    assert locked.status == "play"
    assert camera.update(image, 0.98).scene == locked.scene
    assert camera.update(image, 1.43).status == "play"
    assert camera.update(image, 1.84).status == "play"
    lost = camera.update(image, 2.31)
    assert lost.status == "unmapped" and lost.scene != locked.scene


def test_zoom_to_stands_is_not_a_court_even_with_parallel_railings():
    rng = np.random.default_rng(738)
    top = rng.integers(40, 186, (176, 800, 3), np.uint8)
    img = np.full((450, 800, 3), (37, 82, 190), np.uint8)
    img[:176] = top
    for y in range(70, 220, 30):
        cv.line(img, (21, y), (744, y + 4), (244, 239, 238), 2)
    for x in range(85, 753, 81):
        cv.line(img, (x, 50), (x, 210), (244, 239, 238), 2)
    for sport in ("basketball", "tennis"):
        camera = automatic(sport)
        for t in [0, 0.3, 0.61]:
            assert camera.update(img, t).status == "unmapped"


def test_fast_pan_maintains_screen_identity_but_a_camera_cut_resets():
    rng = np.random.default_rng(497)
    image = cv.resize(rng.integers(45, 212, (123, 250, 3), np.uint8), (960, 450))
    camera = automatic("basketball")
    first = camera.update(image[:, :800], 0)
    second = camera.update(image[:, 112:912], 0.14)
    assert first.status == second.status == "unmapped"
    assert first.scene == second.scene and second.step is not None
    xy = cv.perspectiveTransform(np.float32([[[425, 211]]]), second.step)[0, 0]
    assert np.linalg.norm(xy - [313, 211]) < 3
    other = camera.update(cv.flip(image[:, :800], 1), 0.28)
    assert other.step is None and other.scene != second.scene


def test_contradictory_auto_fit_does_not_hide_detected_players(monkeypatch):
    from courts import autocourt
    from courts.detector import Box
    from courts.session import Session

    class Observations:
        def predict(self, name, frame):
            if name == "basketball":
                return [Box("person", (252, 125, 304, 249), 0.91, "yolox")]
            return []

    image = basketball()[0]
    shifted = np.array([[44.0, 0.0, 710.0], [0.0, 18.0, 386.0], [0.0, 0.0, 1.0]])
    monkeypatch.setattr(
        autocourt, "detect", lambda *args: autocourt.Fit(shifted, 0.89, "right")
    )
    cfg = Settings.from_dict({"sport": "basketball", "mode": "fast", "autoCourt": True})
    s = Session(cfg, Observations())
    row = s.step(image, 0)
    assert row["status"] == "unmapped"
    assert len(row["players"]) == 1
    player = row["players"][0]
    assert player["x"] is None and player["y"] is None
    assert player["u"] == pytest.approx(278 / 800, abs=0.001)
    assert s.camera.auto.fit is None
