import unittest

from watch_light import count


class Ring(unittest.TestCase):
    def setUp(self):
        self.frames = [
            dict(objects=[{"role":"ball","box":[90,90,12,12]}]),
            dict(objects=[{"role":"ball","box":[114,90,12,12]}]),
            dict(objects=[]),
            dict(objects=[{"role":"ball","box":[90,90,12,12]}]),
        ]

    def test_a_ring_can_be_close_without_being_in_the_box(self):
        stats = count(self.frames, [[0,0,64,64],[1,0,64,64],[2,1,64,64]])
        self.assertEqual((stats["shown"], stats["withLabel"], stats["inside"], stats["near"]), (3,2,1,2))
        self.assertEqual((stats["native"], stats["labelled"], stats["unscored"]), (4,3,1))
        self.assertEqual((stats["sequences"],stats["under200"]), (1,1))

    def test_no_future_positions_reversed_duplicate_or_invalid_points(self):
        for test in [[[0,1,64,64]], [[1,0,64,64]]*2, [[3,1,-1,64]], [[4,1,64,64]]]:
            with self.assertRaises(ValueError):
                count(self.frames,test)
