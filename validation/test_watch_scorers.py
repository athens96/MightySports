import unittest

from watch_scorers import check


class BannerAudit(unittest.TestCase):
    def setUp(self):
        self.sheet = {
            "goals": [
                {"side": "H", "minute": "7", "player": "Alex Kim"},
                {"side": "A", "minute": "90+2", "player": "Jo Lee"},
            ],
            "score": [1, 1],
        }
        self.a = {
            "type": "goal",
            "score": [1, 0],
            "player": "ALEX KIM",
            "side": "H",
            "minute": "7'",
            "t": 0.3,
            "known": 1,
        }
        self.b = {
            "type": "goal",
            "score": [1, 1],
            "player": "JO LEE",
            "side": "A",
            "minute": "90+2'",
            "t": 9,
            "known": 10,
        }

    def test_all_goals_must_match_with_time_name_score_and_side(self):
        self.assertTrue(check([self.a, self.b], self.sheet))
        for values in (
            {"type": "score"},
            {"side": "H"},
            {"minute": "90'"},
            {"player": "JOLEE"},
            {"known": 8},
            {"score": [2, 0]},
        ):
            self.assertFalse(check([self.a, self.b | values], self.sheet))
        for altered in ([self.a], [self.a, self.b, self.b], [self.b, self.a]):
            self.assertFalse(check(altered, self.sheet))

    def test_negative_cases_need_zero_events(self):
        self.assertTrue(check([], None))
        self.assertFalse(check([self.a], None))
