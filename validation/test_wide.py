"""No media. Verify time support, leakage and scoring logic on controlled trajectories."""
from __future__ import annotations

import unittest
from copy import deepcopy

import numpy as np

import wide_tiles as tiles
import wide_tracker as track
import wide_score as audit


def series():
    clock=[t/6 for t in range(64)]
    pos=[(k*5+20.,50.,k*5+30.,80.,.9,0,[100,100,230])for k in range(len(clock))]
    rows=[[list(q)]for q in pos]
    return rows,clock


class Wide(unittest.TestCase):
    def test_nominal_times(self):
        self.assertIn("between",tiles.selector([4,8,12,16,20,25,29,33]))
        with self.assertRaises(ValueError):
            tiles.selector([4,8,12,16,20,25,33])

    def test_delay_does_not_change_history(self):
        rows,t=series()
        for idx in (8,9,18,21,22,23):
            rows[idx]=[]
        changed=deepcopy(rows)
        changed[12:]=[[]for _ in changed[12:]]
        for key in track.OPTIONS:
            ids=track.assign(rows,t,key)
            ids2=track.assign(changed,t,key)
            self.assertEqual(ids[:12],ids2[:12])
            self.assertEqual(ids[7],ids[10])
            self.assertEqual(ids[8],[])
            live=track.live(rows,ids,t,(800,220))
            self.assertEqual(live[:12],track.live(changed,ids2,t,(800,220))[:12])
            self.assertIn(1,live[8])
            self.assertIn(1,live[9])
            self.assertNotIn(1,live[23])
            self.assertEqual(live[9][1],[65.,50.,75.,80.])

    def test_review_only_fills_bounded_gaps(self):
        rows,t=series()
        for i in (0,6,7,13,14,15,63):
            rows[i]=[]
        ids=track.assign(rows,t,"current")
        out=track.after(rows,ids,t,(800,200))
        self.assertEqual([k for k,a in enumerate(out)if a],[6,7])
        np.testing.assert_allclose(out[7][1],[55.,50.,65.,80.],rtol=0,atol=1e-10)

    def test_colour_cannot_change_a_box(self):
        rows,t=series()
        rows=[r+[[102.-i,30.,121.-i,83.,.65,1,[175,60,83]]] for i,r in enumerate(rows)]
        expected=deepcopy(rows)
        for method in track.OPTIONS:
            ids=track.assign(rows,t,method)
            self.assertEqual(rows,expected)
            self.assertTrue(all(len(set(j))==2 for j in ids))

    def test_collision(self):
        self.assertFalse(track.can_fill([0,2,40,46],[[2,2,40,46]],(800,400)))
        self.assertFalse(track.can_fill([-1,2,40,46],[],(800,400)))
        self.assertTrue(track.can_fill([2,2,40,46],[[30,16,66,91]],(800,400)))

    def test_paired_clock(self):
        x=np.zeros((30,22),int)
        y=x.copy()
        y[8,11]=-1
        r=audit.trace_pair(x,y)
        self.assertEqual((r["second"]["first"],r["screen"]["first"]),(7,1))

    def test_fixed_ties(self):
        doc=dict(identity=dict(tp=40,pred=40,ref=44),windows={"1":dict(eligible=200,continuous=120)})
        candidates={k:doc for k in track.OPTIONS}
        self.assertEqual(audit.select({"a":candidates,"b":candidates})["chosen"],"current")

    def test_full_metric(self):
        rows,times=series()
        gt=np.array([[[v[0][0],v[0][1],10.,30.]]+[[500.+idx*18,60,10,30] for idx in range(21)]for v in rows])
        rows[14]=rows[21]=[]
        meta=dict(width=1000,height=225)
        ids=track.assign(rows,times,"color-short")
        bridges=track.after(rows,ids,times,(meta["width"],meta["height"]))
        samples=track.samples(meta,rows,ids,times,bridges)
        doc,links=audit.measure(meta,[1+i*25//6 for i in range(len(times))],samples,gt,True)
        self.assertEqual((doc["player"]["tp"],doc["extra"],doc["identity"]["tp"]),(64,dict(pred=2,hit=2),64))
        self.assertEqual(doc["windows"]["1"]["continuous"],58)
        self.assertEqual(int((links<0).sum()),21*64)


if __name__=="__main__":
    unittest.main()

