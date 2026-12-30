import test from 'node:test'
import assert from 'node:assert/strict'
import {CourtHistory} from '../web/court-analysis.mjs'
import {stitch} from './watch_timeline.mjs'

const frame=(t,scene=1)=>({t,scene,status:'play',players:[],ball:null,rims:[]})
const part=(t,attack=1)=>({sport:'basketball',config:{fps:25,attack},teams:['A','B'],edits:[],frames:[frame(t),frame(t+0.04)]})

test('preserves court track times and applies direction changes at the next observed frame',()=>{
 const run=stitch([part(0),part(1,-1),part(47,-1)])
 const history=new CourtHistory(run)
 assert.deepEqual(history.frames.map(f=>[f.t,f.attack]),[[0,1],[.04,1],[1,-1],[1.04,-1],[47,-1],[47.04,-1]])
 assert.notEqual(history.frames[1].scene,history.frames[2].scene)
 assert.equal(run.edits.length,1)
 assert.equal(run.duration,47.04)
 assert.throws(()=>stitch([part(1),part(1)]),/overlap/)
})
test('preserves rally durations and never joins players across two files',()=>{
 const a={frames:[frame(0),frame(.2),frame(.3,2)]}
 const b={frames:[frame(5),frame(5.1)]}
 const c=stitch([a,b],30)
 assert.deepEqual(c.frames.map(f=>f.scene),[1,1,2,3,3])
 assert.equal(c.sport,'tennis')
 assert.ok(Math.abs(c.frames[3].t-.3-1/30)<1e-6)
 assert.ok(Math.abs(c.frames[4].t-c.frames[3].t-.1)<1e-6)
 assert.equal(b.frames[0].t,5)
 assert.throws(()=>stitch([a,{frames:[]}],30),/empty/)
})

test('a gap during a time-out cannot leave commentary, focus or the map stuck in the previous interval',async()=>{
 const {sessionAt}=await import('./watch_timeline.mjs')
 const states=[94,150,211,400,431,468,540,603].map(sessionAt)
 assert.deepEqual(states.map(s=>s.team),[0,1,2,0,0,0,0,0])
 assert.deepEqual(states.map(s=>s.level),['all','all','all','key','off','all','all','all'])
 assert.deepEqual(states.map(s=>s.clean),[false,false,false,true,false,false,false,false])
 assert.deepEqual(states.map(s=>s.map),[true,true,true,true,true,false,true,true])
 assert.deepEqual(states.map(s=>s.cinema),[true,true,true,true,true,true,false,true])
 assert.deepEqual(states.map(s=>s.explain),[false,false,false,false,false,false,true,false])
})
