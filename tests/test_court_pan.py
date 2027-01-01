"""Project a known court through a turning camera. No footage or weights needed."""

import cv2 as cv
import numpy as np
import pytest

from courts.detector import Box
from courts.geometry import CourtCamera, Settings
from courts.tracking import BallTracker


def shot():
    # 1000px wide pinhole, looking down from four metres at the near baseline.
    K = np.array([[1050, 0, 500], [0, 1050, 300], [0, 0, 1.0]])
    pitch = np.arctan2(4, 11)
    cs, sn = np.cos(pitch), np.sin(pitch)
    R = np.array([[1.0, 0.0, 0.0], [0.0, sn, -cs], [0.0, -cs, -sn]])
    centre = np.array([3.0, 18.0, 4.0])

    def image(x, y, yaw=0):
        turn = cv.Rodrigues(np.array([0.0, yaw, 0.0]))[0]
        x, y, z = K @ turn @ R @ (np.array([x, y, 0]) - centre)
        return (x / z, y / z)

    anchors = [
        (np.array(image(x, y)) / [1000, 600]).tolist()
        for x, y in [(0, 1.37), (5.485, 1.37), (5.485, 9.6), (0, 9.6)]
    ]
    settings = Settings.from_dict(
        {
            "sport": "tennis",
            "view": "leftBack",
            "camera": "pan",
            "fps": 25,
            "anchors": anchors,
        }
    )
    base = np.full((600, 1000, 3), 125, np.uint8)
    rng = np.random.default_rng(5678)
    for x, y in rng.integers([10, 20], [990, 580], size=(1400, 2)):
        cv.circle(
            base,
            (int(x), int(y)),
            int(rng.integers(1, 6)),
            (int(rng.integers(160, 256)),) * 3,
            -1,
        )

    def pan(yaw):
        turn = cv.Rodrigues(np.array([0.0, yaw, 0.0]))[0]
        return cv.warpPerspective(
            base, K @ turn @ np.linalg.inv(K), (1000, 600), borderValue=(125, 125, 125)
        )

    return CourtCamera(settings), image, pan


def test_follow_a_pan_in_rays_without_stretching_the_baseline():
    cam, pixel, pan = shot()
    before = cam.update(pan(0.0), 0)
    assert before.plane
    for i in range(1, 15):
        yaw = -0.023 * i
        sample = cam.update(pan(yaw), i / 25)
        assert sample.scene == before.scene
        assert sample.status == "play"
        for point in [(5.0, 4.0), (6.0, 8.0)]:
            expected = pixel(*point, yaw)
            assert sample.plane.field(expected) == pytest.approx(point, abs=0.18)
            assert sample.plane.pixel(point) == pytest.approx(expected, abs=4.0)


def test_panoramic_relock_preserves_cut_boundary_and_rejects_unrelated_frame():
    cam, pixel, pan = shot()
    base = pan(0.0)
    cam.update(base, 0)
    shifted = cam.update(pan(-0.025), 0.04)
    assert cam.update(np.zeros_like(base), 0.08).plane is None
    noise = np.random.default_rng(8).integers(0, 255, base.shape, dtype=np.uint8)
    assert cam.update(noise, 0.12).plane is None
    locked = cam.update(base, 0.16)
    assert locked.scene != shifted.scene
    assert locked.plane.field(pixel(2, 6)) == pytest.approx((2, 6), abs=0.12)


def test_repeated_frame_before_a_fast_sweep_is_not_a_camera_change():
    cam, pixel, pan = shot()
    base = pan(0.0)
    first = cam.update(base, 0)
    assert cam.update(base, 0.04).scene == first.scene
    update = cam.update(pan(-0.142), 0.08)
    assert update.status == "play"
    assert update.scene == first.scene
    assert update.plane.field(pixel(3, 7, -0.142)) == pytest.approx((3, 7), abs=0.15)


@pytest.mark.parametrize("source", ["tennis", "racket"])
def test_pan_ball_rejects_stationary_advertising_and_keeps_moving_serve(source):
    cam, pixel, pan = shot()
    balls = BallTracker(cam.cfg)
    for i in range(9):
        yaw = -0.025 * i
        pic = pan(yaw)
        frame = cam.update(pic, i / 25)
        x, y = pixel(5.1, 4, yaw)
        advert = Box("ball", (x - 3, y - 3, x + 3, y + 3), 0.57, "tennis")
        cv.circle(pic, (round(x), round(y)), 4, (16, 230, 226), -1)
        u, v = pixel(2.65 + i * 0.63, 8, yaw)
        serve = Box(
            "ball",
            (u - 3, v - 3, u + 3, v + 3),
            0.71 if i < 4 else 0.31,
            source if i < 4 else "motion",
        )
        cv.circle(pic, (round(u), round(v)), 3, (32, 235, 228), -1)
        reflection = Box("ball", (u + 117, v + 12, u + 123, v + 18), 0.413, "motion")
        cv.circle(pic, (round(u + 120), round(v + 15)), 3, (248, 248, 248), -1)
        selected = balls.update(pic, i / 25, frame, [advert, reflection, serve], [])
        assert selected is serve
    # Never present an extrapolated ball as the next measurement.
    assert balls.update(pic, 0.36, frame, [advert, reflection], []) is None


def test_camera_pan_does_not_turn_a_stationary_mark_into_a_rally():
    cam, pixel, pan = shot()
    tracker = BallTracker(cam.cfg)
    for i in range(8):
        yaw = 0.016 * i
        pic = pan(yaw)
        frame = cam.update(pic, i / 25)
        x, y = pixel(1, 4, yaw)
        cv.circle(pic, (round(x), round(y)), 4, (43, 232, 225), -1)
        stationary = Box("ball", (x - 4, y - 4, x + 4, y + 4), 0.55, "tennis")
        q = tracker.update(pic, i / 25, frame, [stationary], [])
        if i >= 2:
            assert q is None


def test_pan_needs_a_real_ball_signal_before_accepting_a_bleached_moving_patch():
    from types import SimpleNamespace

    cam, pixel, pan = shot()
    tracker = BallTracker(cam.cfg)
    for i in range(5):
        pic = pan(0.01 * i)
        frame = cam.update(pic, i / 25)
        x, y = pixel(1 + i * 0.21, 4, 0.01 * i)
        reflection = Box("ball", (x - 3, y - 3, x + 3, y + 3), 0.405, "motion")
        cv.circle(pic, (round(x), round(y)), 4, (255, 255, 255), -1)
        torso = Box("person", (x + 22, y - 67, x + 60, y + 72), 0.86, "rtmo")
        candidate = tracker.update(
            pic, i / 25, frame, [reflection], [SimpleNamespace(box=torso)]
        )
        assert candidate is None


def test_height_aware_display_ray_meets_the_original_camera_floor_projection():
    from courts.session import _ball

    cam, pixel, pan = shot()
    frame = cam.update(pan(0.0), 0)
    x, y = pixel(5.0, 6.0)
    found = Box("ball", (x - 3, y - 3, x + 3, y + 3), 0.84, "tennis")
    b = _ball(found, frame.plane, 1000, 600)
    assert b["projection"] == "floor-ray"
    eye = np.array(b["ray"][:3])
    a = np.array(b["ray"][3:])
    assert np.linalg.norm(a) == pytest.approx(1, abs=0.00001)
    assert eye[2] > 0 and a[2] < 0
    assert eye - eye[2] / a[2] * a == pytest.approx([b["x"], b["y"], 0.0], abs=0.005)
    assert "ray" not in _ball(found, None, 1000, 600)


def test_pan_rejects_an_abrupt_vertical_jump_between_two_real_samples():
    cam, pixel, pan = shot()
    tracker = BallTracker(cam.cfg)
    for i in range(6):
        pic = pan(0.0)
        frame = cam.update(pic, i / 25)
        x, y = pixel(2.1 + i * 0.31, 5.1)
        if i == 4:
            # A bright sign roughly 2 metres above the expected track.
            y -= 154
        cv.circle(pic, (round(x), round(y)), 4, (43, 232, 225), -1)
        box = Box("ball", (x - 3, y - 3, x + 3, y + 3), 0.88, "racket")
        assert frame.plane.airborne(box.center, 6)
        seen = tracker.update(pic, i / 25, frame, [box], [])
        if i == 4:
            assert seen is None
        else:
            assert seen is box


def test_temporal_contrast_recovers_a_tiny_pale_ball_even_during_camera_motion():
    # A tiny moving spot overlaps an advert. Its colour alone is inconclusive.
    cam, pixel, pan = shot()
    tracker = BallTracker(cam.cfg)
    for i in range(8):
        yaw = -0.021 * i
        pic = pan(yaw)
        frame = cam.update(pic, i / 30)
        x, y = pixel(2.0 + 0.34 * i, 4.0, yaw)
        sign = pixel(4.04, 4.0, yaw)
        cv.circle(pic, tuple(map(round, sign)), 5, (30, 249, 243), -1)
        if i <= 5:
            cv.circle(pic, (round(x), round(y)), 3, (208, 239, 235), -1)
        found = Box("ball", (x - 3, y - 3, x + 3, y + 3), 0.87, "racket")
        result = tracker.update(pic, i / 30, frame, [found] if i < 3 else [], [])
        if i < 3:
            assert result is found
        elif i <= 5:
            assert result is not None
            assert result.source == "motion"
            assert result.center == pytest.approx((x, y), abs=1.5)
        else:
            assert result is None


def test_weak_upper_body_patch_cannot_drag_the_track_after_a_stroke():
    from types import SimpleNamespace

    cam, pixel, pan = shot()
    tracker = BallTracker(cam.cfg)
    for i in range(5):
        pic = pan(0)
        frame = cam.update(pic, i / 30)
        x, y = pixel(2 + i * 0.26, 5.0)
        cv.circle(pic, (round(x), round(y)), 4, (47, 228, 220), -1)
        box = Box(
            "ball", (x - 3, y - 3, x + 3, y + 3), 0.82 if i < 3 else 0.35, "racket"
        )
        players = (
            [
                SimpleNamespace(
                    box=Box("person", (x - 30, y - 13, x + 30, y + 134), 0.96, "rtmo")
                )
            ]
            if i >= 3
            else []
        )
        observed = tracker.update(pic, i / 30, frame, [box], players)
        assert observed is (box if i < 3 else None)


def test_short_sampling_gap_preserves_track_through_large_rigid_turns():
    cam, pixel, pan = shot()
    before = cam.update(pan(0.0), 0)
    for i, yaw in enumerate((-0.314, -0.028, -0.36, -0.045), start=1):
        s = cam.update(pan(yaw), i / 6)
        assert s.status == "play"
        assert s.scene == before.scene
        assert s.step is not None
        assert s.plane.field(pixel(6.0, 6.0, yaw)) == pytest.approx(
            (6.0, 6.0), abs=0.14
        )


def test_fast_camera_relock_still_splits_on_graphics_zoom_and_long_gap():
    cam, pixel, pan = shot()
    base = pan(0)
    s = cam.update(base, 0)
    pic = pan(-0.32)
    changed = np.random.default_rng(5).integers(0, 255, pic.shape, dtype=np.uint8)
    # A recognisable sliver of court in a highlights layout is insufficient.
    changed[:80] = pic[:80]
    assert cam.update(changed, 0.16).status == "cut"
    zoom = cv.resize(base[130:470, 160:840], (1000, 600))
    assert cam.update(zoom, 0.32).status == "cut"
    returned = cam.update(pic, 0.51)
    assert returned.status == "play"
    assert returned.scene != s.scene
    assert returned.step is None
    assert returned.plane.field(pixel(6, 7, -0.32)) == pytest.approx((6, 7), abs=0.16)
    final = cam.update(base, 1.64)
    assert final.status == "play"
    assert final.scene != returned.scene
    assert final.step is None


def _painted_backcourt():
    _, pixel, pan = shot()
    # Keep trackable texture even when all the paint is obscured.
    background = (pan(0) * 0.7 - 80).astype(np.uint8)
    frame = background.copy()

    def line(a, b):
        cv.line(
            frame, tuple(np.int32(pixel(*a))), tuple(np.int32(pixel(*b))), (255,) * 3, 4
        )

    for y in (0, 1.37, 9.6, 10.97):
        line((0, y), (10, y))
    line((5.485, 5.485), (10, 5.485))
    line((0, 0), (0, 10.97))
    line((5.485, 1.37), (5.485, 9.6))
    return frame, background


def test_auto_pan_preserves_screen_detection_until_paint_returns():
    from courts.session import Session

    class Observations:
        def predict(self, name, image):
            if name == "rtmo":
                return [Box("person", (90, 155, 132, 275), 0.96, "rtmo")]
            return []

    cfg = Settings.from_dict({"sport": "tennis", "autoCourt": True, "mode": "fast"})
    session = Session(cfg, Observations())
    frame, background = _painted_backcourt()
    first = session.step(frame, 0)
    assert first["reason"] == "auto-leftBack"
    assert first["players"][0]["x"] < 0 and first["ball"] is None
    brief = session.step(background, 0.04)
    assert brief["scene"] == first["scene"] and brief["status"] == "play"
    for t in (0.32, 0.64):
        lost = session.step(background, t)
        assert lost["status"] == "unmapped" and lost["scene"] != first["scene"]
        person = lost["players"][0]
        assert person["x"] is None and person["y"] is None
        assert (person["u"], person["v"]) == pytest.approx((0.111, 0.4583))
    recovered = session.step(frame, 0.96)
    assert recovered["scene"] != lost["scene"]
    assert recovered["players"][0]["x"] == pytest.approx(first["players"][0]["x"])


@pytest.mark.parametrize("right", [False, True])
def test_auto_pan_leaving_the_court_drops_mapping_immediately(monkeypatch, right):
    from courts.pan import Lens

    frame, _ = _painted_backcourt()
    if right:
        frame = cv.flip(frame, 1)
    cam = CourtCamera(Settings.from_dict({"sport": "tennis", "autoCourt": True}))
    first = cam.update(frame, 0)
    assert first.reason == ("auto-rightBack" if right else "auto-leftBack")
    # Simulate a reliable background match turning past the baseline, even
    # with bright unrelated strokes in the new picture.
    rotation = cv.Rodrigues(np.array([0.0, -1.1 if right else 1.1, 0.0]))[0]
    monkeypatch.setattr(Lens, "align", lambda *args: rotation)
    lost = cam.update(frame, 0.04)
    assert lost.status == "unmapped" and lost.scene != first.scene
    assert lost.plane is None and cam.side_cfg is None
