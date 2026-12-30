"""Regression tests for real recording failures plus constructed boundary cases."""
from __future__ import annotations
import unittest

import numpy as np

import assist_clock as ac
import assist_play as play
import assist_refs as refs
import assist_score as score
import assist_tracks as source


def moment(t,ballX=23,clock=720):
    return [1,t,clock,24,None,
            [[-1,-1,ballX,7,4],[5,10,22,7,0],[8,40,15,6,0]]]


def group(eid,rows):
    return "2015-12-04",dict(home={"teamid":5},visitor={"teamid":8},eventId=eid,moments=rows)


def series(stamps,remaining=None):
    a=np.zeros(len(stamps),source.FRAME)
    a["stamp"]=100000+np.array(stamps)
    a["period"]=1
    a["clock"]=720000-np.array(stamps) if remaining is None else remaining
    a["available"]=True
    a["player"]=np.nan
    a["ball"]=np.nan
    return a


class Timeline(unittest.TestCase):
    def test_ambiguous_raw_packets_are_masked(self):
        first=moment(1000)
        reordered=moment(1000)
        reordered[-1].reverse()
        _,teams,unique,bad,span,count=source.timeline([
            group(1,[first,moment(1040)]),group(2,[reordered,moment(1040,32),moment(1080)]),
            group(2,[])])
        self.assertEqual(bad,{1040})
        self.assertEqual(teams,(5,8))
        self.assertEqual([count[z]for z in ("duplicates","reordered","conflicted","empty","repeatedPacketId")],
                         [2,1,1,1,1])
        self.assertEqual([a[-1]for a in span],[2,1])
        d=source.pack(unique,bad,teams,count)
        self.assertEqual(d["available"].tolist(),[True,False,True])
        self.assertTrue(np.isnan(d["player"][1]).all())
        self.assertEqual(play.scenes(d).tolist(),[1,2,3])

    def test_double_actor_disables_tick(self):
        q=moment(1000)
        q[-1].append(q[-1][-1])
        _,clubs,items,bad,_,counts=source.timeline([group(1,[q])])
        d=source.pack(items,bad,clubs,counts)
        self.assertFalse(bool(d["available"][0]))
        self.assertEqual(counts["doublePlayer"],1)

    def test_boundaries_survive_decimation(self):
        t=series([0,40,80,120,160,200,760,800])
        t["available"][2]=False
        t["period"][-1]=2
        m,p=play.matrix(t,10)
        self.assertEqual(m[:,0].tolist(),[0,120,200,760,800])
        self.assertEqual(m[:,1].tolist(),[1,3,3,4,5])
        self.assertEqual(len(p),2)
        self.assertTrue(all(k["sign"]==0 for k in p))

    def test_clock_stop_and_discontinuity(self):
        t=series([0,40,80,120,160,200,240],[50000,50000,50000,50100,49600,49600,49600])
        c=ac.Clock(t)
        z=c.nearest(1,50000)
        self.assertEqual((z["time"],z["tied"],z["spread"],z["stopped"]),(0,3,80,True))
        self.assertEqual(c.nearest(1,49800)["time"],0)
        self.assertEqual(c.nearest(1,49600)["scene"],2)
        self.assertIsNone(c.nearest(1,50651))
        self.assertIsNotNone(c.nearest(1,50650))
        self.assertIsNone(c.nearest(2,50000))

    def test_missing_coverage_counts(self):
        d=series([0,40,80])
        d["available"]=False
        self.assertIsNone(ac.Clock(d).nearest(1,720000))
        self.assertEqual(len(play.sample(d,10)),0)

    def test_empty_history_with_valid_clock(self):
        r=play.execute(play.matrix(series([0,40]),25)[0])
        self.assertEqual(r["frames"],2)
        self.assertEqual(r["rows"],[])


def event(kind="pass",scene=1,when=900):
    return {"kind":kind,"scene":scene,"known":when,"arrival":when-100,"from":11,"to":33,
            "choice":[500,22,33,44,55,22,55,44,33],"early":None,"side":1,
            "tracked":True,"span":4000,"pressure":1200}


def shot(n=4):
    return dict(id=n,quarter=1,clock=719000,helper=11,actor=33,success=1,size=2,side=1,action="Dunk")


class FinalPass(unittest.TestCase):
    def test_no_peeking(self):
        q=ac.LastBall([event(when=1100)])
        self.assertEqual(q.most_recent(dict(time=1000,scene=1)),(None,"nohistory"))
        self.assertEqual(q.most_recent(dict(time=1100,scene=1))[1],"pass")
        self.assertEqual(q.most_recent(dict(time=1200,scene=1))[1],"reused")

    def test_gap_or_change_invalidates_prior(self):
        for k in ("gap","change"):
            q=ac.LastBall([event(),event(k,1,1030)])
            self.assertEqual(q.most_recent(dict(time=1200,scene=1)),(None,k))
        self.assertEqual(ac.LastBall([event()]).most_recent(dict(time=1200,scene=2)),(None,"cut"))

    def test_exact_limit(self):
        q=ac.LastBall([event()])
        self.assertEqual(q.most_recent(dict(time=5800,scene=1))[1],"pass")
        self.assertEqual(q.most_recent(dict(time=5801,scene=1))[1],"late")

    def test_pair_identity_decided_after_timing(self):
        clock=ac.Clock(series(np.arange(0,1201,40)))
        goals=[shot(),dict(shot(5),helper=0)]
        history=[dict(event(),to=55),event(when=1150)]
        result=score.audit(history,goals,clock,{},"base")
        self.assertEqual(result[0]["pair"],0)
        self.assertEqual(result[0]["receiver"],55)
        self.assertEqual(result[1]["reason"],"reused")
        self.assertIsNone(result[0]["decision"])

    def test_all_denominators_and_rank(self):
        clock=ac.Clock(series(np.arange(0,1201,40)))
        goals=[shot(),dict(shot(8),quarter=2),dict(shot(9),success=0)]
        rows=score.audit([event()],goals,clock,{},"base")
        c=score.tally(rows)
        self.assertEqual((c["goals"],c["timed"],c["linked"],c["pair"]),(2,1,1,1))
        self.assertEqual((c["decision_first"],c["decision_two"],c["decision_rank"]),(0,1,2))
        self.assertEqual((c["decision_forward"],c["decision_flip"]),(0,1))

    def test_free_throw_unknown_not_guessed(self):
        plays=[
            ("X",0,1,1,1,"8:10",11,5,"Made 3PT shot",None,"0 - 3"),
            ("X",1,2,1,1,"8:00",33,8,None,"Made layup","2 - 3"),
            ("X",2,33,1,3,"8:00",33,8,None,"Free Throw 1 of 1",None)]
        for i in range(1,5):
            plays.append(("X",2+i,3+i,i,13,"0:00",0,0,None,None,"2 - 3"))
        r=refs.scorer(plays)
        self.assertEqual((r["counts"]["equal"],r["unknown"]),(4,[33]))
        self.assertIsNone(r["frees"][0]["success"])

    def test_clock_resolution(self):
        self.assertEqual(refs.precise("PT00M07.90S"),7900)
        self.assertEqual(refs.remaining("0:07"),7000)
        with self.assertRaises(ValueError):
            refs.precise("PT00M60.00S")


if __name__=="__main__":
    unittest.main()

