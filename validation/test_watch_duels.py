import unittest

from watch_duels import score, timeline


class Evidence(unittest.TestCase):
    def setUp(self):
        self.tag=timeline([
            (1,18,22,"player_possession",12,None,"p","H",""),
            (1,19,21,"passing_option",12,4,"p","H",""),
            (1,21,22,"on_ball_engagement",12,7,"p","H","pressing"),
            (1,24,25,"player_possession",12,None,"q","H",""),
            (1,24,25,"passing_option",12,2,"q","H",""),
            (2,19,21,"player_possession",12,None,"p2","H",""),
            (2,19,21,"passing_option",12,2,"p2","H","")])
        self.item=dict(t=2.8,observed=2.,scene=1,side="H",
            play=dict(owner=12,attack="H",near=[7,11],phase="high",option=4,nearest=2))

    def test_eventual_pressure_is_not_an_exact_match(self):
        counts=score([self.item],self.tag)
        self.assertEqual(counts["option"]["exact"],1)
        self.assertEqual(counts["option"]["nearest"],0)
        self.assertEqual(counts["high"]["carrier"],1)
        self.assertEqual(counts["high"]["engagement"],0)
        self.assertEqual(counts["high"]["engagement_300ms"],1)

    def test_same_actor_and_period_required(self):
        other=dict(self.item["play"],owner=6,near=[2,7])
        results=score([dict(self.item,play=other),dict(self.item,scene=2)],self.tag)
        self.assertEqual(results["option"]["shown"],2)
        self.assertEqual(results["option"]["carrier"],1)
        self.assertEqual(results["option"]["exact"],0)
        self.assertEqual(results["option"]["nearest"],1)
        self.assertEqual(results["high"]["nearby"],0)

    def test_require_correct_rival(self):
        first=dict(self.item,observed=2.1)
        second=dict(first,play=dict(first["play"],near=[10,11]))
        counts=score([first,second],self.tag)
        self.assertEqual(counts["high"]["engagement"],2)
        self.assertEqual(counts["high"]["nearby"],1)
        self.assertEqual(counts["high"]["unique"],1)
        self.assertEqual(counts["option"]["unique"],1)
        with self.assertRaises(ValueError):
            score([dict(first,observed=3.)],self.tag)

    def test_compare_recommendations_at_same_instant_and_owner_only(self):
        from watch_duels import paired
        before=dict(self.item,play=dict(self.item["play"],option=2))
        later=dict(self.item,observed=2.1)
        other=dict(self.item,play=dict(self.item["play"],owner=11))
        result=paired([before,before,later],[other,self.item],self.tag)
        self.assertEqual(result["same_frame"],1)
        self.assertEqual(result["found"],1)
        self.assertEqual(result["lost"],0)
        self.assertEqual(result["baseline"],0)
        self.assertEqual(result["new"],1)
        self.assertEqual(result["new_frames"],2)
        self.assertEqual(result["old_frames"],2)
        with self.assertRaises(ValueError):
            paired([self.item,before],[self.item],self.tag)

    def test_destination_for_one_pass_only_uses_last_eligible_pre_kick_pick(self):
        from watch_duels import destinations
        release={"id":"p","scene":1,"side":"H","track":12,"start":1.8,"from":3.,
                 "other":4,"outcome":"successful"}
        before=dict(self.item,t=2.,observed=2.)
        changed=dict(self.item,t=2.8,play=dict(self.item["play"],option=2))
        at_kick=dict(self.item,t=3.)
        after=dict(self.item,t=3.2)
        stale=dict(self.item,t=1.9,observed=1.7)
        results=destinations([stale,before,changed,at_kick,after],[release])
        self.assertEqual(results["offered"],1)
        self.assertEqual(results["taken"],0)
        self.assertEqual(results["other_success"],1)
        self.assertEqual(results["early_offered"],1)
        self.assertEqual(results["early_taken"],1)
        self.assertEqual(results["early_completed"],1)
        for entry in [at_kick,after,stale,dict(before,scene=2),dict(before,side="A"),
                      dict(before,play=dict(before["play"],owner=33))]:
            self.assertEqual(destinations([entry],[release])["offered"],0)
        failed=dict(release,outcome="unsuccessful")
        results=destinations([before],[failed])
        self.assertEqual(results["taken"],1)
        self.assertEqual(results["completed"],0)
