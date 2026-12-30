"""Protect period clocks, team changes, eligibility and matched comparison denominators."""
import unittest

import numpy as np

from press_windows import Timeline,stamp,outcomes,review,context
from press_pairs import metric,cell,sampled,timing,pair_totals,summarize,REPEATS,LABELS


def event(index,t,kind,team=1,owner=1,chain=5,period=1,pattern="Regular Play"):
    return dict(period=period,index=index,id=str(index),timestamp=t,team=dict(id=team),possession=chain,
                possession_team=dict(id=owner),play_pattern=dict(name=pattern),type=dict(name=kind))


def sample(yes,opponent=False,near=1.5,owner=1,period=1,turn=5):
    return dict(press=int(yes),support=0,near=near,zone=0,width=0,attack=10,defend=7,
                owner=owner,period=period,possession=turn,inside=False,failed=int(opponent),
                take=5000 if opponent else 0,active=0,against=0,same=0,quality=0,**{"for":0})


class Outcomes(unittest.TestCase):
    def test_milliseconds_and_fixed_boundaries(self):
        a=event(2,"00:00:01.06","Pass")
        self.assertEqual(stamp(a),1060)
        rows=[a,event(1,"00:00:02.000","Carry",2,2),event(3,"00:00:01.060","Shot",2,2),
              event(4,"00:00:06.060","Carry",2,2),event(5,"00:00:11.060","Shot",2,2),
              event(6,"00:00:11.061","Shot"),event(7,"00:00:12.000","Half End"),
              event(8,"00:00:03.001","Shot",period=2)]
        timeline=Timeline(rows)
        self.assertEqual(timeline.reordered,1)
        found=timeline.following(a)
        self.assertEqual([d for d,_ in found],[5000,10000])
        result=outcomes(a,found)
        self.assertEqual((result["take"],result["against"],result["for"]),(5000,10000,0))
        self.assertIsNone(timeline.following(rows[5]))
        self.assertIsNone(timeline.following(rows[-1]))
        with self.assertRaises(ValueError):
            stamp(event(1,"00:00:60.100","Pass"))

    def test_restart_or_opposition_defensive_action_is_not_an_open_opponent_play(self):
        a=event(1,"00:01:00.123","Pass")
        b=event(2,"00:01:00.456","Pressure",team=2)
        c=event(3,"00:01:01.123","Pass",chain=6,pattern="From Throw In")
        d=event(4,"00:01:03.123","Pass",2,2,7,pattern="From Throw In")
        x=outcomes(a,[(100,b),(1000,c)])
        self.assertEqual((x["take"],x["active"]),(0,0))
        y=outcomes(a,[(100,b),(1000,c),(3000,d)])
        self.assertEqual((y["take"],y["active"]),(3000,0))

    def test_single_shot_value_and_new_possession(self):
        a=event(1,"00:00:01.000","Pass")
        b=event(2,"00:00:02.000","Shot")
        c=event(3,"00:00:03.000","Shot")
        b["shot"]=dict(statsbomb_xg=.21)
        c["shot"]=dict(statsbomb_xg=.62)
        result=outcomes(a,[(1000,b),(2000,c)])
        self.assertEqual((result["quality"],result["same"],result["for"]),(.21,1000,1000))
        b["possession"]=6
        result=outcomes(a,[(1000,b)])
        self.assertEqual((result["quality"],result["same"],result["for"]),(0,0,1000))

    def test_zero_linked_frames_keep_fixture(self):
        a=event(1,"00:00:03.000","Pass")
        a["pass"]={}
        ref={k:{"n":0}for k in ("all","regular","completeCircle")}
        ref["summary"]=dict(plain=1,missingFrame=1)
        score,records=review("A",[a],[],lambda k,frames:[],ref)
        self.assertEqual((score["eligible"],score["assessed"],records),(0,0,[]))

    def test_verified_plan_rules(self):
        f=dict(owner=1,p=[[1,50,10]])
        q=dict(press="met",support="met",attack=8,defend=8,nearest=3,close=2,count=2)
        r=context(f,q,True)
        self.assertEqual((r["press"],r["support"],r["width"],r["zone"]),(1,1,1,2))
        with self.assertRaises(ValueError):
            context(f,{**q,"nearest":3.01},True)
        with self.assertRaises(ValueError):
            context(f,{**q,"count":1},True)


class Matching(unittest.TestCase):
    def test_both_groups_must_exist_in_the_same_team_and_geometry(self):
        x=sample(0,True,near=3)
        y=sample(1,False,near=2.1)
        z=sample(0,True,near=3.1)
        opposite=sample(1,True,near=2.9,owner=2)
        self.assertEqual(cell(x),cell(y))
        self.assertNotEqual(cell(x),cell(z))
        rows=[(q,q)for q in (x,y,z,opposite)]
        got=pair_totals(metric(rows,"press"))
        close=pair_totals(metric(rows,"close"))
        self.assertEqual((got["shared"],got["cells"],got["kept"]),(1,3,[1,1]))
        self.assertEqual(got["adj"],close["adj"])
        self.assertEqual(got["adj"][1][0],0)
        self.assertEqual(got["adj"][0][0],1)
        self.assertEqual((got["raw"][0][0],close["raw"][0][0]),(2,1))

    def test_balance_by_overlap_not_total_population(self):
        rows=[sample(0,False),sample(1,True),sample(0,True,owner=2)]+[sample(1,False,owner=2)]*3
        got=pair_totals(metric([(q,q)for q in rows],"press"))
        self.assertAlmostEqual(got["weight"],.5+.75)
        self.assertAlmostEqual(got["adj"][1][0],.4)
        self.assertAlmostEqual(got["adj"][0][0],.6)
        self.assertEqual(got["raw"][1][:2],[4,1])

    def test_rotate_within_period_and_team_only(self):
        rows=[sample(0,False),sample(1,True),sample(0,False,period=2),sample(1,True,owner=2)]
        out=sampled(rows)
        self.assertEqual(len(out["first"]),3)
        self.assertEqual(len(out["rolled"]),2)
        self.assertIs(out["rolled"][0][1],rows[1])
        self.assertIs(out["rolled"][1][1],rows[0])
        self.assertEqual(len(out["circle"]),0)
        self.assertEqual(timing(rows)["10"]["bins"]["take"],[0,0,0,0,2])

    def test_missing_cells_stay_null(self):
        row=sample(0,True)
        one=metric([(row,row)],"press")
        empty=metric([],"press")
        a=summarize(np.array([one,empty]),np.ones((REPEATS,2)))
        self.assertEqual(a["adj"][1],[None]*len(LABELS))
        self.assertEqual((a["both"],a["compared"],a["fixtures"]),(0,0,1))
        self.assertEqual(a["valid"],[0,0])
        self.assertEqual(a["lo"][1],[None]*len(LABELS))



class WindowDiagnostics(unittest.TestCase):
    def test_a_single_future_event_can_follow_two_passes(self):
        from press_audit import verify_times
        a,b=[event(i,"00:00:0"+str(i)+".000","Pass")for i in (1,2)]
        for x in (a,b):
            x["pass"]={}
        hit=event(3,"00:00:06.000","Carry",team=2,owner=2,chain=6)
        rows=[{**sample(0), "order":i,"time":i*1000,"take":6000-i*1000,"active":6000-i*1000}for i in (1,2)]
        values=verify_times(rows,[a,b,hit])
        self.assertEqual([values["take"+k]for k in ("Opportunities","Events","Repeated","Sequences")],[2,1,1,1])

    def test_closed_windows_and_no_cross_period_contamination(self):
        from press_audit import alternatives
        rows=[{**sample(0,owner=o,period=p),"time":t}for t,o,p in
              [(100,1,1),(5100,1,1),(5101,2,1),(10101,2,1),(100,2,2)]]
        values=alternatives(rows)
        self.assertEqual(values["spaced5"],[rows[0],rows[2],rows[4]])
        self.assertEqual(values["spaced10"],[rows[0],rows[3],rows[4]])
        self.assertEqual(values["recent"],[rows[1],rows[3]])
        self.assertEqual(values["isolated"],[rows[0],rows[2],rows[4]])

    def test_symmetry_and_unobserved_cells(self):
        from press_zones import location,build,verify
        self.assertEqual(location([120,0])[0],"50")
        self.assertEqual(location([20,40])[0],"12")
        self.assertEqual(location([63,65])[0],location([63,15])[0])
        a,b=sample(0,False),sample(1,True)
        c={**b,"zone":5}
        rows=[a,b,c]
        cells=build(rows)
        self.assertEqual(len(cells),18)
        self.assertEqual(pair_totals(cells["50"]["press"])["kept"],[0,0])
        verify({z:{k:pair_totals(u)for k,u in q.items()}for z,q in cells.items()},
               {k:pair_totals(metric([(v,v)for v in rows],k))for k in cells["00"]})

if __name__=="__main__":
    unittest.main()

