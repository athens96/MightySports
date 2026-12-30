import unittest

from watch_channels import score


class ChannelEvidence(unittest.TestCase):
    def setUp(self):
        self.label=dict(scene=1,side="H",owner=2,runner=4,start=90,end=104,first=89,last=100,
                        kind="behind",targeted=True,received=True)
        self.item=dict(scene=1,side="H",owner=2,runner=4,start=8.7,at=10.0)

    def test_both_clocks_are_inclusive(self):
        q=score([self.item],[self.label])
        self.assertEqual([q[k] for k in ("readings","runner","exact","received","label/behind")],[1]*5)
        q=score([dict(self.item,at=10.2)],[self.label])
        self.assertEqual((q["runner"],q["linked"],q["exact"]),(1,1,0))
        self.assertEqual(score([dict(self.item,at=10.5)],[self.label])["runner"],0)

    def test_do_not_credit_another_player_period_or_owner(self):
        for delta in [dict(scene=2),dict(side="A"),dict(runner=3),dict(owner=5)]:
            self.assertEqual(score([{**self.item,**delta}],[self.label])["exact"],0)
        q=score([self.item],[self.label,self.label])
        self.assertEqual((q["runner"],q["ambiguous"],q["received"]),(1,1,0))

    def test_delivery_result_needs_earlier_question_and_a_supported_destination(self):
        row=dict(t=10.0,scene=1,channel=self.item)
        reply=dict(t=14.1,at=11.9,scene=1,reply="두 수비 사이",answerAt=10.0,delivery=dict(owner=2,to=4))
        self.assertEqual(score([row,reply],[self.label])["answerAgrees"],1)
        other={**reply,"delivery":dict(owner=2,to=5)}
        self.assertEqual(score([row,other],[self.label])["answerAgrees"],0)
        self.assertEqual(score([row,other],[dict(self.label,received=False,targeted=False)])["answerAgrees"],1)
        self.assertEqual(score([reply],[self.label])["answerAgrees"],0)
        with self.assertRaises(ValueError):
            score([{**row,"t":9.9}],[self.label])
        with self.assertRaises(ValueError):
            score([dict(self.item,at=10.01)],[self.label])
