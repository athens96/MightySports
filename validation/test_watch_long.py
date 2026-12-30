"""A single observed long pass and its team's tactical phase are different claims."""

from unittest import TestCase

import numpy as np
from watch_long import compare_long


class Long(TestCase):
    def setUp(self):
        self.sample = {
            "t": 3,
            "observed": 2.3,
            "side": "A",
            "scene": 1,
            "tags": ["direct"],
            "ref": ["p0", "p1"],
        }
        self.event = {
            "id": "p1",
            "type": "pass",
            "from": 1,
            "t": 2,
            "known": 2.1,
            "side": "A",
            "scene": 1,
            "track": 1,
            "other": 2,
        }
        self.xyz = np.array(
            [[[68, 3], [69, 3], [50, 3]], [[50, 28], [66, 5], [49, 28]]]
        )
        self.clocks = ([1.0, 2.0], [1, 1], self.xyz)
        self.labels = [
            {
                "index": 4,
                "side": "A",
                "scene": 1,
                "kind": "direct",
                "start": 9,
                "end": 20,
            }
        ]

    def check_pair(self):
        return compare_long(
            [self.sample], [self.event], [self.event], self.labels, self.clocks, [1, -1]
        )

    def test_departure_only_and_no_flexible_end_boundary(self):
        d = self.check_pair()
        self.assertEqual(d["shown"], 1)
        self.assertEqual(d["departure"], 1)
        self.assertEqual(d["arrival"] + d["observed"] + d["screen"], 0)
        self.assertEqual(d["players"], 1)
        self.assertEqual(d["ball"], 0)
        self.assertEqual(d["matched"], 1)

    def test_opp_side_cannot_claim_phase_or_wrong_attack_direction(self):
        self.labels[0].update(side="H", end=60)
        self.xyz[1, 2, 0] = 95
        d = self.check_pair()
        self.assertEqual(d["departure"] + d["screen"] + d["players"], 0)

    def test_reject_unknown_later_or_wrong_event(self):
        for bad in ({"id": "p9"}, {"known": 3.1}, {"scene": 2}, {"side": "H"}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare_long(
                    [self.sample],
                    [dict(self.event, **bad)],
                    [],
                    self.labels,
                    self.clocks,
                    [1, -1],
                )
