"""Fixed-box camera replay. Includes absence, edge, air, and numeric control cases."""
from __future__ import annotations
from copy import deepcopy
import unittest

import numpy as np

import camera_pack as aggregate
import camera_resize as resize
import camera_video as replay
from court_uncertainty import GameDraws
from football.pitch import POINTS

H=np.diag([.1,.1,1.])


def frame(state="play"):
    return dict(scene=1,state=state,t=0.,p=[[4,"H","player",100,110,120,130,81.,33.],
                           [11,"A","player",300,310,320,330,32.,17.]],
                b=[8.,19.,.5,"expert",9.,7.],owner=None,map=True)


class Replay(unittest.TestCase):
    def test_cadences_use_same_image_numbers(self):
        self.assertEqual(len(replay.COMMON),90)
        self.assertEqual(len(replay.data_mask("full")),180)
        overlap=[i for i in replay.COMMON if replay.INDICES["standard"][i]==replay.INDICES["detail"][i]]
        self.assertEqual(len(overlap),60)
        self.assertIn(0,overlap)

    def test_screen_coordinates_immutable(self):
        original=frame()
        untouched=deepcopy(original)
        moved=replay.relocate(original,H,"gate")
        self.assertEqual(original,untouched)
        self.assertEqual(moved["p"][0][-2:],[11.,13.])
        self.assertEqual(moved["p"][1][-2:],[31.,33.])
        self.assertEqual(moved["b"][-2:],[.8,1.9])
        for a,b in zip(original["p"],moved["p"],strict=True):self.assertEqual(a[:7],b[:7])
        self.assertIs(replay.relocate(original,H,"app"),original)
        self.assertIs(replay.relocate(original,None,"fallback"),original)
        self.assertEqual(replay.relocate(original,H,"fallback"),moved)

    def test_no_new_outputs_on_unavailable_or_rejected_inputs(self):
        close=frame("close")
        self.assertIs(replay.relocate(close,H,"gate"),close)
        live=frame()
        missing=replay.relocate(live,None,"gate")
        self.assertFalse(missing["map"])
        self.assertTrue(all(len(p)==7 for p in missing["p"]))
        self.assertEqual(missing["b"],live["b"][:4])
        live["b"]=[12,17,.88,"air"]
        self.assertEqual(replay.relocate(live,H,"gate")["b"],live["b"])
        self.assertEqual(replay.relocate(dict(live,b=[]),H,"gate")["b"],[])

    def test_fallback_is_entire_frame_not_per_person(self):
        h=np.diag([.5,.2,1])
        changed=replay.relocate(frame(),h,"fallback")
        self.assertEqual(len(changed["p"][0]),9)
        self.assertEqual(len(changed["p"][1]),7)

    def test_diagnostic_uses_scaled_reference_foot(self):
        current=frame()
        a=dict(role="player",id=17,side="left",point=[11.,13.],box=[150.,165.,30.,30.])
        b=dict(role="player",id=32,side="right",point=[31.,33.],box=[450.,465.,30.,30.])
        label=dict(objects=[a,b],camera=True)
        t=replay.match.pair(0,label,current)
        match=replay.adjust(t,H,"gate")
        self.assertEqual(set(match.pairs),{17,32})
        total,e=replay.truth_control(match,H)
        self.assertEqual((total["bothGood"],total["bothInside"],total["paired"]),(2,2,2))
        np.testing.assert_allclose(e,np.zeros((2,3)))
        match.pairs[17][7:]=[70.,32.]
        total,e=replay.truth_control(match,H)
        self.assertEqual((total["one"],total["other"],total["refMoved"]),(1,0,1))
        self.assertEqual(current,frame())

    def test_pair_transitions(self):
        a={"best":{1,2,3},"sameBest":{1,2}}
        b={"best":{2,3,4},"sameBest":{3}}
        p=replay.shape_changes(b,a,5)
        self.assertEqual(p["best"],dict(ref=5,both=2,new=1,lost=1,neither=1))
        self.assertEqual(p["sameBest"]["new"],1)
        self.assertEqual(p["sameBest"]["lost"],2)
        with self.assertRaises(ValueError):replay.shape_changes(a,b,3)

    def test_fractional_events_not_truncated(self):
        b=aggregate.fractional_delta(GameDraws(1),[(.76,1)],[(.15,1)])
        self.assertAlmostEqual(b["change"],.61)
        np.testing.assert_allclose(b["interval"],[.61,.61])
        self.assertIsNone(aggregate.fractional_delta(GameDraws(2),[(0,0)]*2,[(0,0)]*2)["change"])
        self.assertEqual([aggregate.rank(s)for s in (None,-1,0,48,77,92)],list(aggregate.RISK))

    def test_resize_only_pairs_by_landmark_name(self):
        self.assertEqual(resize.correspondence(POINTS[:3]).tolist(),[0,1,2])
        with self.assertRaises(ValueError):resize.correspondence(np.asarray([[50.,30.]]))
        with self.assertRaises(ValueError):resize.correspondence(np.repeat(POINTS[[0]],2,axis=0))
        # Exact same set of locations under the wrong names must not earn credit.
        pixels=np.array([[300.,70.],[200.,190.]])
        class Label:
            metres=POINTS[:2]
        r=Label()
        r.pixels=pixels
        key=np.zeros((32,3))
        key[:2,:2]=pixels[::-1]
        key[:2,2]=.51
        total,matched,placed=resize.measure(dict(matrix=None,key=key,score=.9),r)
        self.assertEqual((total["given"],total["ten"],total["located"]),(2,0,0))
        self.assertFalse(any(matched))
        self.assertFalse(any(placed))


if __name__=="__main__":
    unittest.main()

