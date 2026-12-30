"""An optional small-ball verifier supplements detection without a possession claim."""

import cv2 as cv
import numpy as np
import pytest


def test_proposals_can_cover_a_striped_maroon_ball_without_a_person_next_to_it():
    from courts.small_ball import probes

    pic = np.full((240, 560, 3), (129, 159, 187), np.uint8)
    cv.circle(pic, (351, 120), 6, (32, 38, 126), -1)
    cv.line(pic, (348, 119), (354, 121), (193, 177, 215), 1)
    locations, features = probes(pic, None, 76.0)
    assert locations.shape[0] == features.shape[0]
    assert any(np.hypot(x - 351, y - 120) < 4 for x, y, d in locations)
    assert np.isfinite(features).all()


def test_uniform_carpet_has_no_targets_or_nan_features():
    from courts.small_ball import probes

    for w, h in [(300, 100), (90, 90), (99, 256)]:
        im = np.full((h, w, 3), (88, 132, 188), np.uint8)
        where, values = probes(im, np.zeros((h, w), np.uint8), 64)
        assert not len(where)
        assert np.isfinite(values).all()


def test_feature_ranking_handles_an_empty_court_and_never_extrapolates_a_box():
    from courts.small_ball import classify, model

    params = model()
    assert params and params[0].shape == (71,)
    assert not classify(np.zeros((210, 1200, 3), np.uint8), None, 52)
    rng = np.random.default_rng(36)
    picture = rng.integers(25, 210, (320, 1100, 3), np.uint8)
    for q in classify(picture, None, 74):
        assert q.kind == "ball" and q.source == "appearance"
        assert 0 <= q.center[0] < 1100 and 0 <= q.center[1] < 320
        assert 0 < q.score <= 0.58


def test_peaks_and_network_are_symmetric_under_horizontal_flip():
    from courts.small_ball import probes, score

    rng = np.random.default_rng(8)
    frame = rng.integers(48, 60, (120, 600, 3), np.uint8)
    cv.circle(frame, (302, 54), 4, (38, 46, 113), -1)
    a, x = probes(frame, None, 43.0)
    b, y = probes(frame[:, ::-1], None, 43.0)
    assert len(a) > 0 and len(b) > 0
    aa = score(x)
    bb = score(y)
    assert aa.shape[0] == len(a) and np.isfinite(aa).all()
    assert np.max(aa) == pytest.approx(np.max(bb), abs=0.16)


def test_seeded_local_trainer_separates_measured_positive_and_negative_windows():
    from courts.small_ball import decode_model, score
    from tools.train_small_ball import fit

    rng = np.random.default_rng(25)
    x = rng.normal(size=(430, 71))
    x[:110, :10] += 4
    dist = np.where(np.arange(len(x)) < 110, 0.1, 0.94)
    weights = fit(x, dist, hidden=5)
    predicted = score(x, decode_model(weights))
    assert predicted[:110].mean() > 0.92 and predicted[110:].mean() < 0.08
    with pytest.raises(ValueError):
        decode_model({**weights, "center": [float("nan")] * 71})


def test_broad_court_motion_routes_photometric_candidates_to_verifier_without_assigning_a_player(
    monkeypatch,
):
    from courts import small_ball
    from courts.detector import Box
    from courts.features import Motion
    from courts.geometry import Settings, Shot

    cfg = Settings.from_dict({"sport": "basketball", "mode": "auto"})
    pipe = Motion(cfg)
    seen = []
    hit = Box("ball", (132, 226, 144, 238), 0.511, "appearance")

    def check(image, delta, body):
        seen.append((body, delta is None))
        return [hit]

    monkeypatch.setattr(small_ball, "classify", check)
    shot = Shot("unmapped", 1, None)
    image = np.full((360, 2010, 3), 96, np.uint8)
    pipe.observe(image, 0, shot, [])
    image[223:236, 130:145] = [25, 47, 168]
    assert pipe.observe(image, 0.125, shot, []) == [hit]
    assert seen[-1][0] == pytest.approx(64.08)
    assert not seen[-1][1]
    blank = Shot("off", 2, None)
    assert not pipe.observe(image, 0.25, blank, [])


def test_training_optional_browser_frames_use_the_same_sampling_grid(
    tmp_path, monkeypatch
):
    from tools import train_small_ball as train

    frames = np.random.default_rng(8).integers(0, 240, (12, 60, 192, 3), np.uint8)

    class Read:
        k = -1

        def get(self, prop):
            return 8

        def isOpened(self):
            return True

        def grab(self):
            self.k += 1
            return self.k < len(frames)

        def retrieve(self):
            return True, frames[self.k]

        def release(self):
            pass

    monkeypatch.setattr(train.cv, "VideoCapture", lambda *_: Read())
    monkeypatch.setattr(
        train,
        "load_labels",
        lambda *_: {
            i: np.asarray([[72.0, 16.0, 8.0, 8.0]]) for i in range(len(frames))
        },
    )

    def tick(image, delta, body):
        value = np.array([[image.mean(), 0.0 if delta is None else delta.mean()]])
        return np.array([[76.0, 20.0, 9.0]]), value

    monkeypatch.setattr(train, "probes", tick)
    basic, ref = train.samples(tmp_path, tmp_path)
    both, other = train.samples(tmp_path, tmp_path, include_jpeg=True)
    assert len(both) == 2 * len(basic)
    np.testing.assert_allclose(basic, both[: len(basic)])
    assert not np.allclose(basic, both[len(basic) :])
    np.testing.assert_allclose(other, np.tile(ref, 2))
    assert both[0, 1] == both[len(basic), 1] == 0
