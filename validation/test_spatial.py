"""Small manufactured cases exercise geometry, scoring and time windows, never the reported datasets."""
from __future__ import annotations

from copy import deepcopy
import unittest
import numpy as np

import snframe_score as screen
import wall_compare as score
import wall_fit as fit
import wall_image as img
import wall_transfer as video
import wall_views as views


def player(i,side,x,y):
    a=x*4;b=y*4
    return [i,side,"player",a-4,b-24,a+4,b,x,y]


def frame():
    crew=[player(1,"H",25,34)]+[player(i+2,"A",16,33+i)for i in range(3)]
    return dict(img.empty(),p=crew,state="play",b=[100,136,.95,"ball",25,34],map=True,owner=1)


class Screen(unittest.TestCase):
    def test_pair_cardinality_precedes_highest_single_overlap(self):
        # Perfect 0->0 would leave row 1 unmatched. Both cross links exceed .5.
        a=[[0,0,10,10],[3,0,13,10]]
        b=[[0,0,10,10],[-3,0,7,10]]
        self.assertEqual(screen.pair(a,b),{0:1,1:0})
        self.assertEqual(screen.pair(a,[]),{})
        self.assertEqual(screen.pair(a,a),{0:0,1:1})

    def test_teams_are_relative_and_unknowns_cannot_vote(self):
        labels=[[k]for k in ("Player team left","Goalkeeper team left","Player team right","Player team left")]
        people=[[0,k]for k in ("A","A","H","?")]
        y=screen.sides(labels,people,{1:1,0:0,3:3,2:2})
        self.assertEqual((y["pairs"],y["linked"],y["votes"],y["correct"]),(6,6,3,3))
        self.assertEqual((y["same"],y["unequal"]),(1,2))

    def test_ball_offer_rejection_and_no_single_truth(self):
        rec=dict(frame=dict(b=[26,30]),joint=[[10,20,.4,"joint"]],special=[[[26,30,.8,"expert"]]])
        counts=screen.evidence([[10,20,21,25]],rec)
        self.assertEqual((counts["any_hit"],counts["top_hit"],counts["lost"],counts["final_loose"]),(1,0,1,1))
        self.assertEqual(screen.evidence([],rec)["noneOut"],1)
        several=screen.evidence([[1,2,3,4],[10,20,21,25]],rec)
        self.assertEqual((several["any_hit"],several["multipleOut"]),(0,1))

    def test_three_overlapping_actors_are_not_known_teammates(self):
        f=frame()
        refs=[["Player team right",*a[3:7]]for a in f["p"]][1:]
        f["p"][2][1]="?"
        scores=screen.near_wall(refs,f["p"],{0:1,1:2,2:3},[[58,102,76,138]],dict(one=1,final_hit=1))
        self.assertEqual([scores[k]for k in ("trio","found","labelled","wallHit","withBall")],[1,1,0,1,0])


class Cues(unittest.TestCase):
    def test_no_fabricated_people_or_ball(self):
        for arm in img.VARIANTS:
            z,r,m=img.features(img.empty(),arm)
            self.assertEqual(r.shape,(0,4))
            self.assertEqual(len(m),0)
            self.assertTrue(np.isfinite(z).all())
            n=img.features(frame(),arm)
            self.assertEqual(n[2].shape[1],m.shape[1])
            self.assertEqual(len(n[0]),len(z))

    def test_team_flip_identity_disguise_and_clock_do_not_change_features(self):
        f=frame()
        g=deepcopy(f)
        g.update(owner=None,t=600,scene=11,kind="Corner",truth=999)
        for p in g["p"]:
            p[1]="H"if p[1]=="A"else"A"
            p[0]+=22
        for arm in img.VARIANTS:
            for a,b in zip(img.features(f,arm),img.features(g,arm),strict=True):
                np.testing.assert_array_equal(a,b)

    def test_pixel_features_cannot_access_ground_coordinates(self):
        h=frame()
        missing=dict(h,p=[p[:7]for p in h["p"]],b=h["b"][:4],map=False)
        for a,b in zip(img.features(h,"screen"),img.features(missing,"screen"),strict=True):
            np.testing.assert_array_equal(a,b)
        self.assertFalse(np.array_equal(img.features(h,"pitch")[0],img.features(missing,"pitch")[0]))
        for z in img.features(missing,"pitch"):self.assertTrue(np.isfinite(z).all())

    def test_scale_then_remap_and_no_synthetic_air_ball(self):
        f=frame()
        high=deepcopy(f)
        for p in high["p"]:p[3:7]=[t/.75 for t in p[3:7]]
        high["b"][:2]=[v/.75 for v in high["b"][:2]]
        h=np.diag([.25,.25,1])
        self.assertEqual(img.normalize(high,.75,h),f)
        f["b"]=[100,136,.8,"air"]
        self.assertEqual(len(img.normalize(f,1.,h)["b"]),4)
        self.assertFalse(img.cast(f).ball_on)
        self.assertEqual(img.normalize(dict(f,state="off",map=False),1.,h)["map"],False)

    def test_identical_envelope_group_generated_once_and_bounded(self):
        f=frame()
        f["p"]=[player(i,"A",20,33+.12*i)for i in range(45)]
        a=img.cast(f)
        groups=img.proposals(a,True)
        self.assertEqual(a.n,30)
        self.assertEqual(len(groups),len(set(groups)))
        self.assertEqual(max(map(len,groups)),8)
        self.assertEqual(len([q for q in groups if len(q)==1]),30)

    def test_static_hypothesis_runs_production_wall_logic(self):
        f=frame()
        with views.timing.engine()as detector:
            self.assertEqual(detector("one",10,[f]),[[[],[]]])
            r=views.stationary(f,detector)
            np.testing.assert_array_equal(r,[[60,108,68,140],[60,108,68,140]])
            f["owner"]=None
            r=views.stationary(f,detector)
            np.testing.assert_array_equal(r,[[0,0,0,0],[60,108,68,140]])
            f["p"]=f["p"][:3]
            self.assertFalse(views.stationary(f,detector).any())


class GroupedSelection(unittest.TestCase):
    def test_labels_may_have_two_walls_but_only_one_call(self):
        best=fit.overlap([[1,2,4,5]],[[1,2,4,5],[1,1,5,6]])
        q=score.Output(np.array([2]),best,best,np.array([100]),90,np.array([1]),True)
        stats=score.report(q,np.array([True]))
        self.assertEqual([stats[t]for t in("tp","pred","ref","photos","ap")],[1,1,2,1,.5])

    def test_ap_includes_missed_positives_and_collapses_equal_scores(self):
        v=np.array([3,3,-1,2,0])
        right=np.array([1,0,0,1,1],bool)
        self.assertEqual(score.precision(v,right,4),round((.5+2/3+3/4)/4,7))
        self.assertEqual(score.precision(v[::-1],right[::-1],4),score.precision(v,right,4))
        self.assertIsNone(score.precision(v,right,0))

    def test_missing_groups_and_threshold_tie(self):
        i,s=fit.top(np.array([7,7,0,1]),np.array([0,0,2,3,4,4]))
        self.assertEqual(i.tolist(),[-1,0,2,3,-1])
        self.assertEqual(s.tolist(),[-1,7,0,1,-1])
        self.assertEqual(fit.select(np.array([31,25]),np.array([1,0]),np.array([True,False]))["cut"],31)
        self.assertEqual(fit.select(np.array([-1]),np.array([1]),np.array([False]))["cut"],160)

    def test_grouped_thresholds_never_sample_held_rows(self):
        docs=[dict(game=str(i),hash=str(i)+"_"+str(j),boxes=[],kind="Corner"if j==0 else"Other",
                   image="replays"if j==2 else"actions")for i in range(16)for j in range(40)]
        seq=fit.folds(docs)
        self.assertTrue(all(len(set(seq[i:i+40]))==1 for i in range(0,len(seq),40)))
        x=np.asarray([(int(r["kind"]=="Corner"),k%2)for k,r in enumerate(docs)],"f4")
        case=fit.task(fit.Images(docs,None,None,x,None,None,None),"corner")
        out=fit.tune(case,seq,9)
        self.assertEqual(out["point"]["ref"],16)
        for step in out["folds"]:
            self.assertEqual((step["frames"],step["hold"],step["positives"]),(468,156,12))
            self.assertEqual(step["sampled"],240)
        docs[0]["hash"]=docs[int(np.flatnonzero(seq!=seq[0])[0])]["hash"]
        with self.assertRaises(ValueError):fit.folds(docs)

    def test_degenerate_paired_intervals_report_valid_draws(self):
        items={str(j):{k:dict(tp=0,pred=0,ref=int(j==1))for k in score.MODEL_KEYS}for j in range(54)}
        result=score.paired(items)
        self.assertEqual(result["change"]["low"],0.)
        self.assertEqual(result["change"]["high"],0.)
        self.assertTrue(0<result["change"]["valid"]<score.REPEATS)


class Transfer(unittest.TestCase):
    def test_no_credit_outside_window_or_after_camera_change(self):
        status=np.array([[1,1],[1,1],[1,1],[1,1],[1,1],[2,1],[2,0],[2,1],[2,1]])
        v=np.array([1,0,1,0,0,1,1,1,1],bool)
        self.assertEqual(video.stable(v,status).astype(int).tolist(),[0,0,1,1,0,0,0,0,1])
        self.assertEqual(video.bursts(v,status,np.arange(9)*250),4)
        self.assertEqual(video.bursts(v,status,np.arange(9)*251),5)

    def test_native_sample_time_not_fps_approximation(self):
        self.assertEqual(video.window(video.TIMES,80,0),[0])
        self.assertEqual(video.window(video.TIMES,81,0),[1])
        self.assertEqual(video.window(video.TIMES,160,160),[0,1,2])
        self.assertEqual(video.window(video.TIMES,30000,2000),[])
        on=np.ones(180,bool)
        row=video.measure(on,np.ones((180,4),int),21000,2000,video.TIMES,1)
        self.assertEqual((row["lateRef"],row["late"],row["compare"],row["hit"]),(0,0,0,1))


if __name__=="__main__":unittest.main()

