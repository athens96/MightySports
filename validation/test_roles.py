import unittest
from dataclasses import replace
import numpy as np

from role_source import Period, Run, expand
from role_peers import Library, Excluded, plurality, normalize, omit, proxy, predict, reference
from role_frame import mean, engine
from role_score import tick, changes, align, timeline, athlete


def template():
    # Exact 4-4-2 when looking from left to right.
    return [[4, x, y] for x, ys in ((18,[10,26,42,58]), (45,[10,26,42,58]), (72,[23.92,44.08])) for y in ys]


class MinuteTest(unittest.TestCase):
    def test_boundaries_are_half_open_and_half_specific(self):
        p = Period(10,4,1,1,0,2,"442",{}, {})
        q = replace(p,lo=2,hi=3,index=2)
        r = replace(p,half=2,index=3)
        grid = expand([p,q,r])
        self.assertEqual(len(grid),5)
        self.assertIs(grid[10,1,2],q)
        self.assertIs(grid[10,2,0],r)
        with self.assertRaises(ValueError):
            expand([p,replace(q,lo=1)])

    def test_mean_no_future_or_missing_interpolation(self):
        xy = np.array([[x,y]for _,x,y in template()])
        frames = np.tile(xy, (1800,1,1))
        x = Run(2,7800,tuple(range(1,11)),frames)
        first, n = mean(x,600,1)
        self.assertEqual((first[0],n),(840.,600))
        frames[600:,:,0] += 10
        self.assertEqual(mean(x,600,1)[0],first)
        self.assertEqual(mean(x,600,3)[0][1],[])
        frames[:300,3,1] = np.nan
        self.assertEqual(len(mean(x,600,1)[0][1]),10)
        frames[300,4,0] = -1
        self.assertEqual(mean(x,600,1)[0][1],[])
        self.assertEqual(mean(x,1800,3)[1],1499)
        with self.assertRaises(ValueError):
            mean(x,1801,1)

    def test_moving_the_team_does_not_change_averages(self):
        src = np.tile(np.array([q[1:]for q in template()]),(600,1,1))
        run = Run(1,0,tuple(range(10)),src)
        base = mean(run,600,1)[0]
        src[:300]+=4
        src[300:]-=5
        np.testing.assert_allclose(mean(run,600,1)[0][1],base[1])

    def test_unknown_intervals_are_not_changes(self):
        self.assertEqual(changes(["442",None,"4231","4231","352"]),[(4,"4231","352")])
        a,b,c = "442","433","352"
        ref = [(2,a,b),(4,b,c)]
        calls = [(3,b,c)]
        self.assertEqual(align(ref,calls,1,False),1)
        self.assertEqual(align(ref,calls,1,True),1)
        self.assertEqual(align(ref,calls,0,True),0)
        self.assertEqual(align(ref,[(1,b,a),(4,a,c)],1,True),0)

    def test_jersey_matching_is_not_rank_matching(self):
        self.assertEqual(athlete({1:"RB",5:"CDM"},{1:"RB",6:"CDM"}),
                         dict(hit=1,calls=2,paired=1,ref=2))


class OtherClubTest(unittest.TestCase):
    def test_empty_votes_and_ties(self):
        self.assertIsNone(plurality([None,None]))
        self.assertIsNone(plurality(["352","343"]))
        self.assertEqual(plurality(["352","343"],True),"352")

    def test_permutations_and_distinct_clubs(self):
        pts = {i:(x,y)for i,(_,x,y)in enumerate(template())}
        ids, xy = normalize(pts)
        training = [Library(i,1,club,ids,xy,label,{k:str(k) for k in ids})
                    for i,(club,label) in enumerate([(1,"343"),(2,"352"),(2,"352"),(3,"343"),(4,"343")])]
        truth = {i: Period(b.activity,b.club,1,1,0,1,b.formation,{}, {}) for i,b in enumerate(training)}
        fold = omit(1,truth|{9:replace(truth[3],formation="343")},training)
        query = {20-i:(v[0]+5,v[1]*.9)for i,v in pts.items()}
        name,roles,books = predict(fold,query,True)
        self.assertEqual(name,"343")
        self.assertEqual(books,[2,3,4])
        self.assertEqual(roles,{20-i:str(i)for i in pts})
        self.assertEqual(predict(fold,query,False),(None,{},[]))
        with self.assertRaises(ValueError):
            predict(Excluded(1,"343",tuple(training)),query,True)

    def test_reference_uses_expert_labels_of_training_clubs_only(self):
        pts={i:(x,y)for i,(_,x,y)in enumerate(template())}
        sample=Period(21,14,1,1,0,2,"bad",{1:"wrong"},pts)
        label=replace(sample,formation="442",roles={1:"RCB"})
        book,=reference([sample],expand([label]),{sample.key:{"known":{"top":["433"]}}})
        self.assertEqual((book.formation,book.roles[1]),("442","RCB"))

    def test_production_ranker_and_abstention(self):
        xy=[[i+1,x,y] for i,(_,x,y) in enumerate(template())]
        with engine() as read:
            a,b,c,d = read("control", [[2.,xy],[2.,xy[:-1]],[2.,xy[:-1]+[[10,108,24]]],[2.,[]]],True)
        self.assertEqual(a["known"]["top"][0],"442")
        self.assertAlmostEqual(a["known"]["distance"],0.)
        self.assertEqual(proxy(a["known"],"442")[2],"LCB")
        self.assertEqual(proxy(a["known"],"4141"),{})
        for row in (b,c,d):
            self.assertIsNone(row["known"])
            self.assertIsNone(row["unknown"])
        self.assertEqual(tick("442",None)["n"],1)
        self.assertEqual(tick("442",a["known"])["accepted"],1)


if __name__=="__main__":
    unittest.main()

