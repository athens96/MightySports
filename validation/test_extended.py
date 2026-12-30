"""Tests for denominators, event isolation and the measurement probes.

Small constructed cases in this file are never included in the real-world
summary. Run alongside test_validation.py before rendering either report.
"""
from collections import Counter
from copy import deepcopy
import math
import sys
import unittest
import numpy as np

import align_check
import broadcast_controls
import decision_trace
import layout
import mot
import mot_detail
import score_broadcast
import score_layout
import score_marks
import score_rally
import score_remap
import score_style
import tennis_context
from football.game import PlayLog


class Inputs(unittest.TestCase):
    def test_seals_without_downloading_the_data(self):
        # Input-dependent seal checks are in the full release tests.
        from common import HERE, file_hash, load
        from mark_transfer import SEAL
        from rally import SEAL as tennis
        for name, signature in (("review",score_broadcast.SEAL_SHA),("racket",tennis),("mark",SEAL)):
            path=HERE/(name+"_seal.json")
            self.assertEqual(file_hash(path),signature)
            for key,d in load(path)["sha256"].items():
                self.assertEqual(file_hash(HERE/key),d)

    def test_time_grid_is_left_causal_in_every_cell(self):
        for n in (1,7,25,47,481,888):
            intervals=broadcast_controls.grid
            self.assertEqual(list(intervals(n,6)),list(mot.samples(n,False)))
            self.assertEqual(list(intervals(n,10)),list(mot_detail.grid(n)))
            for hz in (5,6,10,25):
                seen=list(intervals(n,hz))
                self.assertEqual(len(seen),len(set(i for i,t in seen)))
                self.assertEqual([i for i,t in seen if t.is_integer()],list(range(1,n+1,25)))
                self.assertTrue(all(1<=i<=n and -1e-8<=t-(i-1)/25<.04 for i,t in seen))
        for n,hz in [(20,0),(0,6),(5,30)]:
            with self.assertRaises(ValueError):
                list(broadcast_controls.grid(n,hz))

    def test_clock_and_both_actors_are_required(self):
        r=dict(passer=8,receiver=4,t=1.5,**{"from":.5})
        self.assertEqual(score_broadcast.treatments([r],[r]),{0:0})
        self.assertEqual(len(score_broadcast.treatments([r,r],[r])),1)
        for key,value in (("passer",None),("receiver",8),("t",2.2),("from",1.11)):
            self.assertFalse(score_broadcast.treatments([dict(r,**{key:value})],[r]))
        self.assertEqual(score_broadcast.treatments([dict(r,passer=None)],[r],timing=True),{0:0})

    def test_snapshots_shift_the_correct_team_only(self):
        def setup(index,side,formation):
            return dict(index=index,period=1,team=dict(id=side),tactics=dict(formation=formation),
                        type=dict(name="Starting XI" if index<=2 else "Tactical Shift"))
        def play(i):
            return dict(index=i,id=str(i),type=dict(name="Pass"),period=1,team=dict(id=1),location=[30,40],
                        timestamp="00:00:01.120",**{"pass":{}})
        def frame(i):
            return dict(event_uuid=str(i),freeze_frame=[dict(actor=True,teammate=True,keeper=False,location=[30,40])])
        events=[setup(1,1,433),setup(2,2,442),play(3),setup(4,2,532),play(5),play(6)]
        rows,batch,counts=layout.registered(events,[frame(3),frame(5)])
        self.assertEqual(counts['missing'],1)
        self.assertEqual(counts['changes'],1)
        self.assertEqual([q["defence"]["label"]for q in rows],["4-4-2","5-3-2"])
        self.assertEqual([q["attack"]["label"]for q in rows],["4-3-3","4-3-3"])
        for f,sign,sides in batch:
            self.assertIsNone(f["owner"])
            self.assertEqual(f["b"],[])
            self.assertFalse("label"in f or "tactics"in f)
            self.assertEqual((sign,sides),(1,["H","A"]))

    def test_multiple_and_unsupported_plans(self):
        labels=["4-4-2","4-3-3","3-5-2"]
        model=dict(n=10,top=labels,weak=False,close=True,met=labels)
        score=score_layout.blank(score_layout.FIELDS)
        for ref,outcome in (("4-4-2",model),("5-4-1",model),("3-5-2",dict(n=9)),("3-5-2",None)):
            score_layout.add(score,ref,outcome,labels)
        self.assertEqual([score[k] for k in ("labelled","supported","ranked","comparable","top1","every","decided")],
                         [4,3,2,1,1,1,0])
        s=Counter()
        for i in (1,2,3,4):
            score_layout.diagnostic(s,"4-4-2",{"4-4-2":3,"4-3-3":2,"3-5-2":4},i)
        self.assertEqual((s["n"],s["met"],s["alone"],s["wrongOnly"],s["all"]),(4,2,0,1,1))



class Evidence(unittest.TestCase):
    def test_changes_to_ordering_count_separately(self):
        def row(names):
            return [1,1,2,names]
        q=score_style.compare(row(["A"]),row(["A","B"]),row(["B"]))
        self.assertEqual((q["coLead"],q["kept"],q["adjacent"],q["persists"]),(1,0,1,0))
        self.assertEqual(score_style.compare(row(["A"]),row(["C"]),None)["other"],1)
        self.assertEqual(score_style.compare(row(["A"]),row(["B","C"]),None)["tieLost"],1)
        with self.assertRaises(ValueError):
            score_style.check(Counter(seenOnlyLead=1,kept=1,other=1))

    def test_geometry_and_wobble_are_different(self):
        old=np.eye(3)
        new=old.copy()
        new[0,2]=8
        cameras=[
            dict(i=3,mapped=True,t=.2,moving=old,matrix=old,scene=1,updated=False,checked=False),
            dict(i=5,mapped=True,t=.3,moving=old,matrix=new,scene=1,updated=True,checked=True),
        ]
        boxes={k:[k,2,4,7] for k in range(6)}
        poses={3:boxes,5:boxes}
        frames=[dict(b=[3,5,.8,"expert",3,5]),dict(b=[3,5,.8,"expert",11,5])]
        result=score_remap.transition(0,1,cameras,frames,poses)
        self.assertTrue(result["leap"])
        self.assertEqual((result["motion"],result["registration"],result["position"],result["screen"]),(0,8,8,0))
        self.assertEqual(result["viaMotion"],0)
        self.assertEqual(result["ballUpdate"],8)
        cameras[1].update(scene=2)
        self.assertNotIn("position",score_remap.transition(0,1,cameras,frames,poses))

    def test_camera_comparison_keeps_failed_projections(self):
        def series(vals):
            return [dict(rows=[dict(index=i,sequence="A",fit=dict(median=x) if x is not None else None)
                               for i,x in enumerate(vals)])]
        info=score_marks.paired_summary(dict(continuous=series([1,4,None,1]),
            placed=series([.5,2,1,None]),ideal=series([.1,2,1,2])))
        self.assertEqual((info["n"],info["gained"],info["lost"],info["both"]),(2,2,1,1))

    def test_memory_alignment_never_moves_the_same_ball_twice(self):
        game=PlayLog()
        ball=[4,5,.5,"motion",1,7]
        f=dict(t=1.,p=[[1,"H","keeper",3,4,5,6,10,20]],b=ball)
        game.recent.append(f)
        game.flight.append((1.,ball))
        game.touch=dict(foot=[10,20],arrival=[12,22])
        game.last=game.touch.copy()
        game.events.append(dict(t=.3,side="A"))
        matrix=np.eye(3)
        matrix[0,2]=10
        align_check.transform(game,matrix)
        self.assertEqual(game.flight[0][1][4:], [11.,7.])
        self.assertEqual(game.recent[0]["b"], [4,5,.5,"motion",11.,7.])
        self.assertEqual(game.recent[0]["p"][0][-2:], [20.,20.])
        self.assertEqual(game.last["foot"], [20.,20.])
        self.assertEqual(game.touch["arrival"], [22.,22.])
        self.assertEqual(ball[4:],[1,7])
        self.assertEqual(game.events,[dict(t=.3,side="A")])

    def test_playlog_gate_and_profiler(self):
        valid=dict(span=.4,length=8,points=3,ends=True,maxGap=.3,travel=7,afterShot=False,same=True)
        self.assertIsNone(decision_trace.gate(valid))
        self.assertEqual(decision_trace.gate(dict(valid,span=2.601)),"time")
        self.assertEqual(decision_trace.gate(dict(valid,points=2)),"samples")
        self.assertEqual(decision_trace.gate(dict(valid,travel=1.55)),"displacement")
        self.assertEqual(decision_trace.gate(dict(valid,length=48)),"speed")
        initial=sys.getprofile()
        with self.assertRaises(KeyError):
            decision_trace.capture([(1,{"scene":0})])
        self.assertIs(sys.getprofile(),initial)

    def test_same_side_and_observation_context_for_tennis(self):
        event={"t":1.,"side":"near"}
        matches=score_rally.aligned([event,event],[dict(event,t=1.2),dict(event,side="far")])
        self.assertEqual(len(matches),1)
        self.assertIn(0,matches)
        def sample(i):
            return dict(t=i*.1,status="play",scene=1,players=[dict(id=1,x=9,y=4,side="A")],
                        ball=dict(q=.2,w=.1,x=2,y=2),contact=dict(q=.6,id=1) if i==4 else None)
        frames=[sample(i)for i in range(9)]
        self.assertTrue(score_rally.investigate(frames,.4,"near")["around"])
        self.assertFalse(score_rally.investigate(frames,.4,"far")["player"])
        frames[5]["scene"]=2
        self.assertFalse(score_rally.investigate(frames,.4,"near")["around"])

    def test_racket_distance_and_continuity(self):
        boxes=[[0,0,1,1]]
        self.assertEqual([tennis_context.category(boxes,x,1)for x in (1,25,97,97.5)],["inside","near","middle","far"])
        self.assertEqual(tennis_context.category([],1,1),"unmarked")
        data={0:dict(x=2,y=1,v=True),4:dict(x=4,y=4,v=True),7:dict(x=1,y=1,v=False)}
        recording=[(2,1),None,None,(100,10),(4,4),None,None,(2,1)]
        times=tennis_context.intervals(data,recording,25.)["counts"]
        self.assertEqual([times[k] for k in ("adjacent","visible","both","withGap","blank","run2")],[2,1,1,1,2,1])
        self.assertFalse(tennis_context.aligned(data[7],(1,1)))
        self.assertTrue(tennis_context.aligned(data[0],(14,1)))
        self.assertFalse(tennis_context.aligned(data[0],(14.01,1)))


if __name__=="__main__":
    unittest.main()

