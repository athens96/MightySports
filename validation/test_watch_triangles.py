"""Keep a hypothetical path separate from the match provider's passes."""
import unittest

import common  # Initialise the same local modules as the scoring entry point.
from watch_passes import score_passes


class FlowSpace(unittest.TestCase):
    def test_only_count_measured_receipts_in_the_repeated_pattern(self):
        events=[dict(id=str(i),side="A",track=i,other=i+1,scene=1,
                     **{"from":2*i},t=2*i+1,known=2*i+1.1) for i in range(4)]
        flow=dict(scene=1,side="A",at=7.1,t=7.4,ref=["0","1","2","3"],hits=[True,False,True,True],
                  space=dict(kind="closed",covered=3,room=2,near=1,
                             receipts=[dict(at=1,gap=5),None,dict(at=5,gap=6),dict(at=7,gap=1.5)]))
        def score(f):
            return score_passes(events,[],[events[0],events[3]],True,[f])
        report=score(flow)
        self.assertEqual(report["flow_receipts"],3)
        self.assertEqual(report["flow_receipts_linked"],2)
        self.assertEqual(report["flow_closed"],1)
        for patch in [dict(covered=4),dict(near=2),dict(kind="opened")]:
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                score({**flow,"space":{**flow["space"],**patch}})
        flow["space"]["receipts"][-1]["at"]=7.3
        with self.assertRaises(ValueError):
            score(flow)


class FlankCheck(unittest.TestCase):
    def test_each_endpoint_needs_its_own_link_and_question(self):
        events=[dict(id=str(i),side="A",track=i,other=i+1,scene=1,
                     **{"from":6*i},t=6*i+1,known=6*i+1.1) for i in range(2)]
        first=dict(scene=1,side="A",phase="패스 연결",t=1.2,ref=["0"],
                   flank=dict(id="0",name="왼쪽",gap=2,at=1))
        next_row=dict(scene=1,side="A",phase="오른쪽에서 받을 때",t=7.5,ref=["0","1"],
                      answerAt=1.2,reply="반대편 전개",pair=True,
                      flank=dict(id="1",name="오른쪽",gap=6.5,at=7))
        def report(second,labels):
            return score_passes(events,[first,second],labels,True)
        out=report(next_row,events[1:])
        self.assertEqual((out["flanks"],out["flank_replies"],out["flank_linked"]),(1,1,0))
        self.assertEqual(report(next_row,events)["flank_linked"],1)
        for patch in [dict(pair=False),dict(answerAt=1.3),dict(ref=["0","0"]),
                      dict(flank={**next_row["flank"],"name":"왼쪽"}),
                      dict(flank={**next_row["flank"],"at":7.2})]:
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                report({**next_row,**patch},events)


class OutletCheck(unittest.TestCase):
    def setUp(self):
        self.opener=dict(t=1,scene=1,side="A",phase="측면 전개",
                         play=dict(owner=1,attack="A",option=3))
        self.delivery=dict(owner=1,to=2,step=1,side="A",contact=1.5,received=2.1,matched=False)
        self.reply=dict(t=4,at=2.4,scene=1,side="A",phase="패스 연결",
                        answerAt=1,reply="패스 후보",ref=["p"],delivery=self.delivery,overlay=True)
        self.detected=dict(id="p",scene=1,side="A",track=1,other=2,
                           **{"from":1.5},t=2.1,known=2.4)

    def run_case(self,labels):
        return score_passes([self.detected],[self.opener,self.reply],labels,True)

    def test_choice_is_verified_against_the_pass_that_happened(self):
        result=self.run_case([self.detected])
        self.assertEqual((result["outlets"],result["outlet_other"],result["outlet_linked"],
                          result["outlet_overlays"]),(1,1,1,1))
        self.assertEqual(self.run_case([{**self.detected,"other":3}])["outlet_linked"],0)
        self.opener["play"]["option"]=2
        self.delivery["matched"]=True
        self.assertEqual(self.run_case([self.detected])["outlet_same_linked"],1)

    def test_other_scene_time_or_player_is_not_an_answer(self):
        for patch in [dict(owner=2),dict(step=2),dict(to=3),dict(side="H"),dict(matched=True),
                      dict(contact=1),dict(received=2.9)]:
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                score_passes([self.detected],[self.opener,{**self.reply,"delivery":{**self.delivery,**patch}}],[],True)
        for patch in [dict(answerAt=1.1),dict(scene=2),dict(side="H"),dict(at=2.2),dict(ref=[])]:
            with self.subTest(patch=patch),self.assertRaises(ValueError):
                score_passes([self.detected],[self.opener,{**self.reply,**patch}],[],True)


class TriangleCheck(unittest.TestCase):
    def setUp(self):
        self.first=dict(id="p",scene=1,side="A",track=1,other=3,**{"from":1.4},t=2,known=2.3)
        self.last=dict(id="q",scene=1,side="A",track=3,other=7,**{"from":2.2},t=3,known=3.3)
        self.head=dict(t=1,scene=1,side="A",triangle=dict(actors=[1,3,7]),phase="삼각 패스 선택지")
        self.reply=dict(t=4,at=3.3,scene=1,side="A",answerAt=1,reply="삼각 패스",phase="연속 패스",
                        ref=["p","q"],delivery=dict(step=2,owner=3,to=7,side="A",matched=True))

    def run_case(self,labels):
        return score_passes([self.first,self.last],[self.head,self.reply],labels,True)

    def test_each_pass_needs_matching_time_and_players(self):
        got=self.run_case([self.first,self.last])
        self.assertEqual(got["triangles"],1)
        self.assertEqual(got["triangle_replies"],1)
        self.assertEqual(got["triangle_same"],1)
        self.assertEqual(got["triangle_linked"],1)
        for diff in [dict(other=2),dict(track=4),dict(t=3.8),dict(scene=2)]:
            self.assertEqual(self.run_case([self.first,{**self.last,**diff}])["triangle_linked"],0)
        self.assertEqual(self.run_case([self.last])["triangle_linked"],0)

    def test_different_route_only_reports_the_steps_that_happened(self):
        self.first.update(other=5)
        self.reply.update(ref=["p"],delivery=dict(step=1,owner=1,to=5,side="A"))
        got=self.run_case([self.first])
        self.assertEqual((got["triangle_replies"],got["triangle_same"],got["triangle_linked"]),(1,0,1))
        self.reply["delivery"]["matched"]=True
        with self.assertRaises(ValueError):
            self.run_case([self.first])

    def test_wrong_question_order_or_team_cannot_be_used(self):
        for patch in [dict(scene=2), dict(answerAt=2),dict(ref=["q"]),dict(at=1)]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                score_passes([self.first,self.last],[self.head,{**self.reply,**patch}],[],True)

    def test_direct_and_return_are_different_from_a_completed_triangle(self):
        self.last["other"] = 1
        self.reply["delivery"] = dict(step=2,owner=3,to=1,side="A",returned=True)
        got=self.run_case([self.first,self.last])
        self.assertEqual((got["triangle_returned"],got["triangle_returned_linked"],got["triangle_same"]),(1,1,0))
        self.assertEqual(self.run_case([self.first])["triangle_returned_linked"],0)
        self.first["other"] = 7
        self.reply.update(ref=["p"],delivery=dict(step=1,owner=1,to=7,side="A",direct=True))
        got=self.run_case([self.first])
        self.assertEqual((got["triangle_direct"],got["triangle_direct_linked"],got["triangle_same"]),(1,1,0))
        for change in [dict(returned=True), dict(direct=False), dict(matched=True)]:
            self.reply["delivery"] = dict(step=1,owner=1,to=7,side="A",direct=True) | change
            with self.assertRaises(ValueError):
                self.run_case([self.first])
