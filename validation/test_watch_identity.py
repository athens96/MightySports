"""A spatial match must never repair a player identity in scoring."""
import unittest
import numpy as np
from watch_identity import compare


def example(track=1,other=2):
    event={"scene":1,"id":5,"track":track,"other":other,"side":"H",
           "from":.04,"t":.08,"a":[10,10],"b":[40,40]}
    data={"t":np.array([.04,.08]),"period":np.array([1,1]),
          "xy":np.array([[[10,10],[10,10],[30,30],[40,40],[39,39]],
                         [[40,40],[11,10],[30,30],[40,40],[39,39]]],dtype=float)}
    label={"scene":1,"id":"x","track":1,"other":3,"side":"H","from":.04,"t":.08}
    return event,data,label


class IdentityTests(unittest.TestCase):
    def check(self,event,data,label):
        return compare([event],data,[None,"H","H","H","A"],[label],{"x"})

    def test_wrong_name_is_a_miss_even_if_the_position_is_exact(self):
        e,d,p=example()
        out,conflicts=self.check(e,d,p)
        self.assertEqual(out['strict'],0)
        self.assertEqual(out['reply_spatial'],1)
        self.assertEqual(out['reply_conflict'],1)
        self.assertEqual(conflicts[0]['tagged'],2)
        self.assertEqual(conflicts[0]['nearest'],3)
        self.assertEqual(e['other'],2)

    def test_no_evidence_from_opponent_missing_or_ambiguous_track(self):
        for mode in ('other','missing','ambiguous'):
            e,d,p=example()
            if mode=='other':
                d['xy'][1,3]=[20,20]
            if mode=='missing':
                d['xy'][1,2]=np.nan
            if mode=='ambiguous':
                d['xy'][1,1]=[40,40.4]
            q,issues=self.check(e,d,p)
            self.assertEqual(issues,[],mode)
            self.assertEqual(q['reply_conflict'],0,mode)

    def test_do_not_reuse_a_pass_or_mix_periods(self):
        e,d,p=example(other=3)
        out,issues=compare([e],d,[None,"H","H","H","A"],[p,{**p,'id':'y'}],{'x','y'})
        self.assertEqual(out['strict'],1)
        self.assertEqual(out['reply_spatial'],1)
        self.assertFalse(issues)
        out,_=self.check(e,d,{**p,"scene":2})
        self.assertFalse(out["reply_spatial"])
        with self.assertRaises(ValueError):
            self.check({**e,"scene":2},d,p)
