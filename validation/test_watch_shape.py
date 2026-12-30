"""Synthetic player correspondences used for the overhead viewer audit."""

import unittest

import numpy as np
from watch_shape import match_players, trajectory


class ShapeTest(unittest.TestCase):
    def test_matching_uses_centre_only_once_and_ignores_unobserved_labels(self):
        boxes = np.array([[50.0, 30, 10, 10], [61, 30, 10, 10], [-1, -1, 4, 4]])
        people = [
            [8, "A", "player", 48, 30, 58, 40],
            [3, "A", "player", 50, 30, 60, 40],
            [9, "H", "player", 57, 30, 67, 40],
            [1, "H", "player", -5, -5, 5, 5],
        ]
        mapping, stats = match_players(people, boxes)
        self.assertEqual(mapping, {3: 0, 9: 1})
        self.assertEqual(stats["inside"], 2)
        self.assertEqual(stats["refs"], 2)
        self.assertEqual(stats["overlap"], 1)
        self.assertEqual(stats["predictions"], 4)
        self.assertEqual(match_players([], boxes)[0], {})

    def test_identity_changes_and_backwards_group_do_not_pass(self):
        a = np.array([[0, 10], [1, 8], [2, 2], [3, 1]], float)
        b = a + [14, 0]
        cue = {"ids": [12, 14, 16, 18], "axis": 0, "kind": "shift", "sign": 1}
        tracks = {12: 0, 14: 1, 16: 2, 18: 3}
        valid = [tracks] * 4
        self.assertEqual(trajectory(cue, valid, a, b), (4, True))
        self.assertEqual(trajectory(cue, valid, a, a), (4, False))
        self.assertEqual(trajectory(cue, valid, b, a), (4, False))
        self.assertEqual(trajectory(cue, [tracks, dict(tracks) | {12: 1}, tracks], a, b), (3, False))
        self.assertEqual(trajectory(cue, [tracks, {}, tracks], a, b), (0, False))
        wide = dict(cue, kind="width", axis=1)
        self.assertEqual(trajectory(wide, valid, a, a * [1, 4]), (4, True))
        self.assertEqual(trajectory(wide, valid, a, b), (4, False))
