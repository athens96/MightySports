import unittest

from watch_tennis import assess, path_class


class Checks(unittest.TestCase):
    def setUp(self):
        self.raw = {
            "stats": {"flags": 0, "spoken": 1},
            "shots": [
                {"t": 1, "known": 1.2, "side": "near"},
                {"t": 2, "known": 2.2, "side": "far"},
            ],
            "matches": [
                {"start": 0, "end": 1, "usable": True, "known": 2.2, "kind": "cross"}
            ],
            "calls": [
                {"src": 0, "t": 3, "at": 2.2, "kind": "cross", "phase": "크로스코트"}
            ],
        }
        self.pose = {1: {"side": "near", "y": 2}, 2: {"side": "far", "y": 9}}

    def test_adjacent_only(self):
        s = assess(self.raw, 5, {0: 1, 1: 2}, self.pose)
        self.assertEqual(
            (s["spokenRoute"], s["adjacent"], s["poseConnections"], s["direction"]),
            (1, 1, 1, 1),
        )
        s = assess(self.raw, 5, {0: 1, 1: 3}, self.pose)
        self.assertEqual(
            (s["spokenRoute"], s["adjacent"], s["poseConnections"]), (1, 0, 0)
        )

    def test_no_pose_does_not_grade(self):
        s = assess(self.raw, 5, {0: 1, 1: 2}, {})
        self.assertEqual(
            (s["spokenRoute"], s["adjacent"], s["poseConnections"]), (1, 1, 0)
        )

    def test_unobserved_exchange_and_future_fail(self):
        for patch in ({"usable": False}, {"known": 2.3}, {"start": 2}):
            item = self.raw["matches"][0]
            before = item.copy()
            item.update(patch)
            with self.assertRaises(ValueError):
                assess(self.raw, 5, {0: 1, 1: 2}, self.pose)
            self.raw["matches"][0] = before

    def test_contact_positions_are_not_bounces(self):
        self.assertEqual(path_class(1.4, 1.8), "line")
        self.assertEqual(path_class(8.4, 2.2), "cross")
        self.assertEqual(path_class(4.8, 4.7), "middle")

    def test_three_touches_must_be_an_uninterrupted_reply_to_a_displayed_line(self):
        shots = self.raw['shots']
        shots.append(dict(t=3, known=3.2, side="near"))
        self.raw['matches'].append(dict(start=1, end=2, usable=True, known=3.2, kind="line"))
        self.raw['calls'][0]['t'] = 2.3
        self.raw['calls'].append(dict(src=1,t=5,at=3.2,kind="line",prior=0,asked=2.3,overlay=True))
        self.raw['stats']['spoken']=2
        poses = {**self.pose, 3:dict(side="near", y=9)}
        for pos,truth in [(3,1),(4,0)]:
            stats = assess(self.raw,5,{0:1,1:2,2:pos},poses)
            self.assertEqual(stats['triples'],1)
            self.assertEqual(stats['consecutive'],truth)
            self.assertEqual(stats['tripleDirections'],truth)
        for patch in (dict(prior=1), dict(asked=2.4), dict(asked=3.0)):
            before = self.raw['calls'][1]
            self.raw['calls'][1] = {**before, **patch}
            with self.assertRaises(ValueError):
                assess(self.raw,5,{0:1,1:2,2:3},poses)
            self.raw['calls'][1] = before
