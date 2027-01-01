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


def sideline(right, extra_marks=True):
    # A camera facing the singles alley sees only one baseline and one service line.
    image = np.full((600, 1000, 3), (60, 97, 171), np.uint8)
    world = [(0, 1.37), (5.485, 1.37), (5.485, 9.6), (0, 9.6)]
    pixels = np.float32([(315, 181), (654, 181), (782, 401), (160, 401)])
    matrix = cv.getPerspectiveTransform(np.float32(world), pixels)
    for y in (1.37, 9.6):
        stroke(image, matrix, [(0, y), (10, y)])
    stroke(image, matrix, [(0, 0), (0, 10.97)])
    stroke(image, matrix, [(5.485, 1.37), (5.485, 9.6)])
    if extra_marks:
        for y in (0, 10.97):
            stroke(image, matrix, [(0, y), (10, y)])
        stroke(image, matrix, [(5.485, 5.485), (10, 5.485)])
    if right:
        image = cv.flip(image, 1)
        pixels[:, 0] = 999 - pixels[:, 0]
        world = [(23.77 - x, y) for x, y in world]
    return image, world, pixels


@pytest.mark.parametrize("right", [False, True])
def test_side_court_requires_the_alley_and_center_service_line(right):
    image, world, pixels = sideline(right)
    cam = automatic("tennis")
    verify(cam.update(image, 0), world, pixels, 0.55)
    assert cam.update(np.zeros_like(image), 0.04).plane is None
    assert cam.update(sideline(right, False)[0], 0.08).plane is None
    assert automatic("tennis").update(sideline(right, False)[0], 0).plane is None
    assert (
        CourtCamera(Settings.from_dict({"sport": "tennis"})).update(image, 0).plane
        is None
    )


def test_side_court_real_video_uses_marks_without_a_preset():
    video = WEB / "court-davis.mp4"
    if not video.is_file():
        pytest.skip("로컬 테니스 영상이 필요한 자동 보정 검사")
    cap = cv.VideoCapture(str(video))
    try:
        ok, image = cap.read()
        assert ok
        cam = automatic("tennis")
        first = cam.update(image, 0)
        manual = Settings.from_dict(
            json.loads(video.with_suffix(".json").read_text())["config"]
        )
        verify(first, manual.region, np.array(manual.anchors) * image.shape[1::-1], 0.6)
        assert first.plane.lens is not None
        assert cam.cfg.autoCourt and not cam.cfg.anchors
        reference = CourtCamera(manual)
        reference.update(image, 0)
        distances = []
        for i in range(1, 65):
            ok, image = cap.read()
            assert ok
            shot = cam.update(image, i / 30)
            other = reference.update(image, i / 30)
            assert shot.status == "play" and shot.scene == first.scene
            for x in (0, 5.485, 11.885, 18.285, 23.77):
                p = other.plane.pixel((x, 5.485))
                if p and 0 < p[0] < image.shape[1] and 0 < p[1] < image.shape[0]:
                    distances.append(
                        np.linalg.norm(np.array(shot.plane.field(p)) - [x, 5.485])
                    )
        assert len(distances) > 50 and np.median(distances) < 0.5
        assert cam.reject_auto_fit().plane is None
        assert cam.update(sideline(False, False)[0], 2.2).plane is None
    finally:
        cap.release()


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


def test_brief_occlusion_in_an_established_pan_does_not_relabel_an_official():
    from courts.detector import Box
    from courts.session import Session

    class Observations:
        inside = True

        def predict(self, name, frame):
            if name != "rtmo":
                return []
            bounds = (428, 155, 462, 275) if self.inside else (10, 10, 60, 75)
            return [Box("person", bounds, 0.9, "rtmo")]

    image = sideline(False)[0]
    noise = np.random.default_rng(42).integers(0, 17, size=image.shape, dtype=np.uint8)
    image = cv.add(image, noise)
    obs = Observations()
    cfg = Settings.from_dict({"sport": "tennis", "autoCourt": True, "mode": "fast"})
    session = Session(cfg, obs)
    first = session.step(image, 0)
    assert first["status"] == "play" and first["players"]
    obs.inside = False
    brief = session.step(image, 0.04)
    assert brief["scene"] == first["scene"] and brief["status"] == "play"
    assert not brief["players"]
    lost = session.step(image, 0.48)
    assert lost["scene"] != first["scene"] and lost["status"] == "unmapped"
    assert lost["players"][0]["x"] is None
    assert session.balls.pan is None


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


@pytest.mark.parametrize("right", [False, True])
def test_oblique_baseline_on_small_screen_keeps_the_correct_basket(right):
    image, world, pixels = basketball()
    # The baseline rises only one pixel for three pixels of horizontal run.
    target = np.float32([(299, 118), (187, 141), (253, 179), (375, 143)])
    frame = cv.warpPerspective(
        image,
        cv.getPerspectiveTransform(pixels, target),
        (480, 270),
        borderValue=(151, 195, 222),
    )
    if right:
        world = [(28 - x, y) for x, y in world]
    else:
        frame = cv.flip(frame, 1)
        target[:, 0] = 479 - target[:, 0]
    shot = automatic("basketball").update(frame, 0)
    verify(shot, world, target, 0.35)


@pytest.mark.parametrize("right", [False, True])
def test_only_a_short_crop_of_one_tennis_baseline_corner_is_supported(right):
    image, world, pixels = sideline(right)

    def crop(frame, amount):
        return frame[:, :-amount] if right else frame[:, amount:]

    if not right:
        pixels[:, 0] -= 180
    camera = automatic("tennis")
    first = camera.update(crop(image, 180), 0)
    verify(first, world, pixels, 0.4)
    assert first.plane.lens is not None
    # Seek past the reference. The missing T cannot be filled from history.
    lost = camera.update(crop(sideline(right, False)[0], 180), 4)
    assert lost.scene != first.scene and lost.plane is None
    assert camera.update(crop(image, 225), 8).plane is None


def multi_use_court(right=False, centre=True, curves=True):
    frame = np.full((480, 854, 3), (105, 167, 211), np.uint8)
    world = [(0, 0), (14, 0), (14, 15), (0, 15)]
    pixels = np.float32([(365, 210), (710, 245), (690, 462), (70, 335)])
    matrix = cv.getPerspectiveTransform(np.float32(world), pixels)
    # A second sport has a narrower rectangle and a line before halfway.
    for line in [[(0, 5.67), (6, 5.67), (6, 9.33), (0, 9.33)], [(10, 1), (10, 14)]]:
        stroke(frame, matrix, line, 1, (35, 42, 48))
    stroke(frame, matrix, world + [world[0]], 2)
    for y in (5.05, 9.95):
        stroke(frame, matrix, [(0, y), (5.8, y)], 2)
    # Leave the free-throw line missing, as when covered by a floor logo.
    if curves:
        for radius in (1.25, 6.75):
            angle = np.linspace(-1.3, 1.3, 100)
            stroke(
                frame,
                matrix,
                [(1.575 + radius * np.cos(t), 7.5 + radius * np.sin(t)) for t in angle],
                2,
            )
    if centre:
        stroke(
            frame,
            matrix,
            [
                (14 + 1.8 * np.cos(t), 7.5 + 1.8 * np.sin(t))
                for t in np.linspace(0, 2 * np.pi, 120)
            ],
            2,
        )
    if right:
        frame = cv.flip(frame, 1)
        world = [(28 - x, y) for x, y in world]
        pixels[:, 0] = frame.shape[1] - 1 - pixels[:, 0]
    return frame, world, pixels


def test_halfway_circle_and_arcs_reidentify_the_end_after_seek():
    camera = automatic("basketball")
    frame, world, pixels = multi_use_court()
    first = camera.update(frame, 0)
    verify(first, world, pixels, 0.55)
    frame, world, pixels = multi_use_court(right=True)
    other = camera.update(frame, 12)
    verify(other, world, pixels, 0.55)
    assert first.scene != other.scene
    noise = np.random.default_rng(86).integers(20, 190, frame.shape, dtype=np.uint8)
    cut = camera.update(noise, 12.1)
    assert cut.scene != other.scene and cut.plane is None


@pytest.mark.parametrize("centre, curves", [(False, True), (True, False)])
def test_extra_rectangles_do_not_substitute_for_independent_curves(centre, curves):
    frame, _, _ = multi_use_court(centre=centre, curves=curves)
    camera = automatic("basketball")
    for time in (0, 0.3, 0.6):
        assert camera.update(frame, time).plane is None


@pytest.mark.parametrize("mirror", [False, True])
@pytest.mark.parametrize("view", ["shallow", "cropped", "wide"])
def test_partial_tennis_backcourt_needs_an_alley_and_a_one_sided_t(view, mirror):
    # The low camera sees both families as shallow diagonals. The higher
    # camera loses the near service corner and most of the centre stripe.
    pixels = np.float32(
        {
            "shallow": [(370, 315), (150, 335), (626, 394), (800, 358)],
            "cropped": [(425, 292), (730, 292), (880, 426), (310, 416)],
            "wide": [(780, 290), (500, 275), (255, 335), (785, 392)],
        }[view]
    )
    world = np.float32([(0, 1.37), (5.485, 1.37), (5.485, 9.6), (0, 9.6)])
    matrix = cv.getPerspectiveTransform(world, pixels)

    def picture(omit=None):
        image = np.full((480, 854, 3), (78, 112, 140), np.uint8)
        for y in (1.37, 9.6) if omit == "alley" else (0, 1.37, 9.6, 10.97):
            stroke(image, matrix, [(0, y), (11, y)], 1)
        stroke(image, matrix, [(0, 0), (0, 10.97)], 13 if view == "wide" else 1)
        stroke(image, matrix, [(5.485, 1.37), (5.485, 9.6)], 1)
        if omit != "stem":
            start = 0 if omit == "cross" else 5.485
            stroke(image, matrix, [(start, 5.485), (11, 5.485)], 1)
        return cv.flip(image, 1) if mirror else image

    if mirror:
        pixels[:, 0] = 853 - pixels[:, 0]
    right = (view != "cropped") != mirror
    if right:
        world[:, 0] = 23.77 - world[:, 0]
    shot = automatic("tennis").update(picture(), 0)
    assert shot.reason == ("auto-rightBack" if right else "auto-leftBack")
    verify(shot, world, pixels, 0.5)
    for missing in ("alley", "stem", "cross"):
        assert automatic("tennis").update(picture(missing), 0).plane is None


def painted_lane(trapezoid, missing=None):
    image = np.full((480, 800, 3), (115, 155, 182), np.uint8)
    base, end, radius = (6, 3.6, 6.25) if trapezoid else (3.66, 3.66, 6.02)
    matrix = np.array(
        [[37.0, -48.0, 618.0], [-1.0, -1.7, 255.0], [-0.025, -0.043, 1.42]]
    )
    box = [
        (0, 7.5 - base / 2),
        (5.8, 7.5 - end / 2),
        (5.8, 7.5 + end / 2),
        (0, 7.5 + base / 2),
    ]
    pixels = cv.perspectiveTransform(np.float32([box]), matrix)[0]
    paint = (84, 124, 151) if missing == "color" else (112, 65, 109)
    cv.fillConvexPoly(image, np.round(pixels).astype(np.int32), paint)
    for line in [[(0, 15), (0, 0), (14, 0)], box[1:3]]:
        stroke(image, matrix, line, 2, (215, 220, 225))
    for name, x, r in [("three", 1.575, radius), ("circle", 5.8, 1.8)]:
        if missing != name:
            arc = [
                (x + r * np.cos(t), 7.5 + r * np.sin(t))
                for t in np.linspace(-1.56, 1.56, 90)
            ]
            stroke(image, matrix, arc, 1, (215, 220, 225))
    # Check the basket and wings as well as the fitted intersections.
    probes = box + [(1.575, 7.5), (6, 12), (7, 3)]
    return image, probes, cv.perspectiveTransform(np.float32([probes]), matrix)[0]


@pytest.mark.parametrize("trapezoid", [False, True])
@pytest.mark.parametrize("right", [False, True])
def test_painted_lane_needs_confirmation_and_keeps_basket(trapezoid, right):
    image, probes, pixels = painted_lane(trapezoid)
    if right:
        image = cv.flip(image, 1)
        pixels[:, 0] = image.shape[1] - 1 - pixels[:, 0]
        probes = [(28 - x, y) for x, y in probes]
    camera = automatic("basketball")
    assert camera.update(image, 0).plane is None
    verify(camera.update(image, 0.3), probes, pixels, 0.45)
    assert camera.update(cv.flip(image, 1), 0.6).plane is None


@pytest.mark.parametrize("missing", ["three", "circle", "color"])
def test_painted_lane_rejects_missing_evidence(missing):
    image, _, _ = painted_lane(False, missing)
    camera = automatic("basketball")
    for t in (0, 0.3):
        assert camera.update(image, t).plane is None
