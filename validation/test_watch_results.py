"""Keep separate plays, projections and choices separate in the public report."""

from copy import deepcopy
from unittest import TestCase

from watch_results import choice_totals, frozen_matches, screen, stream


def choices():
    c = {
        "picked": 8,
        "decided": 3,
        "first": 1,
        "second": 2,
        "held": 4,
        "pending": 1,
        "reasons": {"공": 4},
    }
    return {"instant": {"pass": c}, "after400ms": {}}


class Results(TestCase):
    def test_keeps_unresolved_clicks(self):
        a = choices()
        n = choice_totals([a, a])
        self.assertEqual(n["instant"]["picked"], 16)
        self.assertEqual(n["instant"]["held"], 8)
        self.assertEqual(n["instant"]["pending"], 2)
        self.assertEqual(n["instant"]["decided"], 6)
        self.assertEqual(n["after400ms"]["decided"], 0)
        self.assertEqual(n["instant"]["reasons"], {"공": 8})
        a["instant"]["pass"]["picked"] = 7
        with self.assertRaises(ValueError):
            choice_totals([a])

    def test_checks_one_real_clock_no_local_paths(self):
        run = {
            "frames": 4,
            "deliveries": 2,
            "complete": True,
            "sha256": "abc",
            "stableFrames": True,
            "stream": {"gaps": 1},
            "scratch": "/Users/private",
        }
        meta = {
            "source": {"duration": 1},
            "config": {"mode": "standard"},
            "fps": 6,
            "quality": 96,
            "files": {"/Users/x": "y"},
            "video": "movie",
        }
        calls = {
            "input": deepcopy(run),
            "deliveries": 2,
            "frames": 4,
            "calls": 1,
            "errors": 0,
            "different": 0,
            "dialogueMismatch": 0,
            "choices": choices(),
            "replies": [],
            "failures": [],
            "mismatches": [],
            "path": "/Users/secret",
        }
        report = stream(run, meta, calls)
        self.assertEqual(report["analysis"]["stream"]["gaps"], 1)
        self.assertNotIn("/Users/", str(report))
        calls["input"]["frames"] = 3
        with self.assertRaises(ValueError):
            stream(run, meta, calls)

    def test_breaks_in_real_coverage_are_not_zeroes(self):
        with self.assertRaises(ValueError):
            screen({"counts": {}, "engine": "q"})

    def test_matching_sets_guard_against_duplicate_key(self):
        stamp = {"input": "r", "coordinates": "c", "detections": "d"}
        games = [{"key": "match", "visible": True, "stamp": stamp}]
        expected = frozen_matches(games)
        self.assertEqual(expected, {("match", True): ("r", "c", "d")})
        with self.assertRaises(ValueError):
            frozen_matches(games * 2)

    def test_without_cached_record_each_view_still_needs_the_same_observations(self):
        stamp = {"input": None, "coordinates": "c", "detections": "d"}
        games = [{"key": "match", "visible": False, "stamp": stamp}]
        expected = frozen_matches(games)
        stamp["coordinates"] = "refetched"
        self.assertNotEqual(frozen_matches(games), expected)
        stamp["coordinates"] = "c"
        stamp["detections"] = "recomputed"
        self.assertNotEqual(frozen_matches(games), expected)

    def test_opening_retest_matches_both_full_recordings_and_cannot_hide_gaps(self):
        from watch_results import checked_replay

        stream = {"source": "a", "analysis": {"sha256": "record", "frames": 100}}
        inputs = {"6": stream, "10": stream}
        first = {"record": "record", "all": {"frames": 100}, "opening": {"frames": 20}}
        second = {"all": {"frames": 20, "age": {"n": 19}, "gaps": 1}}
        data = {"source": "a", "hz": 10, "end": 2, "first": first, "again": second}
        self.assertIs(checked_replay(inputs, data), data)
        for invalid in [
            {"source": "x"},
            {"end": 2.1},
            {"first": {**first, "record": "bad"}},
            {"again": {"all": {"frames": 20, "age": {"n": 19}, "gaps": 0}}},
            {"standard": {**first, "record": "other"}},
        ]:
            with self.assertRaises(ValueError):
                checked_replay(inputs, {**data, **invalid})
