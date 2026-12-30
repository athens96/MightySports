"""Small independent checks for the tournament comparison. No source archives needed."""
import unittest

import fifa_extract as reader
import fifa_reference as reference
import fifa_tables as tables
import fifa_metrics as measures
import fifa_models as model
import fifa_events as events
import fifa_gaps as gaps
import fifa_players as people


class Documents(unittest.TestCase):
    def test_slot_is_a_document_index(self):
        self.assertEqual(reader.name(2023, 9), "fifa/2023/09.pdf")
        for args in ((2024, 2), (2022, 0), (2022, 65)):
            with self.assertRaises(ValueError):
                reader.name(*args)

    def test_matching_uses_explicit_aliases(self):
        self.assertEqual(reference.nation("South Korea Women's"), "korearepublic")
        self.assertEqual(reference.nation("United States"), "usa")
        self.assertEqual(reference.nation("Iran"), "iriran")
        self.assertNotEqual(reference.nation("Germany"), reference.nation("Japan"))

    def test_missing_panel_does_not_shift_distance_columns(self):
        cell = [(130, 180, "24m"), (196, 210, "36m"), (224, 301, "51"),
                (702, 210, "28"), (770, 311, "44"), (813, 413, "12m")]
        result = tables.distances(cell)
        self.assertEqual(result, [dict(width=36, length=24, height=51), None,
                                  dict(width=44, length=28, height=12)])
        with self.assertRaises(ValueError):
            tables.distances(cell[1:])
        with self.assertRaises(ValueError):
            tables.distances(cell[:-1] + [(813, 413, "106")])
        with self.assertRaises(ValueError):
            tables.distances(cell + [(151, 490, "7")])

    def test_mismatched_views_are_rejected(self):
        self.assertEqual(events.moments(dict(frames=[(2, "a"), (3, "e")])), {2: "a", 3: "e"})
        for ids in ((5, 5), (5, 4)):
            with self.assertRaises(ValueError):
                events.moments(dict(frames=[(k, 1) for k in ids]))


class Geometry(unittest.TestCase):
    def test_line_filters(self):
        xs = [15, 16, 20, 60, 82, 83]
        self.assertFalse(events.near_units(xs[:-1], 9, 50))
        self.assertEqual(events.near_units(xs, 20, 21)["group"], 0)
        partial = events.near_units(xs, 9, 19)
        self.assertEqual((partial["group"], partial["beyond"]), (1, 0))
        entire = events.near_units(xs[::-1], 9, 22)
        self.assertEqual((entire["group"], entire["beyond"]), (1, 1))
        # A single boundary at either end is insufficient to cross two defenders.
        self.assertEqual(events.near_units(xs, 13.5, 21.5)["group"], 0)
        separated = events.near_units([5, 15, 22, 30, 80, 100], 10, 25)
        self.assertEqual((separated["bypass"], separated["group"]), (1, 0))

    def test_pitch_boundaries_and_board_gates(self):
        self.assertEqual([events.third(x) for x in (0, 34.99, 35, 69.99, 70, 105)], [0, 0, 1, 1, 2, 2])
        self.assertEqual([events.side(y) for y in (0, 68 / 3, 136 / 3, 68)], [-1, 0, 0, 1])
        self.assertTrue(gaps.compare_gate(30, 29.99, "length"))
        self.assertFalse(gaps.compare_gate(30, 30.01, "length"))
        self.assertTrue(gaps.compare_gate(36, 36.01, "width"))
        self.assertFalse(gaps.compare_gate(36, 35.99, "width"))
        self.assertIsNone(gaps.compare_gate(8, 9, "height"))

    def test_visibility_and_clearance(self):
        area = events.field(dict(visible_area=[0, 0, 60, 0, 60, 80, 0, 80]))
        self.assertAlmostEqual(area["area"], .5)
        self.assertEqual(events.clearance([(5, 5)], (5, 5), (5, 5)), [])
        self.assertEqual(events.clearance([(0, 0), (5, 1.5), (6, 2), (11, 0)], (0, 0), (10, 0)), [.5])

    def test_ridge_keeps_constant_and_ignores_constant_feature(self):
        self.assertRaises(ValueError, model.fit, [[1]] * 11, [2] * 11)
        fit = model.fit([[i, 6] for i in range(16)], [3] * 16)
        self.assertEqual(model.predict(fit, [66, 828]), 3)
        self.assertRaises(ValueError, model.predict, fit, [3])
        self.assertEqual(model.bound(-1, 68), 0)
        self.assertRaises(ValueError, model.bound, float("nan"), 68)

    def test_median_available_when_full_only_baseline_is_missing(self):
        dims = model.dimensions(dict(model=None, median=26, shift=None),
                                dict(main=dict(samples=4, length=16), thin=dict(samples=5, length=10)), "length")
        self.assertEqual(dims, dict(main=None, thin=10, adjusted=None, bias=None, median=26))

    def test_pair_comparison_holds_out_unavailable_cells(self):
        ref = [
            dict(game=1, truth=10, arms=dict(a=8, b=13)),
            dict(game=1, truth=80, arms=dict(a=None, b=5)),
            dict(game=2, truth=23, arms=dict(a=21, b=25)),
        ]
        p = gaps.paired(ref, "a", "b")
        self.assertEqual((p["n"], p["mean"], p["newMAE"], p["oldMAE"], p["gain"], p["loss"]),
                         (2, -.5, 2, 2.5, 1, 0))


class Ordering(unittest.TestCase):
    def test_ties_are_fractional_and_visible(self):
        s = [1, 3, 9, 4, 12]
        v = [10, 5, 4, 4, 0]
        self.assertEqual(measures.top(v, 3), [1, 1, .5, .5, 0])
        self.assertEqual(people.leaders(s, v), [[1], [3], [4, 9]])
        self.assertEqual(measures.ranking([1, 1, 0], [9, 0, 0], 1), .5)
        self.assertAlmostEqual(measures.ranking(v, v, 3), 5/6)
        self.assertIsNone(measures.ranking([0, 0], [1, 0], 1))
        self.assertIsNone(measures.association([1, 1, 1], [1, 2, 3]))

    def test_different_missing_and_tie_denominators(self):
        pairs = [((2, 5), (1, 9)), ((5, 2), (2, 2)), ((2, 2), (4, None)),
                 ((5, 2), (4, None)), ((2, 1), (3, 5))]
        rows = [dict(game=i, truth=ref, value=obs) for i, (a, b) in enumerate(pairs)
                for ref, obs in zip(a, b)]
        self.assertEqual(measures.order(rows), dict(same=1, tie=1, lost=1, officialTie=1, missing=1,
                                                    unpaired=0, score=.5, n=3))

    def test_uncertainty_resamples_games_with_their_players(self):
        p = measures.average([(1, 0), (1, 10), (1, None)], True)
        self.assertEqual((p["games"], p["n"], p["mean"], p["interval"]), (1, 2, 5, [5, 5]))


if __name__ == "__main__":
    unittest.main()

