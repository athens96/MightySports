import unittest
from watch_orientation import score


class Orientation(unittest.TestCase):
    def test_spectator_axis_counts_visible_arrows_and_abstentions(self):
        from watch_passes import score_direction
        data = {
            "전반": dict(samples=10, wait=2, keeper=[1,4], field=[0,3]),
            "후반": dict(samples=12, wait=1, keeper=[8,0], field=[2,1]),
        }
        result = score_direction(data,[1,-1])
        self.assertEqual(result["samples"],22)
        self.assertEqual((result["wrong"],result["shown"]),(2,19))
        self.assertEqual((result["keeper"],result["keeper_wrong"]),(13,1))
        self.assertEqual((result["field"],result["field_wrong"]),(6,1))
        self.assertEqual(score_direction({},[-1,1])["shown"],0)
        with self.assertRaises(ValueError):
            score_direction({"추가":data["전반"]},[1,-1])
        data["전반"]["samples"] += 1
        with self.assertRaises(ValueError):
            score_direction(data,[1,-1])

    def test_counts_wrong_direction_switches_and_abstention_separately(self):
        data = dict(
            updates=23,
            unknown=3,
            byPeriod={
                "전반": dict(observations=9, left=1, right=6, wait=2, switches=1),
                "후반": dict(observations=11, left=7, right=0, wait=4, switches=0),
            },
        )
        result = score(data, [1, -1])
        self.assertEqual(
            (result["shown"], result["wrong"], result["flipped"]), (14, 1, 1)
        )
        self.assertEqual(score(data, [-1, 1])["wrong"], 13)
        with self.assertRaises(ValueError):
            score(data, [1, 0])
        with self.assertRaises(ValueError):
            score({**data, "updates": 19}, [1, -1])
