"""Constructed unit examples verify boundaries only. They never enter real-game summaries."""
import itertools
import unittest

import numpy as np

import restart_live as live
import restart_taker as rt
import restart_clock as clock
import restart_compare as groups
import restart_video as video


def sample(x,y):
    return np.array([[x,y],[0.,0.],[2.,0.],[5.,5.]])


def data(series):
    return np.asarray([sample(*xy)for xy in series],float)


class Contact(unittest.TestCase):
    def test_ties_edges_and_nested_contact(self):
        self.assertEqual(rt.measure(sample(.25,0),10),(1,1,1))
        self.assertEqual(rt.measure(sample(.85,0),25),(None,1,1))
        self.assertEqual(rt.measure(sample(1.,0),25),(None,None,None))
        self.assertEqual(rt.measure(sample(.875,0),10),(None,1,1))
        self.assertEqual(rt.measure(sample(-1.5,0),10),(None,None,1))
        self.assertEqual(rt.measure(sample(-1.6,0),10),(None,None,None))
        self.assertEqual(rt.measure(sample(np.nan,np.nan),10),(None,None,None))

    def test_first_movement_is_not_retried_to_get_a_correct_answer(self):
        frames=data([(0,0),(0,0),(60,33),(.1,0)])
        q=rt.trial(np.array([100,200,300,400]),frames,10,180)
        self.assertEqual(q["base","0"],(1,0))
        self.assertEqual(q["edge","first"],(1,20))
        self.assertEqual(q["edge","motion"],(None,None))
        self.assertEqual(q["edge","200"],(None,None))

    def test_no_prehistory_or_late_samples(self):
        self.assertEqual(rt.trial(np.array([100,200]),data([(1,0),(.1,0)]),10,2000)["base","0"],(None,None))
        first=rt.trial(np.array([180]),data([(.1,0)]),10,180)
        self.assertEqual(first["base","first"],(1,0))
        self.assertEqual(first["base","motion"],(None,None))


class Signals(unittest.TestCase):
    def run_flags(self,series,hz=10):
        return live.checked(np.arange(len(series))*1000//hz,data(series),hz)

    def test_still_requires_full_second_and_inclusive_displacement(self):
        hold=[(8.,4)]*11
        self.assertEqual(self.run_flags(hold[:-1]+[(8.1,4)]),[])
        self.assertEqual(self.run_flags(hold+[(8.099,4)]),[])
        flags=self.run_flags(hold+[(8.1,4),(9,4)])
        self.assertEqual(flags,[live.Signal(11,1100,None,"restart",False)])
        self.assertEqual(self.run_flags(hold+[(8.06,4.08)]),flags)

    def test_missing_and_seen_are_not_interchangeable(self):
        hidden=(np.nan,np.nan)
        s=[hidden]*10+[(.1,0)]
        self.assertEqual(self.run_flags(s),[live.Signal(10,1000,1,"corner",True)])
        self.assertEqual(self.run_flags(s[1:]),[])
        self.assertEqual(self.run_flags([(0,0)]*10+[hidden,(0,0)]),[])
        self.assertEqual(len(self.run_flags(s+s)),2)
        self.assertEqual(self.run_flags([hidden]*25),[])
        self.assertEqual(len(self.run_flags([hidden]*25+[(.1,0)],25)),1)

    def test_dfl_clock_ties_are_dropped(self):
        self.assertEqual(clock.connect([1000,1300,9000],[1150,8900]),{2:1})
        self.assertEqual(clock.connect([1000,9000],[1100,8900]),{0:0,1:1})
        self.assertEqual(clock.connect([100],[9000]),{})
        self.assertEqual(clock.connect([],[]),{})

    def test_clock_partition_preserves_absent_gaps_and_resets(self):
        x=data([(2,0)]*26+[(8.,0),(8.,0),(np.nan,np.nan),(np.nan,np.nan),(.1,0)])[:,0]
        state=np.array([0]*26+[1,1,-1,-1,0])
        p=clock.partition(x,state,25)
        self.assertEqual((p["back"]["n"],p["back"]["afterStill"],p["unknown"]["n"]),(1,1,3))
        groups0,*_=groups.timeline(x,25)
        self.assertEqual([groups0[k]for k in ("gaps","entered","afterStill","longest")],[1,1,1,2])

    def test_predicted_type_boundaries(self):
        for xy,k in [((104.,2),"corner"),((5,1.5),"throw"),((1,35),"goal"),
              ((11,34),"penalty"),((94.,34),"penalty"),((52.5,34),"start"),
              ((52.5,36.1),"restart"),((-1.6,34),"unknown")]:
            self.assertEqual(live.location(xy),k)


class Pairing(unittest.TestCase):
    def test_highest_cardinality_beats_mutual_nearest(self):
        self.assertEqual(live.align([8,12],[5,9],3),{0:0,1:1})
        self.assertEqual(live.align([14,4,13],[8,None,12],9),{1:0,2:2})
        self.assertEqual(live.align([2,8],[5],3),{0:0})
        self.assertEqual(live.align([],[4,12],10),{})
        self.assertEqual(live.align([4,12],[None],10),{})

    def test_time_matching_cannot_choose_the_correct_actor(self):
        s=live.Signal
        q=live.mark([s(2,200,2,"throw",True),s(3,300,1,"corner",True)],
             [live.Label(210,1,"corner"),live.Label(None,1,"start")],{1:"H",2:"A"},100)
        self.assertEqual([q["all"][z]for z in ("calls","time","ref","available","team","kind","both")],[2,1,2,1,0,0,0])
        self.assertEqual((q["throw"]["calls"],q["corner"]["time"]),(1,1))

    def test_one_to_one_dynamic_programme_against_exhaustive_search(self):
        pool=[(),(1,),(1,4),(2,3),(2,6,10),(8,8,1,4)]
        for xs,ys in itertools.product(pool,pool):
            found=live.align(xs,ys,3)
            def options():
                for k in range(min(len(xs),len(ys))+1):
                    for a in itertools.combinations(xs,k):
                        for b in itertools.permutations(ys,k):
                            gaps=[abs(x-y)for x,y in zip(a,b)]
                            if max(gaps,default=0)<=3:yield k,-sum(gaps)
            self.assertEqual((len(found),-sum(abs(xs[a]-ys[b])for a,b in found.items())),max(options()))


class Broadcast(unittest.TestCase):
    @staticmethod
    def sample(i,x=None,scene=0):
        b=[]if x is None else [20,40,.9,"joint",x,34]
        return dict(t=i/10,state="play",scene=scene,p=[],b=b,map=True,owner=None)

    def test_reset_is_not_still(self):
        clips=[self.sample(i)for i in range(10)]+[self.sample(10,12.,1)]
        t=np.arange(11)*100
        self.assertEqual(video.scan(clips,t,10),[(10,"penalty",True,False)])
        clips[-1]["scene"]=0
        self.assertEqual(video.scan(clips,t,10),[(10,"penalty",True,True)])
        clips[-1]["b"][3]="air"
        self.assertEqual(video.scan(clips,t,10),[])

    def test_real_display_engine_needs_consistency(self):
        frames=[]
        for i in range(10):
            f=self.sample(i,20.)
            f["owner"]=9
            f["p"]=[[9,"A","player",1,2,3,4,20.1,34.]]+[
                 [n,"H","player",1,2,3,4,11.,y]for n,y in enumerate((33.,34.,35.),1)]
            frames.append(f)
        with video.engine() as call:
            results=call("trial",10,frames)
            self.assertEqual(results[0],[[],[]])
            self.assertEqual([set(p)for p in results[-1]],[{1,2,3}]*2)
            frames[5]["scene"]=1
            self.assertEqual(call("trial",10,frames)[-1],[[],[]])


if __name__=="__main__":unittest.main()

