"""Small fixtures for invariants only. Not part of the tennis performance data."""
from __future__ import annotations

import unittest
from unittest.mock import patch

import numpy as np

import tracknet_align as align
import tracknet_arcs as arcs
import tracknet_labels as labels
import tracknet_replay as replay
import tracknet_score as score
import tracknet_source as origin
from courts.detector import Box

M = labels.Mark
E = labels.Interval


def sample(j, mapped=True):
    return dict(t=round(j/30, 4), scene=1, status="play" if mapped else "unmapped",
                players=[dict(id="a", x=3 if mapped else None, y=4, side="A")],
                ball=dict(x=2, y=3, q=.35, u=.5, v=.5, w=.01, source="motion"),
                contact=dict(id="a", q=.4))


class Reference(unittest.TestCase):
    def parse(self, s, n=1):
        return labels.parse(",".join(labels.HEADER)+"\n"+s, n)

    def test_only_contiguous_like_marks_collapse(self):
        q = [M(2, (40,30), code) for code in ("1","1","2","2","1","0","1","4")]
        self.assertEqual(labels.events(q), [E(0,1,"H"), E(2,3,"B"), E(4,4,"H"), E(6,6,"H")])

    def test_screen_exit_can_retain_event_but_not_coordinates(self):
        row = self.parse("0000.jpg,0,,,2")
        self.assertEqual(row, [M(0,None,"2")])
        self.assertEqual(labels.events(row), [E(0,0,"B")])
        self.assertRaises(ValueError, self.parse, "0000.jpg,0,403,600,2")

    def test_closed_boundary_accepted_wrong_clock_rejected(self):
        self.assertEqual(self.parse("0000.jpg,3,103,720,0")[0].xy, (103,720))
        for s in ("0000.jpg,1,103,721,2", "0000.jpg,2,,,1", "0002.jpg,1,400,620,1"):
            self.assertRaises(ValueError, self.parse, s)

    def test_clock_must_be_discrete(self):
        self.assertEqual(align.tick(np.array([.2,1.1])), [6,33])
        self.assertRaises(ValueError, align.tick, np.array([.201]))

    def test_event_assignment_uses_admissible_cardinality(self):
        refs = [E(0,1,"H"), E(7,8,"H")]
        self.assertEqual(labels.match([6,9],refs,6), {0:0,1:1})
        self.assertEqual(labels.match([1,8],refs,0), {0:0,1:1})
        self.assertEqual(len(labels.match([0,1],refs,0)),1)
        self.assertEqual(labels.match([],refs),{})
        self.assertEqual(labels.match([1],[]),{})

    def test_other_bounce_outside_shot_is_not_a_match(self):
        q = align.compare_clock([25,40,42], 12,40,[E(25,26,"B"),E(40,42,"B")])
        self.assertEqual(q,dict(bounds=1,exact=1,near=1))

    def test_calibrated_ankles_must_both_be_visible(self):
        pose=np.array([[480.,260.,.91]]*23)
        # Pinhole-free plane for this test, centered at pixel 500, y=260.
        proj=np.array([[0,20,0,500],[-20,0,0,260],[0,0,0,1.]])
        with patch.object(align, "ace", side_effect=lambda i,k:proj if k=="Mint" else np.eye(4)):
            self.assertIsNone(align.reference_pose(4,pose))
            pose[:,1]=60.
            self.assertEqual(align.reference_pose(4,pose)["side"],"near")
            pose[15,2]=.3
            self.assertIsNone(align.reference_pose(4,pose))

    def test_invalid_camera_depth_fails(self):
        self.assertRaises(ValueError, origin.project, np.zeros((3,4)), [(1,2)])


class Engine(unittest.TestCase):
    def test_frame_cache_has_no_caller_mutation_or_cross_model_aliasing(self):
        class Probe:
            def predict(self,k,im):
                return [Box("person",(2,3,4,5),.9,k,np.ones((17,3)))]
        q = replay.PerRally(Probe())
        pixels = np.zeros((16,20,3), np.uint8)
        p = q.predict("rtmo", pixels)[0]
        p.translate(6,9)
        same = q.predict("rtmo", pixels)[0]
        self.assertEqual(same.bounds,(2,3,4,5))
        self.assertEqual(same.joints[0,0],1)
        q.predict("movenet", pixels)
        pixels[0,0,2]=255
        q.predict("rtmo", pixels)
        q.predict("rtmo", pixels.reshape(20,16,3))
        self.assertEqual(dict(q.count),dict(rtmo=3,rtmo_same=1,movenet=1))

    def test_no_geometry_in_bare_run(self):
        self.assertFalse(replay.settings("bare", origin.MANUAL[7,7]).anchors)
        self.assertEqual(replay.settings("default", origin.MANUAL[7,7]).fps, 15)
        self.assertEqual(replay.settings("sparse", origin.MANUAL[7,7]).fps, 5)

    def test_only_clear_and_faint_form_the_position_denominator(self):
        marks = [M(j,(640,360) if j else None,"0") for j in range(4)]
        doc = dict(frames=[sample(t) for t in range(4)],
                   candidates=[[], [], [[640,360,.31]], [[640,360,.41]]])
        row=score.ball_metrics(doc,marks)
        self.assertEqual((row["pred"],row["ref"],row["px8"],row["hiddenHits"]),(3,2,2,1))
        self.assertEqual((row["proposal"],row["gained"],row["outsideCalls"]),(1,1,1))

    def test_missing_samples_and_discarded_candidate(self):
        f=sample(2)
        f["ball"]=None
        doc=dict(frames=[sample(0),f],candidates=[[],[[640,360,.1]]])
        row=score.ball_metrics(doc,[M(1,(640,360),"0")]*4)
        self.assertEqual((row["pred"],row["ref"],row["fullVisible"],row["lost"]),(1,2,4,1))

    def test_no_label_channel_in_reference_input(self):
        a=[M(v,(60,90),"1") for v in (1,2,3)]
        b=[M(v,(60,90),"2") for v in (1,2,3)]
        self.assertEqual(arcs.provider(a), [[90,135],[90,135],None])
        self.assertEqual(arcs.provider(a),arcs.provider(b))

    def test_five_hz_cannot_supply_the_temporal_span(self):
        self.assertEqual(score.depth([sample(i) for i in range(0,30,6)],2),4)
        self.assertEqual(score.depth([sample(i) for i in range(0,10,2)],2),6)
        self.assertEqual(score.depth([sample(i) for i in [0,2,7,9,10]],2),5)

    def test_splice_must_not_borrow_support(self):
        frames = [sample(i) for i in range(5)]
        frames[1]["scene"] = 0
        self.assertEqual(score.depth(frames,2),4)
        frames[2]["contact"]["q"]=.39
        self.assertEqual(score.depth(frames,2),3)

    def test_residual_opposite_class_is_counted_once(self):
        q = [dict(frame=t,known=t+4) for t in (1,3,5)]
        v, matches = score.match_calls(q,[E(0,1,"H"),E(1,2,"B")],"H")
        self.assertEqual((v["exact"],v["opposite"],v["tp"],len(matches)),(1,1,1,1))
        self.assertEqual(matches[0]["delay"],4)

    def test_adjacency_rejects_a_skipped_reference(self):
        q = [dict(exchange=dict(sent=0,received=2,**{"from":"a"},to="b",usable=True,kind="cross"))]
        assigned = {0:dict(frame=0,who="a",position=[1,2]),2:dict(frame=60,who="b",position=[22,8])}
        row=score.routes(q,[1,2,3],{},assigned)
        self.assertEqual((row["pairs"],row["usable"],row["adjacent"],row["kept"]),(1,1,0,0))

    def test_serve_pose_not_used_for_route_agreement(self):
        q = [dict(exchange=dict(sent=0,received=2,**{"from":"a"},to="b",usable=True,kind="cross"))]
        assigned = {0:dict(frame=0,who="a",position=[1,2]),1:dict(frame=60,who="b",position=[22,8])}
        data = {0:dict(serving=True,pose=dict(side="near",y=2)),1:dict(serving=False,pose=dict(side="far",y=8))}
        a=score.routes(q,[1,2],data,assigned)
        self.assertEqual((a["kept"],a["dirRef"]),(1,0))
        data[0]["serving"]=False
        self.assertEqual(score.routes(q,[1,2],data,assigned)["dirAgree"],1)


if __name__ == "__main__":
    unittest.main()
