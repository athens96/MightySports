"""Small adversarial cases independent of the real aggregate checks."""
import unittest

import offball_pack as report
import offball_score as s
import offball_source as ref
from score_options import Decisions


class SourceChecks(unittest.TestCase):
    def setUp(self):
        self.hold = dict(event_id="p", player_id="a", period="1", team_id="home", frame_start="80",
                         frame_end="100", end_type="pass", player_targeted_id="c")
        self.run = dict(associated_player_possession_event_id="p", player_in_possession_id="a",
                        associated_player_possession_frame_start="80", event_subtype="behind", period="1",
                        team_id="home", frame_start="95", frame_end="100", targeted="True", received="True",
                        player_id="c")

    def labels(self, *rows):
        return ref.run_summary(rows, {"p": self.hold}, {"a": 1, "b": 2, "c": 3}, {"home": "H"})

    def test_two_players_no_duplicate_target(self):
        l, picked = self.labels(self.run, dict(self.run, player_id="b", targeted="False", received="False"))
        self.assertEqual((l["behind"]["moves"], l["behind"]["active"], l["behind"]["linked"]), (2, 2, 1))
        self.assertEqual([q["actor"] for q in picked["p"]], [3])

    def test_duplicates_are_not_collapsed(self):
        _, picked = self.labels(self.run, self.run)
        self.assertEqual(len(picked["p"]), 2)

    def test_touch_boundaries_are_inclusive(self):
        rows = [dict(self.run, frame_start=str(a), frame_end=str(b)) for a, b in (
            (95, 99), (101, 110), (100, 103), (98, 100))]
        l, _ = self.labels(*rows)
        self.assertEqual([l["behind"][k] for k in ("prior", "after", "active")], [1, 1, 2])

    def test_ownership_link_is_mandatory(self):
        for k, v in (("period", "2"), ("team_id", "away"), ("player_in_possession_id", "b"),
                     ("associated_player_possession_frame_start", "79")):
            with self.subTest(k=k), self.assertRaises(ValueError):
                self.labels(dict(self.run, **{k: v}))

    def test_full_rotation_scales_both_axes(self):
        self.assertEqual(ref.normalize((52, 33), (104, 66), 1), (105, 0))
        self.assertEqual(ref.normalize((52, 33), (104, 66), -1), (0, 68))


class LiveRead(unittest.TestCase):
    def setUp(self):
        self.p = {"from": 8., "start": 7., "scene": 1, "side": "H", "track": 2, "other": 3,
                  "run": dict(start=7.3, kind="support"), "outcome": "successful"}

    def test_no_reaching_backwards_for_rank(self):
        candidates = [[3, "space", 8., 2.]]
        d = Decisions([[1, 7.4, 2, "H", candidates], [1, 7.5, 4, "H", []], [1, 7.7, 2, "H", candidates]])
        self.assertEqual(d.at(self.p, .4)[0], "differentOwner")
        self.assertEqual(d.at(self.p, .8)[0], "noRecentOwner")
        self.assertEqual(d.at(self.p)[0], "available")

    def test_open_at_both_times(self):
        a, b = [3, "space", 20., 3.], [9, "space", 4., 3.]
        d = Decisions([[1, 7.2, 2, "H", [b, a]], [1, 7.6, 2, "H", [a, b]], [1, 8., 2, "H", [a, b]]])
        items = {q["lead"]: q for q in s.choices(d, [self.p]) if q["group"] == "run"}
        self.assertEqual([items[h]["moving"] for h in (8, 4, 0)], [0, 1, 1])
        self.assertEqual([items[h]["n"] for h in (8, 4, 0)], [1, 1, 1])
        self.assertEqual((items[8]["onlyAtRelease"], items[4]["kept"], items[0]["nearest"]), (1, 1, 0))

    def test_owner_from_previous_possession(self):
        x = Decisions([[1, 6.9, 2, "H", [[3, "space", 4., 3.]]]])
        self.assertEqual(x.at(dict(self.p, start=7.1), .8)[0], "beforePossession")


class Movements(unittest.TestCase):
    def test_reference_gap_holds_the_rivals_at_arrival(self):
        rivals = [(50., 20.), (60., 25.)]+[(i, 9) for i in range(8)]
        m = ref.motion((50., 20.), (59., 25.), 1, rivals)
        self.assertAlmostEqual(m["space"]["gain"], 1.)
        self.assertEqual(m["forward"], 9)
        self.assertIsNone(ref.motion((50., 20.), (59., 25.), 1, rivals[:-1])["space"])
        self.assertIsNone(ref.motion((-1., 20.), (59., 25.), 1, rivals))

    def test_both_passes_have_to_be_adjacent(self):
        w = dict(first="A", last="B", tagged=True, geometry=True, known=True, onward=False)
        joined = {"A": dict(id="a"), "B": dict(id="b")}
        ledger = dict(chains=[["a", "x", "b"]], legs=[dict(id="x", third=None),
                                                          dict(id="b", third={"first": "x"})])
        r = s.support([w], ledger, joined)["label"]
        self.assertEqual((r["paired"], r["shared"], r["hit"], r["pred"]), (1, 0, 0, 1))

    def test_unseen_is_not_a_zero(self):
        row = s.evaluate_motion({"from": 1., "t": 2.}, {"move": None, "direct": False, "coordinates": {}},
                                None, None, None)
        m = report.stats([row])
        self.assertEqual(m["count"]["n"], 1)
        self.assertIsNone(m["metrics"]["space"]["mae"])
        self.assertEqual(m["count"]["referenceHigh"], 0)

    def test_fast_link_excludes_return_and_opponent(self):
        a = {"track": 1, "other": 2, "scene": 1, "side": "H", "id": "a", "from": 5., "t": 6.2}
        b = {"track": 2, "other": 3, "scene": 1, "side": "H", "previous": "a", "from": 8., "t": 10.}
        self.assertTrue(ref.quick(a, b))
        for key, val in (("other", 1), ("side", "A"), ("previous", "r"), ("scene", 2), ("from", 8.01)):
            self.assertFalse(ref.quick(a, dict(b, **{key: val})))


if __name__ == "__main__":
    unittest.main()
