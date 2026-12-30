import unittest

from watch_pitch_mix import pairs


def sample(n, count, *, speed="91.5", code="FF", player="9", outs="1"):
    return dict(game_pk="1", at_bat_number="2", pitch_number=str(n), pitcher=player,
                inning="1", inning_topbot="Bot", outs_when_up=outs, batter="10",
                balls=count[0], strikes=count[1], pitch_type=code, release_speed=speed)


class PitchMix(unittest.TestCase):
    def test_both_counts_must_change(self):
        data = [sample(i+1, c) for i, c in enumerate(["00", "01", "02", "02", "12", "22", "32"])]
        self.assertEqual([len(a) for a in pairs(data, "mph", True)], [2, 2, 3])
        self.assertEqual([len(a) for a in pairs(data, "mph", False)], [2, 3, 4, 5, 5, 5])

    def test_missing_pitch_or_radar_splits_run(self):
        one = sample(1, "00")
        three = sample(3, "20")
        four = sample(4, "21")
        for middle in ([], [sample(2, "10", speed="NA")], [sample(2, "10", speed="99.5")],
                       [sample(2, "10", player="13")], [sample(2, "10", outs="2")]):
            self.assertEqual(list(pairs([one, *middle, three, four], "mph", True)), [])
        rows = [one, sample(2, "10", speed="99.5"), three, four]
        self.assertEqual(len(list(pairs(rows, "kmh", True))), 2)

    def test_integer_caption_uses_source_units(self):
        a, b = next(pairs([sample(1, "00"), sample(2, "10", speed="80.6")], "mixed", False))
        self.assertEqual(a, ("mph", 92, "FF", 91.5))
        self.assertEqual(b, ("kmh", 130, "FF", 80.6))
