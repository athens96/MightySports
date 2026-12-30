"""Independent checks of player-label continuity over a fixed source interval."""
from types import SimpleNamespace
import unittest

from watch_pointer import compare


def shot(t, pairs, scene=1):
    return SimpleNamespace(
        observed={"scene": scene, "t": t},
        pairs={key: [val] for key, val in pairs.items()},
        athletes=[{"id": 7}, {"id": 8}],
    )


def example():
    return [
        shot(0, {7: 19, 8: 43}),
        shot(.2, {7: 19, 8: 43}),
        shot(.3, {7: 19}),
        shot(.4, {7: 43, 8: 19}),
    ]


class PointerTests(unittest.TestCase):
    def test_origin_required_and_lost_tracks_remain_in_denominator(self):
        film = example()
        check = [[0,19,[1,2,3]],[0,43,[1,2,3]],[0,9,[1]]]
        out = compare(check, film)
        self.assertEqual(out["offered"],3)
        self.assertEqual(out["shown"], 7)
        self.assertEqual(out["origin"], 2)
        self.assertEqual(out["opportunities"], 6)
        self.assertEqual(out["matched"], 5)
        self.assertEqual(out["stable"], 3)
        self.assertEqual(out["changed"], 2)
        self.assertEqual(out["ever_changed"], 2)
        self.assertEqual(compare([[0,19,[]]],film)["opportunities"],3)

    def test_a_cut_ends_the_trial(self):
        film=example()
        film[3].observed["scene"]=3
        self.assertEqual(compare([[0,19,[1]]],film)["opportunities"],2)
        with self.assertRaises(ValueError):
            compare([[0,19,[1,2,3]]],film)
        with self.assertRaises(ValueError):
            compare([[0,19,[2,1]]],film)
        with self.assertRaises(ValueError):
            compare([[0,19,[1]],[0,19,[2]]],film)

    def test_ground_marker_is_scored_against_the_original_player(self):
        film=example()
        for row in film:
            row.athletes[0]["box"]=[120,150,60,150]  # bottom centre at 100,200 in 720p
            row.athletes[1]["box"]=[240,150,60,150]
        anchors=[[1,100,200,20,6],[2,100,214,20,6],[3,180,200,20,6]]
        check=[[0,19,[1,2,3],anchors],[0,77,[1],anchors[:1]]]
        out=compare(check,film)
        self.assertEqual(out["boots"],4)
        self.assertEqual(out["boot_visible"],3)
        self.assertEqual(out["boot_stable"],2)
        self.assertEqual(out["boot_inside"],1)
        self.assertEqual(out["boot_near"],2)
        self.assertEqual(out["boot_ten_px"],1)
        self.assertEqual(out["boot_changed"],1)
        for bad in ([[1,2,3,0,6]],[[3,200,300,20,7]],anchors[:1]*2,[[1,1290,10,8,9]]):
            with self.assertRaises(ValueError):
                compare([[0,19,[1,2],bad]],film)
