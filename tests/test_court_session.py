"""Frame contract shared by local file analysis and the loopback desk."""

import json

import cv2 as cv
import numpy as np
import pytest

from courts.detector import Box
from courts.geometry import Settings
from courts.session import Registry, Session, analyse_clip, decode_frame


def settings(**kw):
    d = {
        "sport": "basketball",
        "anchors": [[0.1, 0.09], [0.9, 0.09], [0.9, 0.94], [0.1, 0.94]],
        "camera": "fixed",
        "fps": 5,
        "colors": ["#14589e", "#d82244"],
        "mode": "fast",
    }
    d.update(kw)
    return Settings.from_dict(d)


class FakeNetworks:
    def __init__(self):
        self.keys = []

    def predict(self, key, image):
        self.keys.append(key)
        if key == "basketball":
            return [
                Box("person", (200, 110, 221, 164), 0.84, "yolox", action="handle"),
                Box("ball", (216, 135, 223, 142), 0.69, "yolox"),
                Box("rim", (40, 92, 62, 99), 0.81, "yolox"),
            ]
        if key == "rtmo":
            return [Box("person", (200, 110, 221, 164), 0.9, "rtmo")]
        if key == "tennis":
            return [Box("ball", (234, 136, 237, 139), 0.7, "tennis")]
        return []


def image():
    f = np.full((360, 640, 3), (88, 164, 190), np.uint8)
    cv.line(f, (40, 20), (593, 277), (255, 255, 255), 4)
    cv.rectangle(f, (200, 110), (221, 164), (158, 88, 20), -1)
    return f


def test_session_only_reports_measured_screen_and_plane_and_no_stale_ball_on_cut():
    net = FakeNetworks()
    s = Session(settings(), net)
    a = s.step(image(), 0.2)
    assert a["status"] == "play"
    assert len(a["players"]) == 1
    assert 0 < a["players"][0]["x"] < 14 and a["players"][0]["side"] == "A"
    assert a["contact"]["id"] == a["players"][0]["id"]
    assert a["ball"]["projection"] == "floor-ray"
    assert a["ball"]["source"] == "yolox"
    assert a["rims"][0]["u"] == pytest.approx(51 / 640, abs=0.001)
    assert s.step(np.zeros_like(image()), 0.4)["players"] == []
    assert s.step(np.zeros_like(image()), 0.6)["ball"] is None
    again = s.step(image(), 0.8)
    assert (
        again["scene"] != a["scene"]
        and again["players"][0]["id"] != a["players"][0]["id"]
    )
    assert len(net.keys) == 2
    json.dumps(again, allow_nan=False)


def test_tennis_uses_distinct_person_and_ball_models_with_common_clock():
    net = FakeNetworks()
    s = Session(settings(sport="tennis", mode="auto", colors=[]), net)
    r = s.step(image(), 0)
    assert "rtmo" in net.keys and "tennis" in net.keys
    assert len(r["players"]) == 1 and r["players"][0]["side"] == "A"
    assert r["ball"]["source"] == "tennis" and not r["rims"]
    with pytest.raises(ValueError):
        s.step(image(), 0)


def test_no_anchors_means_no_projected_world_position_even_with_confident_detections():
    s = Session(settings(anchors=[]), FakeNetworks())
    a = s.step(image(), 1)
    assert (
        a["status"] == "unmapped"
        and a["players"][0]["x"] is None
        and a["ball"]["x"] is None
    )
    assert 0 < a["ball"]["u"] < 1


def test_corrupt_web_frame_is_rejected_before_inference():
    assert decode_frame(cv.imencode(".jpg", image())[1].tobytes()).shape == (
        360,
        640,
        3,
    )
    for data in (
        b"xyz",
        b"",
        cv.imencode(".png", image())[1].tobytes(),
        cv.imencode(".jpg", image()[:9])[1].tobytes(),
    ):
        with pytest.raises(ValueError):
            decode_frame(data)


def test_registry_is_bounded_and_never_shares_state_across_sessions():
    now = [0.0]
    reg = Registry(FakeNetworks(), limit=2, ttl=15, clock=lambda: now[0])
    a = reg.start(settings())
    b = reg.start(settings())
    assert a != b
    with pytest.raises(RuntimeError):
        reg.start(settings())
    blob = cv.imencode(".jpg", image())[1].tobytes()
    assert reg.sample(a, 5, blob)["t"] == 5 and reg.sample(b, 0, blob)["t"] == 0
    reg.end(a)
    with pytest.raises(KeyError):
        reg.sample(a, 6, blob)
    now[0] += 19
    with pytest.raises(KeyError):
        reg.sample(b, 1, blob)


def test_clip_clock_and_team_labels_are_local_and_no_frames_are_fabricated(tmp_path):
    path = tmp_path / "short.avi"
    writer = cv.VideoWriter(str(path), cv.VideoWriter_fourcc(*"MJPG"), 10, (640, 360))
    assert writer.isOpened()
    for _ in range(18):
        writer.write(image())
    writer.release()
    rec = analyse_clip(
        path, settings(), start=0.3, end=1.1, nets=FakeNetworks(), teams=["Blue", "Red"]
    )
    assert rec["format"] == "sports-vision.court" and rec["version"] == 1
    assert rec["sport"] == "basketball" and rec["teams"] == ["Blue", "Red"]
    assert [f["t"] for f in rec["frames"]] == pytest.approx([0.3, 0.5, 0.7, 0.9])
    assert rec["config"]["fps"] == 5
    assert str(tmp_path) not in json.dumps(rec)
    with pytest.raises(ValueError):
        analyse_clip(path, settings(), start=1.8, end=3, nets=FakeNetworks())


def test_wide_tennis_view_gives_small_players_a_court_aligned_crop():
    from courts.geometry import Geometry
    from courts.session import get_observations

    class Recording:
        def __init__(self):
            self.sizes = []

        def predict(self, key, image):
            if key == "rtmo":
                self.sizes.append(image.shape[:2])
            return []

    pic = np.zeros((1080, 1920, 3), np.uint8)
    cfg = settings(
        sport="tennis",
        mode="auto",
        colors=[],
        anchors=[[0.18, 0.5], [0.83, 0.5], [0.88, 0.63], [0.1, 0.63]],
    )
    net = Recording()
    get_observations(net, pic, cfg, Geometry(cfg, 1920, 1080))
    assert len(net.sizes) >= 2
    assert max(h for h, w in net.sizes) < 900 and max(w for h, w in net.sizes) < 1600


def test_camera_reference_is_separate_from_sport_observations_and_cannot_reseed_a_match():
    nets = FakeNetworks()
    reg = Registry(nets)
    key = reg.start(settings())
    data = cv.imencode(".jpg", image())[1].tobytes()
    bad = cv.imencode(".jpg", np.zeros_like(image()))[1].tobytes()
    with pytest.raises(ValueError):
        reg.reference(key, bad)
    assert reg.reference(key, data) == {"ready": True}
    s = reg.items[key][0]
    assert not nets.keys and s.camera.t is None and not s.count
    with pytest.raises(ValueError):
        reg.reference(key, data)
    cut = cv.imencode(
        ".jpg", np.random.default_rng(2).integers(0, 255, image().shape, np.uint8)
    )[1].tobytes()
    assert reg.sample(key, 0, cut)["status"] == "cut"
    assert not nets.keys
    assert reg.sample(key, 0.2, data)["status"] == "play"
    with pytest.raises(ValueError):
        reg.reference(key, data)
    assert s.count == 2 and s.camera.t == 0.2


@pytest.mark.parametrize(
    "start,stop", [(0, None), (0.48, 1.18), (1.12, 1.43), (1.72, 1.89)]
)
def test_clip_uses_presentation_time_and_corrects_approximate_variable_rate_seeks(
    monkeypatch, tmp_path, start, stop
):
    times = [i / 25 for i in range(50) if i >= 25 or i % 2 == 0]
    source = tmp_path / "variable.mp4"
    source.write_bytes(b"fixture")

    class VariableReader:
        idx = 0

        def get(self, key):
            if key == cv.CAP_PROP_POS_MSEC:
                return times[self.idx - 1] * 1000
            return {cv.CAP_PROP_FPS: 19, cv.CAP_PROP_FRAME_COUNT: 38}[key]

        def isOpened(self):
            return True

        def set(self, key, idx):
            self.idx = round(idx)
            return True

        def grab(self):
            self.idx += 1
            return self.idx <= len(times)

        def retrieve(self):
            return True, image()

        def release(self):
            pass

    monkeypatch.setattr(cv, "VideoCapture", lambda _: VariableReader())
    rec = analyse_clip(
        source, settings(fps=60), start=start, end=stop, nets=FakeNetworks()
    )
    assert [f["t"] for f in rec["frames"]] == pytest.approx(
        [t for t in times if start <= t < (stop or 2)]
    )
    assert rec["duration"] == pytest.approx(stop or 2)


def test_detail_pan_zoomed_into_a_single_half_sees_both_edges_and_merges_overlap():
    from courts.session import get_observations

    class Window:
        def tennis_view(self):
            return 0, 177, 1280, 720, 92.0

        def distant_end(self):
            return None

    class Detector:
        def predict(self, key, image):
            if key != "rtmo" or image.shape[1] > 800:
                return []
            x = int(image[0, 0, 0]) + 256 * int(image[0, 0, 1])
            return [
                Box("person", (u - x - 22, 120, u - x + 22, 250), 0.9, "rtmo")
                for u in [50, 640, 1200]
                if x < u < x + image.shape[1]
            ]

    frame = np.zeros((720, 1280, 3), np.uint8)
    frame[:, :, 0] = np.arange(1280) % 256
    frame[:, :, 1] = np.arange(1280) // 256
    cfg = settings(
        sport="tennis", mode="detail", camera="pan", colors=[], match="doubles"
    )
    seen = get_observations(Detector(), frame, cfg, Window())
    assert sorted(p.foot[0] for p in seen) == [50, 640, 1200]
    assert all(p.foot[1] == 427 for p in seen)
