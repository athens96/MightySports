import unittest
import numpy as np
import moment_stream as s
import moment_source as src
import moment_hits as hits
import shape_history as geom


def point(i, t, name="442", side=1, fresh=True, margin=1, total=2):
    return i,side,t,0,None,name,fresh,margin,total,8


def shift(i,t,old="442",new="433",team=0,period=1):
    return dict(id=i,team=team,period=period,ms=t,before=old,after=new)


class SourceTest(unittest.TestCase):
    def test_equivalent_visible_features(self):
        for n in range(5,11):
            xy=np.random.default_rng(n).random((10,n,2))*[105,68]
            slow=np.array([geom.geometry({i:(x,y,0) for i,(x,y) in enumerate(q)},1,n) for q in xy])
            np.testing.assert_array_equal(src.features(xy),slow.astype("f4"))

    def test_paired_role_changes(self):
        data=src.transition({7:3,4:8,5:11,1:1},{7:8,4:3,1:1,9:11})
        self.assertEqual(data,dict(shared=3,moved=2,swap=True,departed=1,arrived=1))

    def test_rotation_and_outside(self):
        row=dict(p=[[1,"A","player",0,0,1,1,7,60],[2,"H","player",0,0,1,1,33,66],
                    [3,"A","keeper",0,0,1,1,3,33],[4,"H","player",0,0,1,1,108,70]])
        self.assertEqual(src.filtered(row,"defence"),[(98.,8.)])
        self.assertEqual(src.filtered(row,"attack"),[(33,66)])


class HistoryTest(unittest.TestCase):
    def test_unjoinable_match_has_no_signals(self):
        for method in s.ARMS:
            rows=s.observe([],np.zeros((0,2,14)),0,method)
            self.assertEqual(s.replay(rows,0,"442",0,True),([],[]))

    def test_no_future_with_tied_clocks_and_no_previous_period(self):
        v=np.array([[1,0]]*4+[[0,1]]*4)
        a=s.rolling(np.ones(8),np.ones(8),v)
        self.assertEqual(a["lead"].tolist(),[-1,-1,-1,0,0,0,0,-1])
        b=s.rolling(np.array([1]*4+[2]*4),np.ones(8),v)
        self.assertEqual(b["lead"].tolist(),[-1,-1,-1,0,-1,-1,-1,1])

    def test_horizon_is_inclusive_and_active_only(self):
        ts=np.array([0,1,2,3,120000,120001,120002])
        v=np.array([[1,0]]*4+[[0,0]]*3)
        a=s.rolling(np.ones(7),ts,v)
        self.assertEqual(a["support"].tolist(),[1,2,3,4,4,3,2])
        self.assertEqual(a["lead"][4],0)
        self.assertFalse(a["active"][4])
        z=s.rolling(np.ones(26),np.arange(26),np.array([[1,0]]*26))
        self.assertEqual(z["support"][-1],24)

    def test_three_new_readings_required(self):
        data=[point(1,0),point(2,1000),point(3,2000,fresh=False),point(4,3000),point(5,4000),point(6,63000)]
        calls,board=s.replay(data,0,"433",40,True)
        self.assertEqual(len(calls),1)
        self.assertEqual(calls[0]["id"],6)
        self.assertEqual(board,["433"]*5+["442"])
        self.assertFalse(s.replay(data,0,"433",60)[0])
        self.assertFalse(s.replay(data[:-1]+[point(6,63001)],0,"433",20)[0])
        self.assertFalse(s.replay(data[:-1]+[point(6,0,side=2)],0,"433",20)[0])

    def test_matching_uses_id_timestamp_and_team(self):
        gold=[shift(4,31000),shift(14,41000)]
        calls=[shift(3,31000),shift(12,40000),shift(18,42000,team=1)]
        self.assertEqual(hits.pair(gold,calls,"target"),[(0,1,9000)])
        self.assertEqual(hits.pair(gold,calls,"target",True),[(1,2,1000)])
        self.assertEqual(hits.pair(gold,[shift(14,41000,new="352")],"time"),[(1,0,0)])
        self.assertFalse(hits.pair(gold,[shift(14,41000,new="352")],"target"))
        self.assertFalse(hits.pair(gold,[shift(14,41000,period=2)],"time"))
        self.assertFalse(hits.pair(gold,[shift(14,41000,old="352")],"both"))

    def test_latest_legal_detection(self):
        gold=[shift(2,100)]
        self.assertEqual(hits.pair(gold,[shift(4,120100)],"both"),[(0,0,120000)])
        self.assertFalse(hits.pair(gold,[shift(5,120101)],"both"))


if __name__=="__main__":
    unittest.main()

