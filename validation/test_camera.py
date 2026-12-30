"""Numerical, threshold, rejection, and opportunity accounting tests without video inputs."""
import unittest

import numpy as np

import camera_candidates as options
import camera_check as scoring
import camera_risk as risk
import camera_truth as truth
import field_truth as reference
import pitch_fit as free
import pitch_pose as pose
from verify_sources import validate_relative


def derivative(fn,x):
    delta=1.e-6*np.eye(len(x))
    return np.column_stack([(fn(x+h)-fn(x-h))/(2.e-6)for h in delta])


def setup():
    q=np.array([-1.1,.065,.54,.45,1.75,.97,-.014])
    g=pose.ground(q)
    xy=np.array([[-.7,-.1],[-.65,.08],[-.12,.24],[.15,.3],[.25,.31],[.8,.33],
                 [.44,-.1],[-.12,-.25],[0.,0.],[.45,.18]])
    ground=free.divide(free.homogeneous(xy)@g.T)
    a=np.array([[-1.08,.17],[-.95,-.14],[-.85,.08],[-1.2,-.1],[-1.06,.21],[-1.,.19]])
    centers=free.homogeneous(a)
    lines=np.eye(3)[[0,0,1,1,0,1]]
    lines[:,2]=-np.sum(lines*centers,axis=1)
    marks=free.homogeneous(free.divide(centers@np.linalg.inv(g).T))
    return q,free.Samples(xy,free.homogeneous(ground),np.ones(10),marks,lines,np.ones(6))


class Geometry(unittest.TestCase):
    def test_camera_and_analytic_derivatives(self):
        q,marks=setup()
        g,j=pose.ground(q,True)
        self.assertTrue(pose.valid(q))
        np.testing.assert_allclose(pose.from_seed(g),q,atol=1.e-12)
        np.testing.assert_allclose(free.invert(free.convert(g)),g,atol=1.e-12)
        numeric=derivative(lambda p:pose.ground(p).ravel()[:8],q)
        np.testing.assert_allclose(j,numeric,rtol=1.e-6,atol=1.e-7)
        r,manual=free.residual(g,marks,True)
        np.testing.assert_allclose(r,np.zeros(len(r)),atol=1.e-10)
        def eval_grid(x):
            return free.residual(np.r_[x,1].reshape(3,3),marks)
        z=g.ravel()[:8]
        np.testing.assert_allclose(manual,derivative(eval_grid,z),atol=1.e-5)
        noisy=z+np.array([.01,0,-.005,.01,.02,-.01,.01,.013])
        _,j2=free.residual(np.r_[noisy,1].reshape(3,3),marks,True)
        np.testing.assert_allclose(j2,derivative(eval_grid,noisy),atol=1.e-5)

    def test_solve_and_corner_consistency(self):
        q,obs=setup()
        baseline=free.fit(obs)
        cam=pose.limited(obs,baseline)
        self.assertIsNotNone(cam)
        np.testing.assert_allclose(baseline["matrix"],free.convert(pose.ground(q)),atol=.0001)
        np.testing.assert_allclose(free.seed_lines(obs),pose.ground(q),atol=1.e-8)
        self.assertEqual(len(options.extend([options.condition(2,obs,cam)])[0]["features"]),options.DIMENSION)
        self.assertIsNone(pose.select(None,None))
        self.assertIs(pose.select(baseline,dict(cam,loss=baseline["loss"]+5.)),baseline)

    def test_reject_singular_and_physically_invalid(self):
        q,obs=setup()
        obs.image[:,1]=0
        obs.cut[:,1]=0
        self.assertIsNone(free.fit(obs))
        self.assertFalse(pose.valid(q*np.array([1,1,1,-1,1,1,1])))
        self.assertFalse(pose.valid(q*np.array([1,1,1,1,1,-1,1])))
        with self.assertRaises(FloatingPointError):
            free.divide(np.array([[2.,1.,0.]]))

    def test_recover_with_one_bad_point(self):
        q,obs=setup()
        obs.image[-1,:]+=[.22,.22]
        chosen=free.fit(obs)
        g=free.invert(np.asarray(chosen["matrix"]))
        e=free.partition(free.residual(g,obs),len(obs.image))[0]
        self.assertLess(np.max(e[:-1]),.5)
        self.assertGreater(e[-1],100)
        self.assertEqual(chosen["points"],9)


class Voting(unittest.TestCase):
    def test_rejection_boundary(self):
        p=dict(relative=24)
        self.assertTrue(risk.accept(p,25))
        self.assertFalse(risk.accept(p,30))
        self.assertTrue(risk.accept(dict(relative=-192),-200))
        self.assertFalse(risk.accept(None,-200))
        self.assertIsNone(risk.choose([],[]))
        rows=[dict(cut=cut,hit=5,large=0)for cut in risk.CUTS]
        rows[0].update(hit=7,large=1)
        self.assertEqual(risk.optimum(rows),95)

    def test_choose_by_reward_then_shape_condition_then_order(self):
        surface=lambda method,c:dict(fit=dict(method=method,condition=c),band=c)
        m=[surface("points",1),surface("pose",3),surface("pose",2),surface("pose",2)]
        sample=np.array([[80,15,1]]*4)
        self.assertEqual(risk.choose(m,sample)["index"],2)
        sample[0]=[81,14,1]
        self.assertEqual(risk.choose(m,sample)["index"],0)
        sample[0]=[82,10,4]
        self.assertEqual(risk.choose(m,sample)["index"],2)
        with self.assertRaises(ValueError):risk.choose(m,[])

    def test_forbid_wrong_split_training(self):
        for kind in ("valid","wc","test","film-test"):
            with self.assertRaises(ValueError):risk.collect(kind,"cpu")

    def test_only_pinned_release_inputs(self):
        name="pnl/SV_kp"
        url="https://github.com/mguti97/PnLCalib/releases/download/v1.0.0/SV_kp"
        def check(n,u):
            validate_relative(n,dict(url=u,digest="b"*64))
        check(name,url)
        for n,u in ((name,url+"?test"),("pnl/SV_lines",url),(name,url.replace("github.com","zenodo.org")),
                    ("calmarks/other.bin",url)):
            with self.assertRaises(ValueError):check(n,u)


class Accounting(unittest.TestCase):
    def test_filter_an_outlying_line_without_dropping_the_photo(self):
        edge=next(iter(reference.SEGMENTS))
        lines,p,g,ignored=truth.mask({edge:[dict(x=1.1,y=0),dict(x=1,y=1)]})
        self.assertFalse(lines)
        self.assertEqual((len(p),len(g),ignored),(0,0,1))
        self.assertEqual(truth.mask({edge:[dict(x=1.01,y=0),dict(x=1,y=1)]})[3],0)

    def test_failure_and_boundaries(self):
        ref=np.zeros((5,2))
        x=np.column_stack(([0,1,2,5,10.001],np.zeros(5)))
        s=scoring.evaluate(dict(app=None,gate=np.eye(3)),x,ref)
        self.assertEqual((s["app"]["measured"],s["app"]["scored"]),(0,0))
        q=s["gate"]
        self.assertEqual([q[k]for k in ("near","hit","large","far","gain","lost")],[2,3,1,1,3,0])
        self.assertEqual(list(truth.categories(np.linalg.norm(x,axis=1))),[0,0,0,1,2])
        s=scoring.evaluate(dict(app=np.eye(3),gate=None),x,ref)
        self.assertEqual(s["gate"]["lost"],3)
        self.assertEqual(s["app"]["both"],3)
        s=scoring.evaluate(dict(app=np.eye(3)),x[:0],ref[:0])["app"]
        self.assertEqual((s["mapped"],s["scored"],s["measured"],s["median"]),(1,0,0,None))

    def test_two_resolutions_and_full_grid(self):
        h=np.array([[.1,0,0],[0,.13,0],[0,0,1.]])
        good,pixels=reference.visible_grid(h)
        self.assertTrue(good.all())
        res=scoring.evaluate(dict(app=h),pixels,reference.GRID,mask=good)["app"]
        self.assertEqual(res["hit"],105*68)
        for k in (10,30):
            n=(105-k)*68+(68-k)*105
            self.assertEqual((res["span"+str(k)],res["hit"+str(k)]),(n,n))
        # Estimated map consumes the 960 x 540 image. The app consumes native pixels.
        frame=dict(points={"matrix":h@np.linalg.inv(truth.SCALE)},joint=None,candidates=[])
        maps=scoring.models(frame,None,60,dict(matrix=h),True)
        np.testing.assert_allclose(maps["points"],h,atol=1.e-10)


if __name__=="__main__":
    unittest.main()

