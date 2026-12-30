"""The court video reader uses a small-ball heat map, not a coloured jersey."""

import numpy as np
import pytest
from courts.detector import Box, Networks
from courts.geometry import Settings, Shot
from courts.session import Session
from courts.tracking import BallTracker


def orange(x, y, strength=0.44, source="motion"):
    return Box("ball", (x - 5, y - 5, x + 5, y + 5), strength, source)


class CourtNet:
    def __init__(self):
        self.maps = []
        self.ball = [orange(355, 220, 0.74, "hoop")]

    def predict(self, key, image):
        if key == "basketball":
            return [Box("person", (300, 160, 338, 260), 0.88, "yolox")]
        return []

    def basketball_candidates(self, image, people, rims, mode):
        self.maps.append((image.shape, len(people), mode))
        return self.ball


def view():
    return np.full((400, 640, 3), (60, 121, 172), np.uint8)


def options(mode="auto"):
    return Settings.from_dict(
        {"sport": "basketball", "camera": "fixed", "mode": mode, "fps": 10}
    )


@pytest.mark.parametrize("mode", ["fast", "auto", "detail"])
def test_clip_and_capture_session_use_ball_pixels_and_never_accept_a_red_floor_alone(
    mode,
):
    net = CourtNet()
    session = Session(options(mode), net)
    session.color.observe = lambda *args: [orange(110, 278)]
    court = view()
    court[160:260, 300:338] = (220, 64, 22)
    court[292:298, :] = (240, 245, 230)
    first = session.step(court, 0)
    assert net.maps and net.maps[0][2] == mode
    assert first["ball"]["source"] == "hoop"
    assert abs(first["ball"]["u"] - 355 / 640) < 0.001
    net.ball = []
    assert session.step(court, 0.1)["ball"] is None
    assert session.step(court, 0.2)["contact"] is None


def test_one_weak_peak_cannot_create_a_new_track_but_can_follow_validated_motion():
    tracker = BallTracker(options())
    shot = Shot("unmapped", 1, None)
    late = orange(317, 212, 0.32, "hoop")
    assert tracker.update(view(), 0, shot, [late], []) is None
    confirmed = orange(311, 210, 0.72, "hoop")
    assert tracker.update(view(), 0.1, shot, [confirmed], []) is confirmed
    assert tracker.update(view(), 0.2, shot, [late], []) is late
    assert tracker.update(view(), 0.5, shot, [late], []) is None
    assert tracker.update(view(), 0.6, Shot("unmapped", 2, None), [late], []) is None


def test_local_model_is_versioned_and_returns_no_ball_on_a_flat_frame():
    model = Networks()
    assert model.basketball_candidates(view(), [], [], "auto") == []
    assert "hoop" in model.cache


def test_low_confidence_general_detector_alone_does_not_jump_to_the_other_basket():
    net = CourtNet()
    net.ball = []
    net.predict = lambda key, image: (
        [orange(117, 177, 0.14, "yolox")] if key == "basketball" else []
    )
    session = Session(options(), net)
    frame = view()
    frame[280:286] = (245, 245, 255)
    assert session.step(frame, 0)["ball"] is None
    net.predict = lambda key, image: (
        [orange(117, 177, 0.34, "yolox")] if key == "basketball" else []
    )
    assert session.step(frame, 0.05)["ball"] is None
    net.predict = lambda key, image: (
        [orange(117, 177, 0.67, "yolox")] if key == "basketball" else []
    )
    assert session.step(frame, 0.1)["ball"]["source"] == "yolox"


def test_a_weak_face_or_jersey_cannot_restart_a_lost_track_across_the_court():
    tracker = BallTracker(options())
    shot = Shot("unmapped", 1, None)
    first = orange(521, 152, 0.91, "hoop")
    assert tracker.update(view(), 0, shot, [first], []) is first
    for i in range(5):
        almost = orange(125 + i, 131 + i, 0.61, "hoop")
        assert tracker.update(view(), 0.76 + 0.067 * i, shot, [almost], []) is None
    received = orange(489, 175, 0.75, "hoop")
    assert tracker.update(view(), 1.13, shot, [received], []) is received
    weak = orange(471, 182, 0.59, "hoop")
    assert tracker.update(view(), 1.2, shot, [weak], []) is weak


def test_another_ball_already_on_the_sideline_does_not_get_the_next_pass():
    tracker = BallTracker(options())
    shot = Shot("play", 1, None)
    spare = orange(370, 184, 0.53, "hoop")
    for i in range(5):
        live = orange(200 + i * 11, 212, 0.95, "hoop")
        assert tracker.update(view(), 0.066 * i, shot, [live, spare], []) is live
    strong = orange(368, 183, 0.82, "hoop")
    assert tracker.update(view(), 0.512, shot, [strong], []) is None
    returned = orange(298, 212, 0.78, "hoop")
    assert tracker.update(view(), 0.55, shot, [returned, strong], []) is returned
    assert tracker.update(view(), 0.70, Shot("play", 2, None), [strong], []) is strong


def test_valid_delivery_can_still_reach_a_previously_distracting_mark():
    tracker = BallTracker(options())
    shot = Shot("unmapped", 1, None)
    for i in range(10):
        live = orange(210 + i * 10, 212, 0.86, "hoop")
        spare = orange(300, 214, 0.38, "hoop")
        assert tracker.update(view(), 0.066 * i, shot, [live, spare], []) is live


def test_recovery_after_faint_localisation_needs_the_same_evidence_as_a_restart():
    tracker = BallTracker(options())
    shot = Shot("play", 1, None)
    assert tracker.update(view(), 0, shot, [orange(151, 220, 0.8, "hoop")], [])
    assert tracker.update(view(), 0.24, shot, [orange(164, 220, 0.41, "hoop")], [])
    assert (
        tracker.update(view(), 0.39, shot, [orange(571, 224, 0.32, "yolox")], [])
        is None
    )


def test_followup_search_reads_pixels_only_after_a_recent_observation():
    class Local(CourtNet):
        def __init__(self):
            super().__init__()
            self.looked = []

        def basketball_focus(self, image, center, diameter):
            self.looked.append((center, diameter))
            # Return a peak only when there is actual contrast.
            if image[170, 301, 0] == 244:
                return [orange(362, 220, 0.15, "hoop")]
            return []

    net = Local()
    session = Session(options(), net)
    frame = view()
    frame[160:260, 300:338] = (220, 64, 22)
    frame[292:298, :] = (240, 245, 230)
    first = session.step(frame, 0)
    assert not net.looked and first["ball"]["u"] == pytest.approx(355 / 640, abs=0.0001)
    net.ball = []
    assert not session.step(frame, 0.066)["ball"]
    assert len(net.looked) == 1
    frame[170, 301, 0] = 244
    sample = session.step(frame, 0.133)
    assert len(net.looked) == 2
    assert sample["ball"]["u"] == pytest.approx(362 / 640, abs=0.0001)
    assert sample["ball"]["q"] == pytest.approx(0.15)
    assert not session.step(frame, 0.41)["ball"]
    assert len(net.looked) == 2


def test_focus_follows_camera_and_velocity_but_resets_on_cuts_and_stops():
    tracker = BallTracker(options())
    shot = Shot("unmapped", 1, None)
    assert tracker.basket_window(0.1, shot, []) is None
    for i in range(3):
        assert tracker.update(
            view(), 0.07 * i, shot, [orange(118 + i * 12, 150, 0.9, "hoop")], []
        )
    assert tracker.basket_window(0.21, Shot("unmapped", 2, None), []) is None
    assert tracker.basket_window(0.21, Shot("off", 1, None), []) is None
    assert tracker.basket_window(0.21, shot, [orange(154, 150, 0.8, "hoop")]) is None
    center, size = tracker.basket_window(0.21, shot, [])
    assert 145 < center[0] < 157 and center[1] == 150 and size == pytest.approx(10)
    step = np.array([[1.0, 0.0, 22.0], [0.0, 1.0, 13.0], [0.0, 0.0, 1.0]])
    panned = Shot("unmapped", 1, None, step=step)
    moved, _ = tracker.basket_window(0.21, panned, [])
    assert np.allclose(moved, center + [22, 13])
    tracker.update(view(), 0.22, Shot("off", 1, None), [], [])
    assert tracker.basket_window(0.26, shot, []) is None


def test_local_peak_is_a_measurement_but_not_contact_evidence():
    from courts.tracking import Seen, ball_contact

    p = Seen(
        Box("person", (123, 125, 177, 215), 0.93, "yolox"), None, None, 1, label="A1"
    )
    assert ball_contact([p], orange(150, 160, 0.75, "hoop"), options())
    assert not ball_contact([p], orange(150, 160, 0.14, "hoop"), options())
    net = Networks()
    assert net.basketball_focus(view(), np.array([335.0, 209.0]), 12) == []
