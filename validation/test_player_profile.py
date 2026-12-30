"""Known lineups and short synthetic intervals, independent of the downloaded results."""
from __future__ import annotations

import unittest
import numpy as np
import player_bias as bias
import player_scope as scope
import player_table as book
import player_score as score
import player_pack as cards


def row(number,date,unit=None,role="mid",minutes=80,level=None):
    unit=number if unit is None else unit
    name="fixture"+str(number)
    x=number if level is None else level
    values=dict(passes=x,received=x+1,flank=x*.01,pace=100+x)
    return dict(date=date,identity=unit,person=unit,match=name,track=number,role=role,tip=15,
                minutes=minutes,reference=dict(values,runs=x+3),
                series={"10":{"seen":dict(values,passes=x-1),"whole":values}})


class Cards(unittest.TestCase):
    def test_member_requires_team_half_and_range(self):
        span=dict(name="period_1",start_frame=1,end_frame=2)
        player=dict(id=7,team_id=9,playing_time={"by_period":[span]})
        meta=dict(players=[{"key":"7","side":"A"}],sides={"9":"A"})
        source=dict(players=[player])
        query=lambda:scope.membership(source,meta,np.arange(5),np.array([1,1,2,2,2]))
        self.assertEqual(query().tolist(),[[False,k==1]for k in range(5)])
        player["playing_time"]["by_period"].append(span.copy())
        with self.assertRaises(ValueError):
            query()
        player["playing_time"]["by_period"]=[]
        self.assertFalse(query().any())
        meta["sides"]["9"]="H"
        with self.assertRaises(ValueError):
            query()

    def test_flip_and_tie(self):
        one=dict(dict.fromkeys((*book.MEASURES,*book.ACTIONS),0),visible=5,points=5,tracked=180,zones=[4,1,0],distance=450)
        result=book.summary([one,one],[False,True])
        self.assertEqual(result["area"],[4,2,4])
        self.assertIsNone(result["lead"])
        self.assertAlmostEqual(result["pace"],150)
        self.assertAlmostEqual(result["flank"],.8)
        self.assertIsNone(book.summary([one,None],[False,True])["pace"])
        self.assertIsNone(book.units(10,0))
        self.assertIsNone(book.leader([0,0,0]))
        self.assertEqual(book.leader([0,1,0]),1)

    def test_same_roster_window(self):
        boxes=[dict(half=1,slot=3,roster=2400,
                    seen=dict(area=[480,300,420],visible=1200,lead=0,flank=.75),
                    whole=dict(area=[840,420,840],visible=2100,lead=None,flank=.8,gap=0))]
        series=dict(windows=boxes)
        r=row(1,"2024-01-01")
        r["series"]["10"]=series
        summary=[q for q in score.window_summary([r],"10")if q["group"]=="field"]
        self.assertEqual([q["opportunities"]for q in summary],[1,1,1,0])
        self.assertEqual(summary[1]["known"],0)
        self.assertEqual(summary[1]["fractions"],1)
        series["windows"]=cards.pack_windows(boxes)
        v,=cards.split_windows(r,"10")
        self.assertEqual((v["startMinute"],v["wholeLead"],v["seenLead"]),(15,None,0))

    def test_motion_has_no_jump_or_gap(self):
        t=np.arange(16)
        xy=np.column_stack([t*.2,t*0])
        active=t<7
        values,parts=bias.fixed(xy,active,t)
        self.assertEqual(values.tolist(),[1.,1.,1.])
        for k in ("detected","some","none",*bias.SHIFT):
            self.assertEqual(parts[k].sum(),1)
        xy[2]+=30
        t[9:]+=1
        lengths,_=bias.fixed(xy,active,t)
        self.assertEqual(lengths.tolist(),[1.])

    def test_forecast_does_not_peek_at_same_day_or_reuse_same_person(self):
        first=[row(i,"2025-01-01")for i in range(1,7)]
        later=row(8,"2025-01-03",1)
        changed=row(12,"2025-01-02",12,role="fb")
        changed["person"]=1
        same=row(7,"2025-01-03",7,level=95)
        last=row(9,"2025-02-04",1)
        rows=[last,changed,later,*first,same]
        def find():
            return next(q for q in score.prospective(rows,"10")
                        if q["key"]==later["match"]and q["metric"]=="passes")
        v=find()
        self.assertEqual((v["peers"],v["previous"],v["peer"],v["observed"]),(5,1,8,16))
        self.assertEqual(v["seen_mean"],0)
        self.assertEqual(v["truth_mean"],2)
        same["tip"]=1
        last["reference"]["passes"]=90
        self.assertEqual(find(),v)
        later["minutes"]=60
        self.assertFalse(score.field(later))
        self.assertFalse(any(q["key"]==later["match"]for q in score.prospective(rows,"10")))

    def test_weighted_game_resampling(self):
        # Two appearances belong to the first game.
        draws=np.array([3,9]),np.array([0,0,1]),np.array([[2,0],[0,2]])
        self.assertEqual(score.paired_bootstrap([0,4,10],[1,1,1],draws),[1.2,8.8])
        self.assertIsNone(score.rho([1,1,1],[1,2,3]))
        self.assertEqual(score.rho([1,2,2,4],[4,3,3,2]),-1.0)


if __name__=="__main__":
    unittest.main()

