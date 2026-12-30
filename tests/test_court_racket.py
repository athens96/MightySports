"""The tennis detector sees the same past frames in uploads and screen capture."""

import cv2 as cv
import numpy as np
import pytest

from courts.detector import Box, Networks
from courts.geometry import Settings, Shot
from courts.session import Registry, Session


def screen(value=130):
    return np.full((360, 640, 3), value, np.uint8)


def active(scene=0):
    return Shot("unmapped", scene, None)


def tennis():
    return Settings.from_dict({"sport": "tennis", "camera": "follow", "mode": "auto"})


def test_past_is_per_match_and_never_crosses_cut_interval_or_shape():
    from courts.racket import Window

    a, b = Window(), Window()

    def state(window, t, n, shot=None):
        current, prev, old = window.update(screen(n), t, shot or active(), "auto")
        assert current.ndim == 3
        return tuple(int(x.min()) for x in (current, prev, old))

    assert state(a, 0.0, 1) == (1, 1, 1)
    assert state(a, 0.05, 2) == (2, 1, 1)
    assert state(a, 0.1, 3) == (3, 2, 1)
    assert state(b, 0.1, 4) == (4, 4, 4)
    assert state(a, 0.15, 5, active(2)) == (5, 5, 5)
    assert state(a, 1.0, 7, active(2)) == (7, 7, 7)
    assert a.update(screen(8), 1.05, Shot("cut", 2, None), "auto") is None
    assert state(a, 1.09, 9, active(2)) == (9, 9, 9)
    assert state(a, 1.08, 10, active(2)) == (10, 10, 10)
    p, prev, old = a.update(screen(12)[:300], 1.12, active(2), "auto")
    assert prev.min() == old.min() == 12
    assert prev.shape == old.shape == p.shape[:2]


def test_heatmap_subcell_coordinates_and_false_distant_peaks():
    from courts.racket import peaks

    class Fake:
        def run(self, names, feed):
            a = feed["image"]
            assert a.shape == (1, 5, 360, 640) and a.dtype == np.float32
            assert a[0, :, 0, 0] == pytest.approx(
                [1.0, 0.003921568, -1.0, -1.0, 1.0], abs=1e-6
            )
            out = np.zeros((1, 3, 90, 160), np.float32)
            out[:, 0, :, :] = -12
            out[0, :, 11, 30] = [4, 0.25, -0.25]
            out[0, :, 11, 29] = [3, 0.5, -0.5]
            out[0, :, 65, 101] = [-7, 0, 0]
            return [out]

    [item] = peaks(
        Fake(),
        (screen([255, 128, 0]), screen(0)[:, :, 0], screen(255)[:, :, 0]),
        (1280, 720),
    )
    x, y, q = item
    assert x == pytest.approx(246)
    assert y == pytest.approx(90)
    assert 0.98 < q < 0.99


def test_screen_and_video_reader_surface_a_real_temporal_detection_without_reusing_it():
    class Net:
        def predict(self, key, image):
            return []

        def racket_candidates(self, window, size):
            assert size == (640, 360)
            self.observed = True
            if window[0].min() == 140:
                return [Box("ball", (187, 117, 193, 123), 0.88, "racket")]
            return []

    nets = Net()
    reader = Session(tennis(), nets)
    pic = screen(140)
    pic[130:142] = 201
    f = reader.step(pic, 0.0)
    assert f["ball"] and nets.observed
    assert f["ball"]["source"] == "racket" and f["ball"]["u"] == pytest.approx(
        190 / 640, abs=0.0001
    )
    assert f["ball"]["x"] is None
    assert reader.step(pic + 1, 0.05)["ball"] is None


def spot(u, v, q, source="racket"):
    return Box("ball", (u - 4, v - 4, u + 4, v + 4), q, source)


def test_rally_uses_only_measured_peaks_and_rejects_a_brighter_advert_across_the_screen():
    from courts.racket import Rally

    path = Rally()

    def follow(i, *peaks):
        return path.update(i * 0.04, active(1), peaks, (1920, 1080))

    assert follow(0, spot(520, 510, 0.42)) is None
    for i in range(1, 5):
        found = spot(520 + 16 * i, 510 - i * 5, 0.74)
        assert follow(i, found) is found
    ad = spot(1810, 214, 0.91)
    soft = spot(600, 485, 0.24)
    assert follow(5, ad, soft) is soft
    assert follow(6, ad) is None
    assert follow(7) is None
    next_ball = spot(648, 474, 0.6)
    assert follow(8, next_ball, ad) is next_ball
    assert path.update(0.36, active(2), [ad], (1920, 1080)) is ad


def test_rally_filters_repeated_stationary_dots_but_allows_a_real_direction_change():
    from courts.racket import Rally

    path = Rally()

    def play(i, *peaks):
        return path.update(i * 0.04, active(), peaks, (1280, 720))

    signal = spot(262, 337, 0.66)
    for i in range(10):
        b = spot(650 - i * 18, 341, 0.86)
        assert play(i, b, signal) is b
    for i in range(10, 17):
        assert play(i, signal) is None
    b = spot(973, 218, 0.78)
    assert play(17, signal, b) is b
    for i in range(18, 24):
        b = spot(973 + (20 - abs(i - 20)) * 16 - 18 * 16, 218 + i, 0.77)
        assert play(i, signal, b) is b


def test_steady_pan_moves_the_background_filter_with_the_registered_camera():
    from courts.racket import Rally

    path = Rally()
    for i in range(22):
        shift = Shot(
            "unmapped", 1, None, np.array([[1, 0, 12], [0, 1, -3], [0, 0, 1.0]])
        )
        sign = spot(82 + 12 * i, 336 - 3 * i, 0.61)
        visible = i < 10
        ball = spot(468 + 25 * i, 340, 0.8)
        b = path.update(i / 25, shift, [sign, ball] if visible else [sign], (1280, 720))
        assert b is (ball if visible else None)


def test_weight_and_empty_video_leave_no_usable_temporal_peak():
    from courts.racket import Window, installed

    assert installed()
    window = Window().update(screen((81, 119, 194)), 0, active(), "auto")
    spots = Networks().racket_candidates(window, (640, 360))
    assert spots is not None and not [p for p in spots if p.score > 0.52]


def test_auto_reader_prefers_local_temporal_pixels_but_keeps_legacy_detector_fallback():
    class Detector:
        legacy = 0

        def racket_candidates(self, window, size):
            return self.candidates

        def predict(self, key, frame):
            if key == "tennis":
                self.legacy += 1
                return [spot(501, 144, 0.94, "tennis")]
            return []

    frame = screen(135)
    frame[241:269] = 29
    net = Detector()
    reader = Session(tennis(), net)
    for i in range(5):
        net.candidates = [spot(235 + i * 7, 145, 0.76 if i < 4 else 0.33)]
        observed = reader.step(frame, i * 0.05)
        assert observed["ball"]["source"] == "racket"
        assert observed["ball"]["u"] == pytest.approx((235 + i * 7) / 640, abs=0.0001)
    assert not net.legacy
    net.candidates = []
    assert reader.step(frame, 0.25)["ball"] is None
    net.candidates = None
    fallback = Session(tennis(), net)
    assert fallback.step(frame, 0.0)["ball"]["source"] == "tennis"
    assert net.legacy == 1


def test_sustained_moving_signal_releases_a_false_track_without_a_teleport():
    from courts.racket import Rally

    r = Rally()

    def step(i, *rows):
        return r.update(i * 0.04, active(), rows, (1920, 1080))

    for i in range(7):
        ball = spot(396 - i * 13, 830 + i * 16, 0.75)
        assert step(i, ball) is ball
    # A moving shoe misleads the detector on the first sample at impact.
    wrong = spot(310, 960, 0.71)
    assert step(7, wrong) is wrong
    # Two independent, high-confidence measurements of the outgoing ball.
    recovered = clear = None
    for i in range(8, 13):
        shoe = spot(310 + 6 * (i - 7), 960 - 3 * (i - 7), 0.57)
        ball = spot(666 + 20 * (i - 8), 424 - 21 * (i - 8), 0.82)
        seen = step(i, shoe, ball)
        if seen is ball:
            recovered = i
            break
        if seen is None:
            clear = i
    assert recovered and recovered <= 11
    assert clear == recovered - 1


def test_slow_capture_reads_recent_court_images_but_never_counts_them_as_detections():
    class Detector:
        def __init__(self):
            self.views = []

        def predict(self, key, frame):
            return []

        def racket_candidates(self, window, size):
            current, prev, older = window
            self.views.append(
                tuple(
                    round(float(im[30:70, 10:70].mean()))
                    for im in (current, prev, older)
                )
            )
            if self.views[-1] == (133, 132, 131):
                return [spot(275, 165, 0.86)]
            return []

    def frame(level):
        pic = screen(level)
        pic[155:185] = 225
        # Give the camera a stable view with features it can register.
        for y in range(80, 335, 40):
            for x in range(30, 630, 48):
                pic[y : y + 7, x : x + 7] = 40
        return pic

    def jpg(*levels):
        return cv.imencode(".jpg", np.vstack([frame(n) for n in levels]))[1].tobytes()

    nets = Detector()
    sessions = Registry(nets)
    key = sessions.start(tennis())
    sessions.sample(key, 0.0, jpg(125))
    sample = sessions.sample(key, 0.25, jpg(133), history=jpg(132, 131))
    assert nets.views == [(125, 125, 125), (133, 132, 131)]
    assert sample["t"] == 0.25 and sample["ball"]["u"] == pytest.approx(
        275 / 640, abs=0.0001
    )
    assert sessions.items[key][0].count == 2
    assert sessions.sample(key, 0.50, jpg(134), history=jpg(33, 30))["ball"] is None
    assert nets.views[-1] == (134, 134, 134)
    # Same pixels but a new scene must not inherit an older model window.
    sessions.sample(key, 0.66, cv.imencode(".jpg", screen(0))[1].tobytes())
    sessions.sample(key, 0.95, jpg(133), history=jpg(132, 131))
    assert nets.views[-1] == (133, 133, 133)


def test_invalid_motion_strip_cannot_advance_the_analysis_clock():
    class Net:
        def predict(self, key, frame):
            return []

        def racket_candidates(self, window, size):
            return []

    sessions = Registry(Net())
    still = cv.imencode(".jpg", screen(130))[1].tobytes()
    strip = cv.imencode(".jpg", np.vstack([screen(130), screen(130)]))[1].tobytes()
    for sport in ["tennis", "basketball"]:
        key = sessions.start(Settings.from_dict({"sport": sport, "mode": "auto"}))
        for wrong in (b"bad", still, b"") if sport == "tennis" else (strip,):
            with pytest.raises(ValueError):
                sessions.sample(key, 0.5, still, history=wrong)
            assert sessions.items[key][0].count == 0
        assert sessions.sample(key, 0.5, still)["t"] == 0.5


def test_slow_rally_does_not_keep_rediscovering_a_stationary_scoreboard_dot():
    from courts.racket import Rally

    rally = Rally()
    size = 960, 540
    fixed = spot(102, 389, 0.81)
    for i in range(3):
        rally.update(i * 0.2, active(), [fixed], size)
    assert rally.update(0.6, active(), [fixed], size) is None
    moving = spot(272, 353, 0.75)
    assert rally.update(0.8, active(), [moving, fixed], size) is moving
    assert rally.update(1.0, active(2), [fixed], size) is fixed
    assert rally.update(2.2, active(2), [fixed], size) is fixed


def test_live_tennis_requires_local_motion_for_a_tentative_candidate():
    from courts.racket import Rally

    def check(previous, older, score=0.66):
        peak = spot(132, 102, score)
        win = (screen(135), screen(135)[:, :, 0], screen(135)[:, :, 0])
        win[0][202:207, 263:268] = 182
        win[1][202:207, 263:268] = previous
        win[2][202:207, 263:268] = older
        # Unrelated movement elsewhere does not confirm a score graphic.
        win[1][120:131, 103:114] = 224
        return Rally().update(0.4, active(), [peak], (320, 180), capture=win)

    assert check(181, 177) is None
    assert check(182, 142) is not None  # The stream repeated one picture.
    assert check(123, 119) is not None
    assert check(182, 181, 0.85) is not None  # High-confidence toss apex.
