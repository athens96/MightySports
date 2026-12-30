"""Small coordinate-only examples, no ACB labels required."""

import gzip
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from watch_hoops_input import convert


class InputTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src = Path(tmp.name) / "example.npz"
        t = np.asarray([[0, 1], [1, 1], [2, 1], [3, 1], [4, 2], [6, 2]])
        p = np.zeros((6, 10, 4))
        p[:, 0, :] = [11, 0, 0, 1]
        p[:, 5, :] = [21, 8, 1, 0]
        b = np.zeros((6, 5))
        b[1, 3] = -1
        np.savez(self.src, t=t, p=p, b=b, labels=["ignore"])
        self.result = self.src.with_suffix(".json.gz")

    def test_reset_on_missing_frame_or_new_quarter_and_no_action_labels(self):
        count = convert(self.src, {"1": -1, "2": 1}, "full25", self.result)
        with gzip.open(self.result) as f:
            parts = json.load(f)
        self.assertEqual(count, 5)
        self.assertEqual([len(q["frames"]) for q in parts], [1, 2, 1, 1])
        self.assertEqual([q["config"]["attack"] for q in parts], [-1, -1, 1, 1])
        self.assertEqual(parts[1]["duration"], 3 / 25)
        self.assertEqual(len(parts[0]["frames"][0]["players"]), 2)
        self.assertNotIn("ignore", json.dumps(parts))
        with self.assertRaises(FileExistsError):
            convert(self.src, {"1": -1, "2": 1}, "full25", self.result)

    def test_observed_only_uses_provider_grid_and_visibility(self):
        self.assertEqual(convert(self.src, {"1": -1}, "seen10", self.result), 2)
        with gzip.open(self.result) as f:
            parts = json.load(f)
        self.assertEqual([q["duration"] for q in parts], [0, 3 / 25])
        self.assertEqual([q["fps"] for q in parts], [10, 10])
        self.assertEqual([q["id"] for q in parts[0]["frames"][0]["players"]], ["11"])

    def test_no_partial_game_if_orientation_is_missing(self):
        with self.assertRaises(ValueError):
            convert(self.src, {"1": 1}, "full25", self.result)
        self.assertFalse(self.result.exists())
