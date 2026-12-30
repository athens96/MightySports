"""Synthetic transitions to distinguish a broadcast graphic from pitch marks."""

import cv2 as cv
import numpy as np

from football.broadcast_wipe import DiagonalWipe


def sample(position=0, mark=False, reverse=False, scale=1, stripe=False):
    y, x = np.indices((108, 192))
    picture = np.zeros((108, 192, 3), dtype=np.uint8)
    picture[:] = (36, 94, 43)
    if position:
        axis = x + (107-y if reverse else y)
        region = abs(axis-position)<2 if stripe else axis <= position
        picture[region] = (233, 230, 225)
    if mark:
        picture[45:63, 87:105] = (73, 26, 12)
        picture[47:61, 94:98] = (218, 195, 246)
        picture[52:56, 89:103] = (249, 221, 215)
    return cv.resize(picture, None, fx=scale, fy=scale, interpolation=cv.INTER_NEAREST)


def test_only_after_fast_diagonal_sweep_and_following_centre_mark():
    for reverse in [False, True]:
        for scale in [1, 5]:
            for direction in [1, -1]:
                seq = [100, 191][::direction]
                signal = DiagonalWipe()
                for i, position in enumerate(seq):
                    assert not signal.observe(sample(position, reverse=reverse,scale=scale), i/6)
                assert signal.observe(sample(mark=True, scale=scale), 2/6)
                assert not signal.observe(sample(mark=True, scale=scale), 3/6)


def test_plain_zoom_pitch_mark_cut_or_stationary_title_cannot_open_a_replay():
    for positions, step, mark in [
        ([126, 132], .17, True),
        ([50, 277], .1, True),
        ([75, 165], .167, False),
        ([90, 190], 1., True),
        ([110, 110, 110], .166, True),
        ([0, 0, 0], .166, True),
    ]:
        signal = DiagonalWipe()
        assert not any(signal.observe(sample(r),i*step) for i,r in enumerate(positions))
        assert not signal.observe(sample(mark=mark),len(positions)*step)
    signal = DiagonalWipe()
    for i, r in enumerate([35, 91, 142, 193, 244, 0]):
        assert not signal.observe(sample(r,stripe=True),i/10)


def test_signal_cannot_span_a_skip_or_resolve_late():
    for kind in ("reset", "expired", "backward"):
        d = DiagonalWipe()
        assert not d.observe(sample(100), 3)
        assert not d.observe(sample(185), 3.167)
        if kind=="reset":
            d.reset()
        t = {"reset":3.333, "expired":4, "backward":1}[kind]
        assert not d.observe(sample(mark=True), t)
        assert not d.observe(sample(mark=True), 4.2)


def test_pipeline_records_only_a_transition_hint_and_never_changes_match_events():
    from football.analysis import Pipeline, settings

    class EmptyVision:
        detail = specialist = False

        def people(self, image):
            return [], []

    for mode in ("ok", "gap", "skip"):
        skip = [[0.25, 0.44]] if mode == "skip" else []
        pipeline = Pipeline(settings({"ocr": False, "skip": skip}, 25), EmptyVision())
        before = pipeline.observe(0, sample(100, scale=3))
        sweep = pipeline.observe(1/6, sample(191, scale=3))
        assert not any("broadcastWipe" in f for f in (before, sweep))
        if mode == "gap":
            pipeline.gap(.24)
        confirmed = pipeline.observe(2/6, sample(mark=True, scale=3))
        assert bool(confirmed.get("broadcastWipe")) == (mode == "ok")
        assert confirmed["state"] == ("skip" if skip else "off")
        assert not pipeline.game.events
        assert "broadcastWipe" not in pipeline.observe(.5, sample(mark=True, scale=3))
