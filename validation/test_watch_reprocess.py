"""Detector replay may cache model results but never the camera or players."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

import watch_net_cache as cache
from test_watch_net_cache import Fixture
from watch_reprocess import Clip, Frozen, verify_inputs


class Extract:
    def __init__(self):
        self.calls = 0

    def landmarks(self, image):
        self.calls += 1
        return 0.6, np.full((32, 3), image[0, 0, 0] + 0.625, dtype=np.float32)


class ReprocessTests(unittest.TestCase):
    def test_shared_pixels_run_once_and_never_share_tracker_ownership(self):
        img = np.zeros((7, 7, 3), np.uint8)
        model = Extract()
        obj = cache.encode(Fixture(), img)
        version = {"clip": "only"}
        with TemporaryDirectory() as root:
            clip = Clip(Path(root), version, [obj], model)
            a = Frozen(clip, "detail")
            b = Frozen(clip, "standard")
            key = a.landmarks(img)[1]
            key[1, 0] = 52
            ball = a.ball_candidates(img)
            ball.clear()
            a.people(img)[0][0].track = 12
            self.assertEqual(b.landmarks(img)[1][1, 0], 0.625)
            self.assertEqual(len(b.ball_candidates(img)), 1)
            self.assertEqual(b.people(img)[0][0].track, 0)
            clip.flush()
            restored = Frozen(Clip(Path(root), version, [obj], model), "standard")
            self.assertEqual(restored.landmarks(img)[1][1, 0], 0.625)
            self.assertEqual(model.calls, 1)
            with self.assertRaises(ValueError):
                restored.landmarks(img + 1)
            with self.assertRaises(ValueError):
                Clip(Path(root), dict(version, other=1), [obj], model)

    def test_check_original_compressed_image_and_decoded_pixels(self):
        data = [{"i": 50, "frame": "A", "pixels": "B"}]
        verify_inputs(data, [[50, "A", "B", {}]])
        for row in ([50, "A", "C", {}], [51, "A", "B", {}], [50, "C", "B", {}]):
            with self.assertRaises(ValueError):
                verify_inputs(data, [row])
