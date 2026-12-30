"""Edge cases are independent checks, never additional real matches."""
from __future__ import annotations
import unittest

import fixture_cup as cup
from fixture_diag import missed
from fixture_events import Record, read_wy, read_sb, stamp
from fixture_run import engine, result
from fixture_sources import decoded, unique
from score_fixture import rest, fd_differences, shoot_score

def wy(t,side,period,category,tag,player=1):
    return dict(eventId=category,subEventId={3:35,9:90,10:100,7:72}.get(category,85),
                teamId=side,matchPeriod=period,eventSec=t,playerId=player,tags=[{"id":tag}])

def fixture():
    return dict(teamsData={"11":dict(side="home",teamId=11),"22":dict(side="away",teamId=22)})

def from_wy(rows):
    return read_wy(fixture(),rows,{11:"홈",22:"원정"},{1:'@player',2:'W, "G"'})

def app(record):
    with engine()as call:
        return result(record,1,call)

class Recording(unittest.TestCase):
    def test_added_time_belongs_to_correct_period(self):
        self.assertEqual(stamp(1,0),"1")
        self.assertEqual(stamp(1,2699.99),"45")
        self.assertEqual(stamp(1,2700),"45+1")
        self.assertEqual(stamp(2,2700),"90+1")
        self.assertEqual(stamp(3,899.999),"105")
        self.assertEqual(stamp(3,901),"105+1")
        self.assertEqual(stamp(4,975),"120+2")
        with self.assertRaises(ValueError):stamp(5,100)

    def test_unobserved_is_not_a_draw(self):
        data=from_wy([wy(12,11,"1H",10,1802),wy(10,22,"2H",10,1802,2)])
        t=app(data)
        self.assertIsNone(t["raw"])
        self.assertEqual(t["known"],[0,0])
        self.assertEqual(rest(t,[0,0],"D")["empty"],"absent")

    def test_pair_goal_with_keepers_concession_and_stoppage(self):
        data=from_wy([wy(2776,11,"1H",10,101),wy(2777,22,"1H",9,101,2),
                      wy(2,11,"2H",7,102),wy(4,22,"2H",9,101,2)])
        t=app(data)
        self.assertEqual(t["periods"],{"1":[1,0],"2":[1,1]})
        self.assertEqual(t["people"][0]["goal"],1)
        self.assertEqual(t["checks"]["csv"],3)
        self.assertEqual(t["checks"]["clock"],2)

    def test_penalties_do_not_increment_the_final_score(self):
        data=from_wy([wy(2701,11,"1H",10,101),wy(1,22,"2H",3,101),
                      wy(1,11,"E1",10,1802),wy(1,22,"E2",10,1802),
                      wy(0,11,"P",3,101),wy(.7,22,"P",9,101),wy(30,22,"P",3,1802)])
        a=app(data)
        self.assertEqual(a["known"],[1,1])
        self.assertEqual(a["totals"]["penalty"],[0,1])
        self.assertEqual(shoot_score(a),[1,0])
        checked=rest(a,[1,1],"H",pk=[1,0])
        self.assertEqual(checked["resolverPK"],"ok")
        self.assertNotIn("confirm",checked)

    def test_own_goal_credits_the_team_once_even_if_both_markers_exist(self):
        meta={k+"_team":{k+"_team_id":i,k+"_team_name":k}for k,i in [("home",1),("away",2)]}
        events=[
            dict(period=1,timestamp="00:32:41.200",team={"id":1},type={"name":"Own Goal Against"},player=dict(id=4,name="A")),
            dict(period=1,timestamp="00:32:41.250",team={"id":2},type={"name":"Own Goal For"}),
            dict(period=2,timestamp="00:41:51.040",team={"id":1},type={"name":"Half End"}),
        ]
        actual=app(read_sb(meta,events,[]))
        self.assertEqual(actual["known"],[0,1])
        self.assertEqual(actual["people"],[])
        self.assertEqual(actual["checks"]["grouped"],0)
        self.assertEqual(actual["diagnostic"]["ownMismatch"],0)

    def test_ambiguous_shirt_is_omitted_and_unique_name_is_kept(self):
        record=Record([2,3],["Home","Away"])
        players=[dict(player_id=i,player_name=f"p{i}",jersey_number=no)for i,no in enumerate([0,6,6,10],1)]
        record.lineup([dict(team_id=2,lineup=players)])
        for i in range(1,5):
            record.set(1 if i<=2 else 2,i,2,i,f"p{i}")
            record.record("shot")
        q=app(record)
        self.assertEqual(q["checks"]["rightNumber"],1)
        self.assertEqual(q["diagnostic"]["unusable"],3)

    def test_reference_matches_a_later_goal_before_weaker_pairs(self):
        record=dict(key=5,special=[
            dict(type="goal",team="H",period=2,sec=60,minute="47",name="현"),
            dict(type="goal",team="H",period=2,sec=120,minute="48",name="진")])
        sheet=dict(score=[2,0],goals=[dict(side="H",player="진",minute=m)for m in ("47","48")])
        with cup.comparator()as check:
            out=check(["홈","원정"],record,{"sheet":sheet})["sheet"]
        self.assertEqual(out["exact"],1)
        self.assertEqual(out["minute"],1)
        self.assertEqual(out["full"],0)
        self.assertEqual(out["correct"],1)

    def test_identity_and_period_survive_a_tolerance(self):
        def v(minute,p=1,team="H"):
            return dict(number="8",period=p,team=team,m=minute)
        self.assertEqual(cup.by_time([v(45)],[v(46,2)],1),0)
        self.assertEqual(cup.by_time([v(44)],[v(44,team="A")],0),0)
        self.assertEqual(cup.by_time([v(30),v(31)],[v(31)],1),1)
        self.assertEqual(cup.by_time([v(31),v(30)],[v(31),v(32)],1),2)

    def test_one_keeper_event_does_not_erase_another(self):
        self.assertEqual(missed([10.,14.],[11.,12.,15.],3),1)
        self.assertEqual(missed([8.],[10.],1),1)
        self.assertEqual(missed([8.],[10.],2),0)
        self.assertEqual(missed([],[],None),0)

    def test_yellow_rule_uses_the_same_player(self):
        q=dict(special=[dict(type="yellow",team="H",player=1),
                        dict(type="red",team="H",player=1,second=True),
                        dict(type="red",team="A",player=1,second=True)])
        base=dict(shot=[3,5],foul=[9,10],red=[1,1],yellow=[1,0],corner=[0,2])
        q["totals"]=base
        ref=dict(base,yellow=[0,0])
        self.assertEqual(fd_differences(q,ref,True)["cautions"]["correct"],2)
        self.assertEqual(fd_differences(q,ref,False)["cautions"]["correct"],1)

    def test_no_id_is_reused_to_link_results(self):
        self.assertEqual(decoded("Mal\\u00e1ga"),"Malága")
        with self.assertRaises(ValueError):
            unique([(("a","b"),3),(("a","b"),4)])

if __name__=="__main__":
    unittest.main()

