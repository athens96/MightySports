import unittest
from watch_corners import pair, episodes


class TestCorners(unittest.TestCase):
    def setUp(self):
        self.episode=dict(scene=1,t=8.2,end=9.8,corner=dict(stage="setup",flag=[105,0],attack="H",taker=4,at=8.2))
        self.response=dict(scene=1,t=11,end=11.6,corner=dict(stage="route",flag=[105,0],attack="H",taker=4,
            at=9.8,departure=10,route="box"))
        self.target=dict(half=1,ms=10100,taker=4,team="H",flag=[105,0],area="farPost",kind="corner")

    def test_match_time_once_before_checking_team_or_spot(self):
        refs=[self.target]
        wrong={**self.response,"corner":{**self.response["corner"],"departure":10.1,"attack":"A"}}
        totals=pair([self.response,wrong],refs,"route")
        self.assertEqual((totals["calls"],totals["near"],totals["kind"],totals["side"]),(2,1,1,0))
        found=pair([self.response],refs,"route")
        self.assertEqual((found["at_flag"],found["actor"],found["short_agreement"]),(1,1,1))
        for patch in [dict(half=2),dict(ms=13000),dict(ms=None)]:
            q=pair([self.response],[{**self.target,**patch}],"route")
            self.assertEqual((q["reference"],q["near"]),(1,0))
        q=pair([self.response],[{**self.target,"kind":"throw"}],"route")
        self.assertEqual((q["near"],q["kind"],q["other"]),(1,0,1))

    def test_preparation_uses_its_last_tick_even_if_announcement_was_earlier(self):
        a={**self.episode,"t":2}
        self.assertEqual(pair([a],[self.target],"setup")["near"],1)
        data=dict(setPlays=[a,self.response],rows=[
          dict(corner=a["corner"],scene=1,t=8.3,observed=8.2),
          dict(corner=self.response["corner"],scene=1,t=12.1,observed=11,answerAt=8.3)])
        heard=episodes(data,heard=True)
        self.assertEqual(len(heard),2)
        self.assertTrue(heard[1]["reply"])
        data["rows"][0]["observed"]=0
        with self.assertRaises(ValueError):
            episodes(data,heard=True)

    def test_distinguishes_factual_wide_plays_from_flag_based_descriptions(self):
        for close in (False,True):
            description={**self.response,"corner":{**self.response["corner"],"byFlag":close}}
            for kind in ("corner","restart"):
                line=pair([description],[{**self.target,"kind":kind}],"route")
                self.assertEqual((line["calls"],line["flag_calls"],line["flag_kind"],line["wide_calls"]),
                                 (1,int(close),int(close and kind=="corner"),int(not close)))
