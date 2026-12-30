"""Negative controls and short deterministic fixtures. Not part of the real-match totals."""
from __future__ import annotations

import math
import unittest
import numpy as np

import counter_score as c
import ussf_id as u
import ussf_quality as qa
import ussf_table as arrays
import ussf_desk as desk


def row(scene,tick,code,score=0,names=()):
    return [scene,tick,[10,None,score,sorted(names),code+"00"*4 if code else ""],[10,None,0,[],""]]


def reference(scene,start,end):
    return dict(scene=scene,side="H",kind="counter",index=1,start=start,end=end)


class Conditions(unittest.TestCase):
    def test_no_cross_period_borrowing(self):
        grid=[row(1,10,"f0"),row(1,20,"80"),row(2,30,"07",3,("counter",)),row(2,40,"00")]
        d=c.decode(grid,c.KINDS)
        r=c.audit(d,c.KINDS,[reference(1,10,38)],"counter",10)
        self.assertEqual(r["gates"]["sample"],1)
        self.assertEqual(r["gates"]["firstKnown"],1)
        self.assertEqual(r["gates"]["first"],0)
        self.assertEqual(r["gates"]["eligible"],0)
        self.assertEqual(r["ranks"]["only"]["scores"]["plus6"]["tp"],0)
        self.assertEqual(r["ranks"]["only"]["scores"]["inside"]["pred"],1)

    def test_true_missing_and_false_cannot_be_mixed(self):
        d=c.decode([row(1,0,"21"),row(1,10,"02"),row(2,20,"")],c.KINDS)
        info=c.audit(d,c.KINDS,[reference(1,0,19)],"counter",10)
        self.assertEqual(list(info["gates"].values()),[1,1,1,1,0,0,0,0,0,0])
        with self.assertRaisesRegex(ValueError,"missing evidence"):
            c.decode([row(1,0,"11"),row(2,20,"")],c.KINDS)
        with self.assertRaisesRegex(ValueError,"changed style rules"):
            c.decode([row(1,0,"0d",3,("counter",)),row(2,20,"")],c.KINDS)

    def test_tie_then_solo_start(self):
        grid=[row(1,0,"07",3,("counter","direct")),row(1,10,"0f",4,("counter",)),row(2,20,"")]
        grid[0][2][-1]="0707"+"00"*3
        info=c.audit(c.decode(grid,c.KINDS),c.KINDS,[reference(1,10,20)],"counter",10)
        self.assertEqual(info["gates"]["onset"],1)
        self.assertEqual(info["ranks"]["top"]["scores"]["inside"]["tp"],0)
        self.assertEqual(info["ranks"]["only"]["scores"]["inside"]["tp"],1)
        self.assertEqual(info["cases"],[[1,10,10,None,None,10]])

    def test_opened_before_and_at_end_do_not_count(self):
        grid=[row(1,0,"0f",4,("counter",)),row(1,10,"07",3,("counter",)),row(2,20,"")]
        r=c.audit(c.decode(grid,c.KINDS),c.KINDS,[reference(1,5,20)],"counter",10)
        self.assertEqual(r["gates"]["only"],1)
        self.assertEqual(r["gates"]["onset"],0)
        calls=[dict(scene=1,side="H",kind="counter",t=20,last=20)]
        r,_=c.evaluate(calls,[reference(1,10,20)],{1:(0,20)},10)
        self.assertEqual(r["scores"]["inside"]["tp"],0)
        self.assertEqual(r["scores"]["plus3"]["tp"],1)

    def test_repeated_alarms_are_one_to_one(self):
        calls=[dict(scene=1,t=t,last=t,side="H",kind="counter")for t in (10,30)]
        r,d=c.evaluate(calls,[reference(1,10,50)],{1:(0,50)},10)
        self.assertEqual(d,{0:10})
        self.assertEqual(r["scores"]["inside"]["pred"],2)
        self.assertEqual(r["scores"]["inside"]["tp"],1)


def sample(n):
    x=np.empty((n,23,2))
    flags=np.zeros(x.shape[:2])
    flags[:,:11]=1
    x[:,:11,0]=np.arange(11)+20
    x[:,11:-1,0]=np.arange(11)+70
    x[:,:22,1]=np.tile(np.arange(11)*4+10,2)
    x[:,-1,0]=np.arange(n)*.6+20
    x[:,-1,1]=10
    return x,flags


class UnorderedRecords(unittest.TestCase):
    def test_ids_are_not_global_and_labels_are_not_features(self):
        a,b=arrays.bounds(np.array([1,1,1,1,2]),np.array([0,0,1,1,0]))
        self.assertEqual((a.tolist(),b.tolist()),([0,2,4],[2,4,5]))
        with self.assertRaisesRegex(ValueError,"disconnected"):
            arrays.bounds(np.array([4,4,4]),np.array([1,0,1]))

    def test_role_inference_and_mirrored_coordinates(self):
        x,t=sample(4)
        self.assertTrue(np.all(qa.direction(x,t)>0))
        x[:,:,0]=105-x[:,:,0]
        self.assertTrue(np.all(qa.direction(x,t)<0))

    def test_id_permutation_has_identical_frame_signatures(self):
        x,t=sample(4)
        shuffled=x.copy()
        shuffled[2,:11]=x[2,:11][::-1]
        self.assertEqual(qa.digest_frames(x,t),qa.digest_frames(shuffled,t))
        frames,_,q=u.trajectories(shuffled,t,10)
        self.assertGreater(q["reordered"],0)
        self.assertEqual(q["issued"],22)
        self.assertEqual(sorted(frames[0][1][0]),sorted(frames[2][1][0]))

    def test_jump_forces_new_identity(self):
        tracks=u.Tracks(10)
        a=tracks.step(1,np.array([[3.,9.],[9.,5.]]))
        b=tracks.step(1,np.array([[9.1,5.],[30.,9.]]))
        self.assertEqual(a[1],b[0])
        self.assertNotIn(b[1],a)
        self.assertEqual(tracks.counts["lost"],1)

    def test_early_confirmation_not_overwritten(self):
        x,t=sample(40)
        for mode in u.SETTINGS:
            short,_=u.sequence(x[:22],t[:22],mode)
            long,_=u.sequence(x,t,mode)
            for s,l in zip(short,long,strict=True):
                self.assertEqual(s["frames"],l["frames"][:len(s["frames"])])
                self.assertEqual(s["events"],[e for e in l["events"]if e["known"]<=s["frames"][-1]["t"]])
        frames,_,_=u.trajectories(x,t,10)
        self.assertEqual(u.geometry(frames,1,10),[20,None])
        x[7,-1,0]=94
        frames,_,_=u.trajectories(x,t,10)
        self.assertEqual(u.geometry(frames,1,10),[None,None])

    def test_no_synthetic_preceding_turnover(self):
        x,t=sample(26)
        with desk.process()as proc:
            for mode in u.SETTINGS:
                q=desk.send(proc,x,t,mode)
                self.assertEqual(q["checks"],4)
                self.assertTrue(all(not row["regain"]for g in q["sides"]for row in g))
                self.assertTrue(all(row["counter"]==[None]*7 for g in q["sides"]for row in g))
            proc.stdin.close()
            self.assertEqual(proc.stdout.read(),b"")
            self.assertEqual(proc.wait(timeout=10),0)


if __name__=="__main__":
    unittest.main()

