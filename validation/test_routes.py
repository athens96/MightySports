"""Boundary checks for player, pass and engagement attribution."""
import unittest
from copy import deepcopy

import numpy as np
from common import rates
import route_tags as tags
import route_score as score
import route_pack as pack


def possession(x, y, flank, level):
    return dict(channel_end=flank, channel_start=flank, y_start=y, y_end=y, x_start=x, x_end=x,
                third_end="defensive_third", player_position="GK", overall_pressure_end=level,
                overall_pressure_start=level)


def attempt(tick=100, owner=3, defenders=(4, 5)):
    return dict(t=tick, carrier=owner, side="A", scene=1, tracks=list(defenders))


def target(actions=((99, 102, 4), (104, 109, 5))):
    return dict(carrier=3, side="A", scene=1, actions=actions)


class Routes(unittest.TestCase):
    def test_pressure_drop_is_not_blank(self):
        a = possession(-40, 26, "wide_left", "high_pressure")
        b = possession(-21, -29, "wide_right", "low_pressure")
        p = dict(a=(-40., 26.), b=(-21., -29.))
        check = tags.single(p, a, b, 68)
        self.assertEqual(check["keeper"], (True, True))
        self.assertEqual(check["switch"], (True, True))
        self.assertEqual(check["escape"], (True, True))
        a["overall_pressure_end"] = "medium_pressure"
        b["overall_pressure_start"] = "no_pressure"
        self.assertEqual(tags.single(p, a, b, 68)["escape"], (False, True))
        a["overall_pressure_end"] = ""
        self.assertEqual(tags.single(p, a, b, 68)["escape"], (None, None))

    def test_missing_xy_can_leave_channel(self):
        a = possession(-20, "", "wide_left", "high_pressure")
        b = possession(0, 26, "wide_left", "medium_pressure")
        result = tags.single(dict(a=None, b=(0., 26.)), a, b, 68)
        self.assertEqual(result["direct"], (None, None))
        self.assertEqual(result["wing"], (True, None))
        self.assertTrue(result["keeper"][0])

    def test_givego_requires_same_control_and_return(self):
        a = dict(scene=1, side="H", id="p0", track=5, other=10, t=1)
        b = {"previous":"p0", "track":10, "scene":1, "side":"H", "other":5, "from":1}
        self.assertTrue(tags.givego(a, b))
        for k, v in dict(previous="p1", other=6, scene=2, side="A", track=9).items():
            self.assertFalse(tags.givego(a, {**b, k:v}))

    def test_paired_times_both_required(self):
        p = dict(type="pass", scene=2, side="H", track=4, other=7, t=8, id="call")
        p["from"] = 7
        q = dict(p, t=8.6, id="ref")
        self.assertEqual(score.compare_passes([p], [q])[:2], ({"call":"ref"}, {"ref":86}))
        for k, v in (("t", 8.7), ("from", 6.3), ("track", 3), ("scene", 1)):
            self.assertFalse(score.compare_passes([p], [{**q, k:v}])[0])

    def test_repeated_and_delayed_ranks(self):
        data = [[1, t, "A", "keeper", int(t>14)*2, ["k1"]] for t in (11, 12, 15)]
        data.append([1, 16, "A", "keeper", 0, ["k2"]])
        eligible = score.fold(data, 0, 1)["keeper"]
        self.assertEqual([q["t"] for q in eligible], [11, 16])
        self.assertEqual(score.fold(data, 2, 1)["keeper"][0]["t"], 15)

    def test_breaks_with_carrier_or_clock(self):
        ticks = [(10,3), (12,3), (14,4), (18,4)]
        data = [[1, t, "A", "high", 1, [], p, [4,5]] for t,p in ticks]
        self.assertEqual(len(score.fold(data, 1, 2)["high"]), 3)

    def test_gaps_between_engagements_are_excluded(self):
        self.assertFalse(score.pressure_links([attempt(103)], [target()]))
        self.assertTrue(score.pressure_links([attempt(103)], [target()], pad=1))
        self.assertFalse(score.pressure_links([attempt(owner=9)], [target()]))
        self.assertFalse(score.pressure_links([attempt(defenders=(2,5))], [target()]))
        self.assertTrue(score.pressure_links([attempt(102)], [target()]))

    def test_distinct_simultaneous_defenders(self):
        ref = [target(((99, 101, 4), (97, 100, 4)))]
        self.assertEqual(score.summarize_press([attempt()], ref)["double"], 0)
        ref = [target(((99, 101, 4), (97, 100, 5)))]
        result = score.summarize_press([attempt(), attempt()], ref)
        self.assertEqual((result["two"], result["double"], result["tp"], result["pred"]), (1, 1, 1, 2))

    def test_ordered_chains_and_unknowns(self):
        calls = [dict(t=33, chain=("a", "b")), dict(t=60, chain=("z",))]
        mapping = dict(a="X", b="Y", z="Z")
        for seq, expected in ((("X", "Y"), 1), (("Y", "X"), 0)):
            q = score.summarize_pass(calls, {seq}, {("Z",)}, mapping, dict(X=26, Y=34, Z=55))
            self.assertEqual((q["tp"], q["missing"], q["linked"], q["evidence"]), (expected, 1, 2, 1))
            if expected:
                self.assertEqual(q["lag"], [-1])

    def test_no_predictions(self):
        row = dict(**rates(0,0,8), found=[])
        weights = np.ones((1,1), np.int32), np.ones((10,1), np.int32)
        q = pack.collect_group([row], [row], weights)
        self.assertIsNone(q["bandP"])
        self.assertEqual(q["bandR"], [0.,0.])
        self.assertEqual(q["neither"], 8)

    def test_identity_preserved_even_at_same_total(self):
        row = dict(**rates(2, 3, 5), found=[0,2])
        other = deepcopy(row)
        other["found"] = [2, 4]
        self.assertEqual(pack.identity([row], [other]), dict(shared=1, lost=1, added=1, neither=2))

