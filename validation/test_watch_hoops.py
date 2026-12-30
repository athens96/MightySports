"""No fixture data or live supplier access required."""

import unittest

from watch_hoops import assess, combine, movement


def detected(kind, t, **more):
    return dict(kind=kind, t=t, known=t + 0.4, id="11", side="B", scene=1, **more)


def uttered(kind, src, **more):
    return dict(key=kind, src=src, t=9, at=8, scene=1, **more)


def annotated(frame, **more):
    return dict(t=frame, id="11", side="B", scene=1, **more)


class Checks(unittest.TestCase):
    def setUp(self):
        self.doc = {
            "stats": {"spoken": 5, "frames": 300},
            "detections": [
                detected("pass", 1, to="21", received=1.2),
                detected("drive", 4),
                detected("pass", 2, to="21", received=2.2),
                detected("screen", 3, to="42"),
                detected("switch", 3, to="42"),
            ],
            "calls": [
                uttered("kickout", 0, change=[1, 3, 2], reading="freed"),
                uttered("kickout", 2),
                uttered("drive", 1),
                uttered("switch", 3),
                {"t": 9, "scene": 1, "at": 9},
            ],
        }
        self.refs = {
            "pass": [annotated(50, received=55, to="21")],
            "screen": [annotated(78, to="42", switch=False)],
            "switch": [],
            "drive": [annotated(110, to=None, end=140)],
        }

    def test_global_indices_do_not_mix_kinds_and_switch_is_not_just_screen(self):
        stats = assess(self.doc, self.refs, 15)
        self.assertEqual(stats["events"]["pass"]["tp"], 1)
        self.assertEqual(stats["spoken"]["pass"]["calls"], 2)
        self.assertEqual(stats["spoken"]["pass"]["matched"], 1)
        self.assertEqual(stats["spoken"]["switch"]["matched"], 0)
        self.assertEqual(stats["spoken"]["drive"]["matched"], 1)
        self.assertEqual(stats["details"]["kickout"]["matched"], 1)
        self.assertEqual(stats["details"]["freed"]["matched"], 0)
        self.assertEqual(stats["stats"]["unscored"], 1)
        self.assertEqual(combine([stats, stats])["spoken"]["pass"]["matched"], 2)

    def test_compare_other_receivers_separately_from_the_original_suggestion(self):
        self.doc["calls"][0]["receiver"] = dict(asked=0.5, picked="31", same=False, overlay=True, metres=3)
        self.doc["calls"][1]["change"] = [1, 1, 0]
        self.doc["calls"][1]["receiver"] = dict(asked=1.5, picked="21", same=True, overlay=False, metres=1)
        self.doc["calls"][-1]["offer"] = True
        report = assess(self.doc, self.refs)
        self.assertEqual(report["stats"]["offered"], 1)
        self.assertEqual(report["stats"]["overlays"], 1)
        self.assertEqual(report["details"]["other-receiver"]["matched"], 0)
        self.assertEqual(report["details"]["suggested-receiver"]["matched"], 1)
        for patch in ({"picked": "21"}, {"metres": 9}, {"asked": 1.5}):
            with self.assertRaises(ValueError):
                self.doc["calls"][0]["receiver"] = dict(asked=0.5, picked="31", same=False, overlay=True, metres=3) | patch
                assess(self.doc, self.refs)

    def test_one_to_one_detection_before_counting_the_displayed_subset(self):
        self.doc["detections"][0].update(t=1.8, known=2.2, received=2)
        self.doc["calls"][1].pop("src")
        self.doc["calls"][1].pop("key")
        self.assertEqual(
            assess(self.doc, self.refs, 15)["spoken"]["pass"]["matched"], 0
        )

    def test_unsupported_future_or_cross_scene_call_is_an_error(self):
        for patch in ({"at": 0.2}, {"scene": 2}, {"src": -1}, {"src": 1}):
            c = self.doc["calls"][0]
            old = c.copy()
            c.update(patch)
            with self.assertRaises(ValueError):
                assess(self.doc, self.refs, 15)
            self.doc["calls"][0] = old

    def test_no_made_up_reception(self):
        self.assertEqual(movement([1.1, 2.6, 0.3]), "freed")
        self.assertEqual(movement([3, 0.55, 0.5]), "closed")
        self.assertIsNone(movement([None, 2.8, 0.1]))
        self.assertIsNone(movement([3, 1, None]))
        self.assertIsNone(movement([2.5, 1.35, 0.4]))
