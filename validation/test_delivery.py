"""Small constructed boundary tests only. Match and tournament counts come from signed real data."""
import unittest
from itertools import combinations,permutations
import math
import numpy as np

import distribution_match as chart
from football.possession import Control
import distribution_index as index
import delivery_truth as truth
import delivery_score as rating
import delivery_tuning as sizing
import delivery_provider as tags
import delivery_span as span
import delivery_gaps as loss
import delivery_curve as curves
import delivery_receiver_score as radius


def pair(start=1.,end=3.,player=1,to=2):
    return dict(scene=1,track=player,other=to,side="H",t=end,**{"from":start})


def answer(standalone,context,rank=(),covered=True):
    return dict(known={},seen=dict(eligible=context,alone=standalone,best=rank,ready=True),
           route=dict(covered=covered))


class KeeperCharts(unittest.TestCase):
    def test_pdf_orientation_and_bounds(self):
        self.assertEqual(index.point(70,0),[105.,68.])
        self.assertEqual(index.point(0,100),[0.,0.])
        self.assertFalse(index.inside(index.point(70.1,10)))

    def test_one_use_in_repeated_locations(self):
        x=np.array([[5.,1.,20.,10.],[5.,1.,20.,10.]])
        cases=chart.compare(x,x[:1],5)
        self.assertEqual(len(cases),1)
        self.assertFalse(cases[0]["unique"])

    def test_greedy_local_choice_is_not_matched_first(self):
        a=np.array([[0.,0.,2.,2.],[1.,0.,2.,2.]])
        b=np.array([[1.,0.,2.,2.],[2.,0.,2.,2.]])
        pairs=chart.compare(a,b,1)
        self.assertEqual([(z["lhs"],z["rhs"])for z in pairs],[(0,0),(1,1)])
        self.assertFalse(any(z["unique"]for z in pairs))

    def test_matching_cardinality_and_cost_by_enumeration(self):
        rng=np.random.default_rng(538)
        for n,m in ((1,0),(2,3),(3,2),(4,4)):
            for gate in (.5,2.,6.):
                a=rng.uniform(0,3,(n,4));b=rng.uniform(0,3,(m,4))
                possible=[]
                for size in range(min(n,m)+1):
                    for first in combinations(range(n),size):
                        for second in permutations(range(m),size):
                            distance=[math.dist(a[i,k:k+2],b[j,k:k+2])for i,j in zip(first,second)for k in (0,2)]
                            if all(z<=gate for z in distance):possible.append((-size,sum(distance)))
                pairs,cost=chart.solve(a,b,gate)
                number,best=min(possible)
                self.assertEqual(len(pairs),-number)
                self.assertAlmostEqual(cost,best)

    def test_each_endpoint_must_be_close(self):
        a=np.array([[3.,4.,0.,0.]])
        b=np.array([[0.,0.,0.,5.]])
        self.assertEqual(len(chart.compare(a,b,5)),1)
        b[0,3]+=1e-4
        self.assertFalse(chart.compare(a,b,5))

    def test_controls_never_rewrite_the_input(self):
        a=np.array([[5.,7.,22.,16.],[8.,17.,48.,35.]])
        self.assertEqual(chart.control(a,a,"mirror").tolist(),[[5.,61.,22.,52.],[8.,51.,48.,33.]])
        self.assertEqual(chart.control(a,a,"rotate").tolist(),[[5.,7.,48.,35.],[8.,17.,22.,16.]])
        self.assertEqual(a[0].tolist(),[5.,7.,22.,16.])

    def test_build_up_is_success_dependent(self):
        x=dict(start=[27.5,10],end=[52.5,10],form="throw",ok=True)
        self.assertTrue(chart.signals(x)["build"])
        self.assertTrue(chart.signals(x)["direct"])
        for edit in (dict(start=[35,10]),dict(ok=False),dict(end=[52.51,10]),dict(named=False)):
            self.assertFalse(chart.signals({**x,**edit})["build"])

    def test_unique_links_do_not_change_total_denominators(self):
        a=dict(start=[10.,12.],end=[26.,15.],ok=True,form="feet")
        pairs=[dict(lhs=0,rhs=0,unique=False)]
        rows=[q for q in chart.totals([a],[a],pairs)if q["kind"]=="build"]
        self.assertEqual([(s["allF"],s["allS"],s["both"],s["n"])for s in rows],[(1,1,1,1),(1,1,0,0)])


class TacticalEvidence(unittest.TestCase):
    def test_direction_mirrors(self):
        forward=truth.classification([5.,15.],[26.,15.],1,1.,True,2.5,4.5,True)
        reverse=truth.classification([100.,15.],[79.,15.],-1,1.,True,2.5,4.5,True)
        self.assertEqual(forward,reverse)
        self.assertTrue(forward["keeper"]and forward["escape"])
        self.assertFalse(forward["direct"])

    def test_outer_third_excludes_the_boundary(self):
        f=lambda at:truth.classification((10.,at),(15.,60.),1,3.,False,4.,1.,True)
        self.assertFalse(f(68/3)["switch"])
        self.assertTrue(f(68/3-.0001)["switch"])

    def test_incomplete_and_long_switch(self):
        f=lambda t,z:truth.classification((3.,12.),(9.,55.),1,t,False,2.,z,None)
        self.assertTrue(f(3.,None)["switch"])
        self.assertIsNone(f(3.2,None)["switch"])
        self.assertFalse(f(3.2,3.99)["switch"])
        self.assertTrue(f(3.2,4.)["switch"])
        self.assertIsNone(f(3.2,4.)["escape"])
        self.assertTrue(all(q is None for q in truth.classification(None,(2,3),1,1.,True,2,4,True).values()))

    def test_one_to_one_needs_clock_and_both_ids(self):
        p=pair()
        tests=[p,p,pair(to=3),pair(start=1.001,end=3.61)]
        self.assertEqual(len(rating.correspond(tests,[p],"600")),1)
        self.assertEqual(rating.correspond([pair(to=3),pair(start=1.001,end=3.61)],[p],"600"),{})
        self.assertEqual(rating.correspond([p],[pair(16.,18.)],"later"),{0:0})

    def test_context_does_not_count_as_this_pass(self):
        target=dict(pair(),checks={"actor":{"wing":True}})
        joint=answer([],["wing"],["wing"])
        result=rating.metrics([pair()],[joint],[target],{0:0},"seen","wing","H")
        self.assertEqual(tuple(result[k]for k in rating.STEPS),(1,1,1,1,0,0,0,0))
        self.assertEqual((result["context"],result["qualified"]),(1,0))

    def test_tied_first_and_unmatched_claims(self):
        target=dict(pair(),checks={"actor":{"wing":True}})
        read=answer(["wing"],["wing","other"],["wing","other"])
        q=rating.metrics([pair(),pair(start=9.,end=10.)],[read,read],[target],{0:0},"seen","wing","H")
        self.assertEqual((q["qualified"],q["missing"],q["tp"],q["best"],q["sole"]),(2,1,1,1,0))
        self.assertEqual(tags.groups([read,read],"wing",{1:"id"}),[(2,{"id"}),(2,{"id"}),(0,set())])

    def test_unsampled_cannot_be_positive(self):
        no=answer(["wing"],["wing"],covered=False)
        with self.assertRaises(ValueError):
            rating.metrics([pair()],[no],[],{},"seen","wing","H")

    def test_pairing_retains_exact_ids(self):
        a=dict(items={1,2},pred=4,ref=5);b=dict(items={2,3,4},pred=4,ref=5)
        result=sizing.retention(a,b)
        self.assertEqual((result["same"],result["loss"],result["gain"]),(1,1,2))
        first=sizing.delta([result],np.array([[1],[1]]))
        self.assertAlmostEqual(first["change"],2/9)
        self.assertEqual(first["high"],first["low"])

    def test_empty_denominator_is_not_an_improvement(self):
        a=dict(items=set(),pred=0,ref=0)
        z=sizing.delta([sizing.retention(a,a)],np.array([[1],[1]]))
        self.assertEqual((z["valid"],z["known"],z["change"]),(0,0,None))


class LongTrajectory(unittest.TestCase):
    def test_only_length_or_duration_change(self):
        p=Control(0.,1,"H",(0.,0.),(0.,0.),1)
        def arm(x,t,sample=32):return span.proposed(p,Control(t,2,"H",(x,0.),(x,0.),sample))
        self.assertEqual(set(arm(51.,3.5)),{"far","both"})
        self.assertEqual(set(arm(49.,3.5001)),{"slow","both"})
        self.assertEqual(set(arm(79.9,5.)),{"both"})
        self.assertEqual(arm(80.,5.),())
        self.assertIsNone(arm(58.,.9))
        self.assertIsNone(arm(50.,3.,2))

    def test_reset_breaks_continuity_before_distance(self):
        frames=[[1,1.,2,1,1],[1,2.,4,2,2]]
        data=dict(contacts=[[1,1.,1,0],[1,2.,2,1]],edges=[])
        self.assertEqual(loss.Opportunities(frames,data,"long").stage(pair(end=2.)),3)

    def test_intervening_contact_is_not_a_direct_transfer(self):
        frames=[[1,1.,2,1,1],[1,1.5,8,3,3],[1,2.,4,2,2]]
        data=dict(contacts=[[1,1.,1,0],[1,1.5,3,0],[1,2.,2,0]],edges=[])
        self.assertEqual(loss.Opportunities(frames,data,"long").stage(pair(end=2.)),4)

    def test_both_endpoints_need_the_right_time_order(self):
        frames=[[1,1.,4,2,2],[1,1.25,2,1,1]]
        self.assertEqual(loss.Opportunities(frames,dict(contacts=[],edges=[]),"long").stage(pair(end=1.1)),0)

    def test_crossing_speed_and_path_efficiency(self):
        a=(1.,4.);b=(1.,54.)
        def trial(p):return curves.criteria(a,b,[a,p,b],5.)
        self.assertTrue(trial((1.,30.))["cross"])
        self.assertFalse(trial((41.,30.))["cross"])
        self.assertTrue(trial((41.,30.))["flank"])
        self.assertFalse(curves.criteria(a,b,[a,(1.,30.),b],5.01)["cross"])

    def test_extension_keeps_earlier_contact_events(self):
        x=dict(pair(),id="v0",known=3.1)
        q=dict(pair(3.,7.,2,3),id="new-0",known=7.1)
        extra=[dict(event=q,tag=dict(flank=True,straight=False,cross=False))]
        self.assertEqual(curves.alternate([x],extra,"cross"),[x])
        self.assertEqual(curves.alternate([x],extra,"flank"),[x,q])
        q["from"]=2.99
        with self.assertRaises(ValueError):curves.alternate([x],extra,"extended")

    def test_missing_and_far_rivals_are_distinct(self):
        d=[None,dict(n=0,measured=0,gap=None,after=None),dict(n=10,measured=10,after=None,gap=9.),
           dict(n=1,measured=1,after=None,gap=12.)]
        q=radius.compare_distance(d,[None,None,3.9,8.],9)
        self.assertEqual((q["cards"],q["noOpponent"],q["outOfRange"],q["filled"],q["reversed"]),(3,1,2,1,1))
        self.assertEqual(radius.compare_distance(d,[None,None,4.,8.],1)["reversed"],0)
        self.assertEqual(radius.compare_distance(d,[None,None,4.,8.],11)["filled"],0)

    def test_new_claims_are_not_necessarily_new_matches(self):
        before=dict(pred={1},matched={3})
        after=dict(pred={1,2,3},top={1},sole=set(),matched={3,8})
        q=radius.changes(before,after,{1:3,2:8},{3,5},{2})
        self.assertEqual((q["new"],q["newLong"],q["newMatches"],q["gain"],q["tp"]),(2,1,0,0,1))


if __name__=="__main__":unittest.main()
