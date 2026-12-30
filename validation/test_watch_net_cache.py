"""Replay the detector at two frame rates without carrying object state between runs."""

import unittest
import numpy as np
from common import HERE
from football.net import Detection
from watch_net_cache import encode, predict, restore, samples


class Fixture:
    def people(self, image):
        return [Detection(np.array([1.0, 0.0, 4.0, 6.0]), "player", 0.75)], [
            (1.0, 3.0, 0.6, "joint")
        ]

    def ball_candidates(self, image):
        return [(5.0, 4.0, 0.82, "expert")]


class CacheTests(unittest.TestCase):
    def test_same_input_is_reused_without_tracking_state(self):
        img = np.zeros((7, 7, 3), np.uint8)
        q = encode(Fixture(), img)
        p, balls, specialist = restore(q)
        p[0].track = 17
        p[0].box[1] = -8
        balls.extend(specialist)
        p, balls, specialist = restore(q)
        self.assertEqual((p[0].track, p[0].box[1]), (0, 0.0))
        self.assertEqual(balls, [(1.0, 3.0, 0.6, "joint")])
        self.assertEqual(specialist, [(5.0, 4.0, 0.82, "expert")])
        self.assertEqual(predict({q["pixels"]: q}, img)[0][0].conf, 0.75)
        img[0, 0, 0] = 1
        with self.assertRaises(ValueError):
            predict({q["pixels"]: q}, img)

    def test_union_of_actual_frame_ticks(self):
        ticks = samples()
        self.assertEqual(len(ticks), len(set(ticks)))
        self.assertEqual(ticks, sorted(ticks))
        self.assertTrue({0, 2, 4, 5, 745, 747} <= set(ticks))
        self.assertTrue(all(0 <= i < 750 for i in ticks))
