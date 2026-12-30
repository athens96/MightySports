"""Keep hold-outs, repeated labels, corners and frame offsets testable without media."""
import unittest
import numpy as np

import pan_actor as actor
import pan_lens as lens
import pan_links as link
import pan_nodes as src
import pan_evidence as screen


def action(a, ms, idx, *, test=False, point=(1, 1)):
    return dict(actor=a, ms=ms, index=idx, hide=test, test=test, point=point)


class Times(unittest.TestCase):
    def test_duplicate_same_person_and_time(self):
        rows = [dict(stamp=200*j+50, actor="a") for j in range(10)]
        events = [dict(stamp=200*j, actor="a") for j in range(10)]
        marked = src.shares(rows, events + events[:1])
        self.assertEqual((marked["lag"], marked["linked"], marked["primary"]), (50, 10, 11))
        self.assertFalse(marked["accepted"])

    def test_no_actors(self):
        self.assertFalse(src.shares([], [])["accepted"])
        self.assertFalse(link.locate({1: []}, np.zeros((25, 22, 2)), {1: 5000})["clear"])

    def test_held_out_position_is_not_used(self):
        people = np.ones((25, 22, 2))
        visible = [action("a", j*40, j) for j in range(21)]
        all_rows = visible + [action("b", 900, 27, test=True, point=(100, 44))]
        old = link.candidates(1, visible, people, 1080)
        self.assertTrue(old and old[0]["score"] == 1)
        self.assertEqual(link.candidates(1, all_rows, people, 1080), old)
        with self.assertRaises(ValueError):
            actor.assign(all_rows, list(range(22)), people)

    def test_overlap_of_shared_start_end_is_allowed(self):
        row = dict(actor="a", half=1, stamp=20, tags={"passSucceeded"}, index=4, team="x",
                   target="b", goal=(1., 2.), xy=(3., 4.))
        r2 = dict(row, actor="b", stamp=500, index=5, target="c", xy=(1., 2.),
                  tags={"passSucceeded", "passReceived"}, goal=(5., 7.))
        r3 = dict(r2, actor="c", stamp=700, index=6, xy=(5., 7.), tags={"passReceived"})
        counts, _ = src.link_receivers([row, r2, r3])
        self.assertEqual(counts["paired"], 2)
        counts, _ = src.link_receivers([row, r2, r3, dict(row, index=7)])
        self.assertEqual(counts["reused"], 2)
        self.assertEqual(counts["paired"], 1)
        counts, _ = src.link_receivers([row, r2, r3, dict(r3, index=7)])
        self.assertEqual(counts["ambiguous"], 1)

    def test_zero_center_control(self):
        rows = [action("a", t*40, i, test=True) for i, t in enumerate((0, 25, 50))]
        people = np.ones((51, 22, 2))
        moved, _ = link.motion(rows, 0, people)
        self.assertEqual([q["before"]["n"] for q in moved], [0, 0, 2, 3, 2, 0, 0])
        self.assertTrue(all(q["before"] == q["after"] for q in moved))


class ForwardTest(unittest.TestCase):
    def test_backprojection_inside_angle(self):
        p = np.array([52.5, 84., 11., .05, .34, -.01, 1130., 1130., 2060., 512., -.005])
        sample = np.array([[5., 4.], [55., 34.], [78., 60.], [103., 20.]])
        for kind in ("cylinder", "angular"):
            np.testing.assert_allclose(lens.back(lens.to_image(sample, p, kind), p, kind), sample, atol=.00002)

    def test_duplicate_points_rejected(self):
        bad = {f"({i},1)": [10, 11] for i in range(25)}
        with self.assertRaises(ValueError):
            lens.references(dict(width=100, height=140), bad)

    def test_anchor_selection_does_not_use_pixel_errors(self):
        ref = np.array(lens.TARGETS + ((41, 47), (22, 30)))
        np.testing.assert_array_equal(lens.spread(ref, 16), np.arange(16))


class Identity(unittest.TestCase):
    def setUp(self):
        self.ref = np.array([[[1., 1.], [28., 17.], [63., 14.]]] * 4)
        self.rows = [action("a", j*40, j) for j in range(4)]

    def test_no_collision_and_close(self):
        guess, count = actor.assign(self.rows, list(range(4)), self.ref)
        self.assertEqual(guess, {"a": 0})
        self.assertEqual(count["proposed"], 1)
        held = [dict(q, frame=i, lane=0 if i < 2 else 1) for i, q in enumerate(self.rows)]
        stats = actor.evidence(held, [(0, 1), (1, 2)], self.ref)
        self.assertEqual(stats["rows"]["any"], 4)
        self.assertEqual(stats["rows"]["near"], 2)
        self.assertEqual(stats["pairs"]["any"], 2)
        self.assertEqual(stats["pairs"]["near"], 1)

    def test_conflicting_proposals_withheld(self):
        rows = [dict(q, actor="b" if q["index"] > 1 else "a") for q in self.rows]
        guess, summary = actor.assign(rows, list(range(4)), self.ref)
        self.assertEqual(guess, {})
        self.assertEqual(summary["collision"], 2)

    def test_sample_tie_before_later(self):
        self.assertEqual(screen.next_sample([1, 5], 3), 0)
        self.assertEqual(screen.next_sample([1, 5], 8), 1)
        self.assertIsNone(screen.next_sample([1, 5], 9))
        self.assertIsNone(screen.next_sample([], 1))

    def test_box_must_match_the_actor(self):
        meta = dict(width=90, height=80)
        targets = np.array([[[0., 0., 2., 1.], [27., 16., 2., 1.], [62., 13., 2., 1.]]] * 4)
        rows = [dict(q, frame=j, lane=j % 2) for j, q in enumerate(self.rows)]
        person = dict(w=2/90, h=1/80, u=1/90, v=1/80)
        seen = ([0, 1, 2, 3], [dict(players=[person]) for j in range(4)])
        data = screen.assess(meta, rows, [(0, 1)], self.ref, targets, seen, lambda x: x)
        self.assertEqual((data["rows"]["any"], data["rows"]["consistent"]), (4, 2))
        self.assertEqual(data["pairs"]["consistent"], 0)
        unseen = ([0, 1, 2, 3], [dict(players=[]) for j in range(4)])
        data = screen.assess(meta, rows, [], self.ref, targets, unseen, lambda x: x)
        self.assertEqual(data["rows"]["any"], 0)


if __name__ == "__main__":
    unittest.main()
