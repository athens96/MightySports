"""Focused behavior checks for the additional position, decoder and contact audits."""
from __future__ import annotations

import unittest
from unittest.mock import patch

from common import rates,summarize
import pass_grid as grid
import pass_motion as motion


def sample(i,x,owner=True,scene=1):
    p=[1,"H","player",0,0,10,20,x or 0.,1.]
    return dict(t=i/10,period=str(scene),scene=scene,map=True,state="play",
                b=[]if x is None else [0,0,1,"coordinates",x,1.],
                p=[p],owner=1 if owner and x is not None else None)


def proposed(start,end,known,src=1,dst=2):
    return dict(scene=1,side="H",track=src,other=dst,t=end,known=known,**{"from":start})


def run_signal(kind,positions,idx):
    log=motion.Motion(kind)
    traced=[]
    original=motion.speed_input
    def observe(*args):
        a,b=original(*args)
        traced.append((None if a is None else round(a[0],4),round(b[0],4)))
        return a,b
    with patch.object(motion,"speed_input",observe):
        for j,x in enumerate(positions):
            log.push(sample(j,x,j==idx))
        doc=log.finish()
    return traced,doc,log


class TimingTests(unittest.TestCase):
    def test_velocity_windows_are_anchored_on_the_same_touch(self):
        positions=[3.,4.,6.,9.,13.]
        for k,expected in {"wide":(20.,30.),"past":(15.,30.),"future":(20.,35.),
                           "long":(15.,35.)}.items():
            with self.subTest(arm=k):
                rows,_,_=run_signal(k,positions,2)
                self.assertEqual(rows,[expected])

    def test_unavailable_does_not_bridge_a_gap(self):
        self.assertEqual(run_signal("long",[1.,None,5.,7.,9.],2)[0],[(None,20.)])
        self.assertEqual(run_signal("long",[1.,3.,4.,5.,None],2)[0],[(15.,10.)])
        self.assertEqual(run_signal("long",[1.,3.,4.,5.,15.],2)[0],[(15.,10.)])
        self.assertEqual(run_signal("wide",[1.,2.,3.,None],2)[1]["causes"]["unavailable"],1)
        self.assertEqual(run_signal("wide",[1.,2.,3.,12.],2)[1]["causes"]["jump"],1)
        self.assertEqual(run_signal("wide",[1.,2.,3.,-1.],2)[1]["causes"]["outside"],1)
        self.assertEqual(run_signal("wide",[1.,2.,3.,4.],2)[1]["causes"]["smooth"],1)

    def test_admission_and_confirmation(self):
        # Short interval looks like continuous motion. Larger interval reveals direction change.
        positions=[3.,5.,6.,7.,6.]
        for k in motion.ARMS:
            _,result,log=run_signal(k,positions,2)
            count=int(k in ("future","long","any"))
            self.assertEqual(result["causes"]["accepted"],count)
            if count:
                self.assertEqual(log.contacts[0][1:], [.2,1,.4])
        _,_,prompt=run_signal("wide",[5.,5.,5.,5.],1)
        self.assertEqual(prompt.contacts,[[1,.1,1,.2]])
        _,_,expiry=run_signal("future",[5.,5.,5.],1)
        self.assertAlmostEqual(expiry.contacts[0][3],.355)

    def test_combining_uses_independent_clocks_and_ordered_confirmations(self):
        p=proposed(2.,2.6,2.8)
        also=proposed(2.1,2.7,2.9)
        q=proposed(2.9,3.4,3.5,2,3)
        raw={"a":{"passes":[p,also,q]},"b":{"passes":[]}}
        self.assertEqual(grid.merge(raw,("a","b"),2)["passes"],[])
        raw["b"]["passes"]=[also]
        self.assertEqual(grid.merge(raw,("a","b"),2)["passes"],[dict(p,known=2.9)])
        self.assertEqual(grid.merge(raw,("a","b"),1)["passes"],[p,q])
        raw["b"]["passes"]=[dict(also,scene=2)]
        # Ordered period change, no transfer of votes across the break.
        raw["a"]["passes"]=[p]
        self.assertEqual(grid.merge(raw,("a","b"),2)["passes"],[])

    def test_10_hz_rows_are_grouped_by_physical_time(self):
        self.assertEqual(grid.first_in_bucket([.04,.12,.2,.32,.4,2711.7,2711.8]).tolist(),
                         [True,False,True,False,True,True,True])
        with self.assertRaises(ValueError):
            grid.first_in_bucket([.001,.003,.01])

    def test_single_pass_iterator_aggregates_all_denominators(self):
        rows=[rates(3,4,7),rates(0,3,4),rates(1,2,3)]
        self.assertEqual(summarize(iter(rows)),rates(4,9,14))


if __name__=="__main__":
    unittest.main()

