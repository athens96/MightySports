import unittest

from watch_styles import calls, score


class Styles(unittest.TestCase):
    def setUp(self):
        self.obs=[
            dict(scene=1,side="H",t=3.,observed=2.3,styles=["counter","escape","direct"]),
            dict(scene=1,side="H",t=3.4,observed=3.4,styles=["counter"]),
            dict(scene=1,side="A",t=3.9,observed=3.8,styles=["counter"]),
            dict(scene=2,side="A",t=6.,observed=5.9,styles=["low"])
        ]
        self.labels=[
            dict(index=0,scene=1,side="H",owner="H",kind="counter",phase="transition",start=20,end=34),
            dict(index=1,scene=1,side="H",owner="H",kind="direct",phase="direct",start=34,end=41),
            dict(index=2,scene=2,side="A",owner="H",kind="low",phase="finish",start=59,end=60),
        ]

    def test_visible_tags_and_unsupported_names_do_not_inflate_denominators(self):
        cand=calls(self.obs,2)
        self.assertEqual(len(cand),4)
        self.assertEqual(len(calls(self.obs,3)),5)
        self.assertEqual(cand[0]["t"],23)
        results=score(self.labels,cand)
        self.assertEqual(results["counter"]["shown"],3)
        self.assertEqual(results["counter"]["inside"],1)
        self.assertEqual(results["counter"]["opposite"],1)
        self.assertEqual(results["counter"]["paired"],1)
        self.assertEqual(results["direct"]["reference"],1)
        self.assertEqual(results["low"]["inside"],1)
        self.assertEqual(results["low"]["screen"],0)

    def test_repeated_calls_can_only_cover_one_reference_phase(self):
        item=self.obs[0]
        data=calls([item,dict(item,observed=2.8)],2)
        results=score(self.labels,data)
        self.assertEqual(results["counter"]["inside"],2)
        self.assertEqual(results["counter"]["paired"],1)
        with self.assertRaises(ValueError):
            calls([dict(item,t=1.8)],2)
        with self.assertRaises(ValueError):
            calls([dict(item,styles=["direct","direct"])],2)

    def test_opponent_title_is_counted_for_the_defending_team(self):
        label=dict(index=2,scene=1,side="A",owner="H",kind="mid",phase="create",start=20,end=40)
        shown=dict(self.obs[0],opposite=dict(side="A",kind="mid"))
        counts=score([label],calls([shown],2))
        self.assertEqual(counts["mid"]["inside"],1)
        self.assertEqual(counts["mid"]["opposite"],0)
        with self.assertRaises(ValueError):
            calls([dict(shown,opposite=dict(side="H",kind="mid"))],2)
