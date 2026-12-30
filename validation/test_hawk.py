"""Pure fixtures exercising shot identity, orientation, coverage and temporal splits."""
from __future__ import annotations

import unittest
import numpy as np

import hawk_compare as comparison
import hawk_geometry as court
import hawk_overlap as overlaps
import hawk_pack as pack
import hawk_symbols as labels
import hawk_trace as trace


class Notation(unittest.TestCase):
    def test_final_attempt_preserves_optional_details(self):
        point={"1st":"6d","2nd":"cc4+s;18f+2v-3*"}
        self.assertEqual(trace.notation(point),[(4,0),(1,8),(2,0),(3,0)])
        self.assertEqual(labels.parse(point["2nd"]),trace.notation(point))
        point["2nd"]="4f!38f28s39b+2d@"
        self.assertIsNone(trace.notation(point))
        self.assertEqual(labels.parse(point["2nd"]),[(4,0),(3,8),(2,0),(3,0),(2,0)])

    def test_never_guess_missing_or_malformed_codes(self):
        for text in ("","xn","unknown","4Pb1*","51","5b22f3*","4f18q1*r3","cc5n","c6d","S","R"):
            self.assertIsNone(labels.parse(text))
        self.assertEqual(labels.parse("5f2q0b*"),[(5,0),(2,0),(0,0),(0,0)])
        with self.assertRaisesRegex(ValueError,"overwrote"):
            labels.immutable(np.array([2,0]),np.array([1,2]))

    def test_duplicate_or_nonconsecutive_positions(self):
        def key(k,kind,x):
            return {"strike_index":str(k),"position":kind,"x":str(x),"y":"3.6","z":"0.03"}
        a=key(1,"hit",11);b=key(1,"bounce",-5);c=key(2,"hit",-10)
        self.assertEqual(len(trace.loaded([a,b,c])),2)
        self.assertEqual(trace.loaded([a,a,b,c]),[])
        self.assertEqual(trace.loaded([a,key(3,"hit",-12)]),[])
        self.assertFalse(trace.bounce((9,2),(-7,2),True))
        self.assertFalse(trace.bounce((9,2),(-5,7),True))
        self.assertFalse(trace.bounce((9,2),(4,-1)))
        self.assertTrue(trace.bounce((9,2),(-5,1),True))
        self.assertFalse(trace.bounce((.07,2),(-1,.4)))
        self.assertFalse(trace.bounce((9,2),None))


class Geometry(unittest.TestCase):
    def test_frozen_app_symbol_and_second_endpoint(self):
        test=np.array([[-1.3,1.3],[2.8,.05],[1.3,1.6],[.6,1.2],[.9,-.8],[-3.,-.8]])
        np.testing.assert_array_equal(court.run_js(test),[1,0,2,0,0,0])
        np.testing.assert_array_equal(court.run_js(test),court.current(*test.T))
        np.testing.assert_array_equal(court.run_js(test),court.run_js(-test))
        self.assertEqual(court.run_js(np.empty((0,2))).size,0)
        with self.assertRaises(ValueError):
            court.run_js(np.array([[np.nan,1.]]))

    def test_baseline_rotation_and_label_mirror(self):
        data=np.array([[1,2,-11.,-2.,7.,2.,12.,3.,1.,7.],[1,3,11.,2.,-7.,-2.,-12.,-3.,1.,7.]])
        future=court.base(data)
        self.assertGreater(future[0],2)
        self.assertAlmostEqual(future[0],-future[1])
        signed=court.normalize(data[:,2],future)
        np.testing.assert_array_equal(court.sides(signed,1.6),[1,1])
        np.testing.assert_array_equal(court.sides(-signed,1.6),[3,3])
        data[0,4]=-10.
        with self.assertRaisesRegex(ValueError,"reversed"):
            court.base(data)

    def test_depth_and_width_boundaries(self):
        y=np.array([-3.5,-2.75,-2.,-1.,-.2,0.,.5,2.84])
        np.testing.assert_array_equal(court.service(y,1,2.75),[1,2,2,2,3,3,3,1])
        np.testing.assert_array_equal(court.service(y,1,2.75),court.service(-y,1,2.75))
        np.testing.assert_array_equal(court.depth(np.array([6.4,-6.41,court.DEEP,court.DEEP+.02])),[1,2,2,3])
        with self.assertRaisesRegex(ValueError,"width"):
            court.service(y,3.,2.)

    def test_cannot_jump_between_points_or_skipped_strokes(self):
        data=np.array([[1,2],[1,3],[1,4],[1,6],[1,7],[2,8],[2,9],[2,10],[2,11]])
        ok=court.adjacent(data)
        v=court.course(np.array([1,1,3,3,3,1,1,2,3]),ok)
        np.testing.assert_array_equal(v,[0,1,2,0,1,0,1,0,0])
        np.testing.assert_array_equal(court.change(v,ok),[0,0,1,0,0,0,0,0,0])

    def test_production_abstentions_remain_visible(self):
        q=comparison.classify(np.array([2,1,1,2,1]),np.array([2,1,2,0,0]),2)
        values=pack.metrics(np.array(q))
        self.assertEqual((values["n"],values["hits"],values["rated"]),(5,2,3))
        self.assertEqual(values["accuracy"],.4)
        self.assertAlmostEqual(values["decided"],2/3)
        with self.assertRaisesRegex(ValueError,"class"):
            comparison.classify(np.array([0,1]),np.array([2,1]),2)


class Split(unittest.TestCase):
    def test_train_excludes_recorder_and_athletes(self):
        def who(year,label,ids):
            return overlaps.Identity(year,label,frozenset(ids))
        new=who("2021","w",(7,9))
        for label,ids,keep in (("q",(1,2),True),("w",(2,3),False),("q",(7,4),False),("w",(1,9),False)):
            older=who("2019",label,ids)
            self.assertTrue(overlaps.allowed(older,new,"earlier"))
            self.assertEqual(overlaps.allowed(older,new,"neither"),keep)
        with self.assertRaisesRegex(ValueError,"future"):
            overlaps.allowed(new,new,"neither")
        with self.assertRaisesRegex(ValueError,"training year"):
            comparison.optimize([({"year":"2021"},None)],[None])

    def test_tie_breaking_and_cluster_resampling(self):
        self.assertEqual(comparison.select([(1,2,1),(.8,0,3),(1,1,4),(1,1,3)]),(1,1,3))
        args=([1,0,100],[0,0,70],[1,0,68])
        z=pack.distribution(*args,True)
        self.assertEqual(z,pack.distribution(*args,True))
        self.assertAlmostEqual(z["delta"],-1/101)
        self.assertEqual(z["interval"],[-.02,1.])
        self.assertEqual((z["games"],z["better"],z["worse"]),(2,1,1))
        with self.assertRaisesRegex(ValueError,"inconsistent"):
            pack.distribution([1],[0],[2],True)


if __name__=="__main__":
    unittest.main()

