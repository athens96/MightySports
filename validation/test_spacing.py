"""Cross-implementation and adversarial cases for the broadcast spacing review."""
from collections import Counter
from types import SimpleNamespace
from unittest import TestCase

import numpy as np

import spacing_input as source
import spacing_rules as rules
from results_check import recompute_alerts
import sideline_audit as retrieval


def row(left,right,opposing=True):
    candidates = [[1,"H","player",0,0,12,80],[2,"A","player",20,0,27,70],
                  [3,"H","player",0,0,1,1],[4,"H","keeper",0,0,200,200]]
    pairs = {10:candidates[0],11:candidates[1]} if opposing else {}
    return SimpleNamespace(observed={"state":"play"},candidates=candidates,pairs=pairs,
                           athletes=[dict(id=10,side=left),dict(id=11,side=right)])


class TestBroadcast(TestCase):
    def test_first_observation_cannot_borrow_a_future_identity(self):
        f = row("left","right")
        cross = row("right","left")
        ambiguous = row("left","left")
        unmatched = row("right","left",False)
        self.assertEqual(source.attempts([ambiguous,unmatched,cross,f]),
                         dict(trace="xxA",at=2,attempts=3,early="A"))
        self.assertIsNone(source.attempts([ambiguous]*10+[f])["at"])
        f.observed["state"]="replay"
        self.assertEqual(source.identified(f),"-")
        self.assertEqual(source.attempts([f]*9+[cross]+[f])["at"],9)

    def test_reference_and_confirmed_have_distinct_onsets(self):
        ref = "NYYYYNNYYYYUYY"
        obs = "YYNUYUNYYYYUNY"
        s = [1]*len(obs)
        q,events = rules.detail(ref,obs,s)
        self.assertEqual((q["episodes"],q["found"],q["carried"],q["initiated"]),(2,2,1,2))
        self.assertEqual((q["falseStart"],q["trueStart"],q["openStart"]),(1,3,0))
        self.assertEqual(events[0],(1,4,1,1,4))
        x,y = recompute_alerts(ref+"U"*46,obs+"U"*46,"1"+"0"*59)
        self.assertEqual((x["found"],x["initSteps"],y),(2,3,[0,0]))
        self.assertEqual(rules.stable("YYNNYUYYY",[1,2,2,2,2,2,2,2,2]),"UUUNUUUYY")

    def test_continuous_false_positive_does_not_count_as_new(self):
        ref = "NNYYYUYYYYYY"
        obs = "YYYYYYYYYYYY"
        r,h = rules.detail(ref,obs,[1]*len(obs))
        self.assertEqual([r[q]for q in ("episodes","found","carried","initiated","falseStart")],[2,2,2,0,1])
        self.assertEqual(h[1][-1],-1)
        r,_ = rules.detail(ref,obs,[1]*6+[2]*6)
        self.assertEqual((r["initiated"],r["initiatedSoon"],r["carried"]),(1,1,1))

    def test_early_confirmation_applies_to_the_next_tick(self):
        data = {"orientation":{"early":"A","at":1,"audit":"H"},"scenes":[0]*5,
                "reference":[[[5,31.,32.],[5,22.,40.]]]*5,
                "views":{"app":[[[5,20.,61.],[5,34.,32.]]]*5}}
        self.assertEqual(rules.codes(data,"depth","app","early",0),"UUYYY")
        self.assertEqual(rules.compare(data,"depth","app","early",0)[1][1][2],"UUUYY")
        self.assertEqual(rules.codes(data,"width","app","audit",1),"YYYYY")
        self.assertEqual(rules.codes(data,"depth","app","audit",0),"NNNNN")
        data["orientation"]["early"]=None
        self.assertEqual(rules.codes(data,"depth","app","early",0),"UUUUU")

    def test_limits_and_exclusions(self):
        self.assertEqual(rules.decision([5,30,36],"depth"),"N")
        self.assertEqual(rules.decision([5,30,36],"width"),"N")
        self.assertEqual(rules.decision([4,None,35.99],"width"),"Y")
        self.assertEqual(rules.decision([4,42.,36],"depth"),"U")
        self.assertEqual(rules.decision([3,42.,24.],"width"),"U")
        with self.assertRaises(ValueError):
            rules.detail("XY","YY",[1,1])

    def test_cross_check_status_paths(self):
        rng = np.random.default_rng(2235)
        for _ in range(300):
            paths = ["".join(rng.choice(list("YYNU"),60)) for _ in range(2)]
            cuts = "1"+"".join(map(str,(rng.random(59)<.1).astype(int)))
            scenes = np.cumsum(list(map(int,cuts)))
            for seq in (paths[1],rules.stable(paths[1],scenes)):
                actual,hits = rules.detail(paths[0],seq,scenes)
                check,waits = recompute_alerts(paths[0],seq,cuts)
                self.assertEqual(actual,check)
                self.assertEqual([c-a for a,b,c,d,e in hits if c>=0],waits)
                rules.verify(rules.totals([(actual,hits,seq)]))

    def test_exact_common_clock(self):
        self.assertEqual(len(source.STEPS),60)
        self.assertEqual(source.STEPS,tuple(k*25//2 for k in range(60)))


class TestScreenGeometry(TestCase):
    def test_alternative_minimum_and_counts(self):
        rng = np.random.default_rng(2512)
        x = rng.integers(5,241,(31,90,160),dtype=np.uint8)
        y = (x[::3]+8)
        distance,a,b,count = retrieval.minima(retrieval.bins(x),y)
        self.assertEqual((distance,count),(retrieval.LIMIT,11))
        self.assertEqual(retrieval.confirm(x[b],y[a],distance)["ratio"],1.)
        y = np.concatenate([y]*10+[x[:1]])
        distance,a,b,count = retrieval.minima(retrieval.bins(x),y)
        self.assertEqual((a,b,distance,count),(110,0,0,111))


class TestPairedMovement(TestCase):
    def test_different_clock_decomposes_starts(self):
        import spacing_response as p
        from results_check import compare_spans
        ref="NNNNNYYYNNYYYYUU"
        old="YYNYYYYYNNYYNNYN"
        new="UYYYYNYNNNYYNUUY"
        diagnostic={k:old for k in p.board.ARMS}
        turns="1001000000000000"
        source=np.cumsum([int(s)for s in turns])
        a=p.difference(ref,old,new,source,diagnostic)
        expect=compare_spans({"now":old,"reference":ref,"cuts":turns},
                {"candidate":new},"candidate",{k:old for k in p.DIAGNOSTICS})
        self.assertEqual(Counter(a),expect)
        self.assertEqual((a["falseBase"],a["falseShared"],a["falseHeld"],a["falseExtra"]),(2,1,1,1))
        self.assertEqual((a["foundBoth"],a["startedBoth"],a["startedOnlyNext"]),(2,1,1))

    def test_team_correction_does_not_reverse_reference_order(self):
        import spacing_response as p
        row=[{q:c*60 for q in p.board.ARMS}for c in ("N","Y")]
        v=p.exposed(row,0,dict(early="H",audit="A",at=3),"early")
        self.assertEqual(v["V"],"U"*4+"Y"*56)
        self.assertEqual(v["B"],v["X"])
        self.assertEqual(v["S"],"U"*4+"N"*56)
        self.assertEqual(v["SX"],v["S"])
        self.assertTrue(all(z=="U"*60 for z in p.exposed(row,1,dict(early=None),"early").values()))

    def test_display_rounding_may_hide_threshold(self):
        from results_check import numeric_spacing
        f={"appN":"5","appDepth":"30.0000042","appWidth":"35.9999999"}
        self.assertEqual(numeric_spacing(f,"app","depth"),("Y",5,30.))
        self.assertEqual(numeric_spacing(f,"app","width"),("Y",5,36.))
        with self.assertRaises(ValueError):
            numeric_spacing(dict(f,appN="4"),"app","depth")
        with self.assertRaises(ValueError):
            numeric_spacing(dict(f,appDepth="nan"),"app","depth")

