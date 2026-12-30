// Compare the live pitch reader with the local archive. The game report
// shares the same observations, so this checks consistency, not OCR accuracy.
import assert from 'node:assert/strict'
import {choiceAudit} from './watch_choices.mjs'
import { bb } from '../tools/sources.mjs'
import { auditTimeline } from '../tools/watch-audit.mjs'

const load=name=>import(new URL(name+'.mjs',bb))
const {diamondWatch}=await load('diamond-watch')
const {deriveGame}=await load('game')
const {pitchNames}=await load('pitch-caption')
const {readMeasurement}=await load('analysis')
const clips=await load('recorded-clips')

function prefix(data,t) {
  const keep=rows=>rows.filter(x=>x.confirmed<=t)
  return {
    teams:data.teams,events:keep(data.events),counts:keep(data.counts),
    graphics:keep(data.graphics).map(g=>({...g,end:Math.min(t+1,g.end)})),
    spans:data.spans.filter(s=>s.start<=t).map(s=>({...s,end:Math.min(t+1,s.end)})),
    actions:data.actions.filter(e=>Math.max(e.confirmed??0,e.endMs,e.pitcherTail?.at(-1)?.ms??0)<=t)
  }
}
async function verify(key) {
  const record=await readMeasurement(clips[key],true)
  const data={...record,actions:record.analysis.vision.events}
  const read=diamondWatch(data)
  const views=[],unique=new Map()
  let timed=0, changedSpeed=0, sameType=0
  const times=Array.from({length:Math.floor(record.sourceMs/100)+1},(_,i)=>i/10)
  const candidates=new Map()
  for(const t of [...times,...record.counts.map(r=>r.confirmed/1000)].sort((a,b)=>a-b)) {
    const c=read(t)
    if(c.key?.startsWith('battle/') && !candidates.has(c.key))candidates.set(c.key,c)
  }
  for (const c of candidates.values()) {
    if(!c.flow)continue
    const t=c.t, count=record.counts.find(q=>q.confirmed===Math.round(c.at*1000))
    const {flow:q}=c
    assert.equal(q.kind,'pitches')
    assert.ok(q.samples.length>=2 && q.samples.length<=5)
    assert.equal(Math.round(q.at*1000),count.confirmed)
    assert.deepEqual(q.ids,q.samples.map(p=>p.id))
    assert.deepEqual(read(t,'home').flow,q)
    assert.deepEqual(read(t,'away').flow,q)
    // Rebuild from scratch with later video, captions and scorecard removed.
    assert.deepEqual(diamondWatch(prefix(data,Math.round(t*1000)))(t).flow,q)
    assert.ok(!read(q.at-.0001).flow?.ids.includes(q.ids.at(-1)))
    for(const [i,p] of q.samples.entries()){
      const raw=data.actions.find(e=>e.id===p.id)
      assert.ok(raw.kind==='pitch' && raw.view==='plate' && raw.ball.length>=3 &&
        raw.review!=='reject' && p.at===raw.ms/1000 && raw.confirmed/1000<=p.known &&
        p.at<p.known && p.known<=q.at)
      if(i) {
        const last=q.samples[i-1]
        assert.ok(last.at<p.at && last.tally+1===p.tally && last.after===p.before &&
          last.pitcher===p.pitcher && last.batter===p.batter)
      }
      if(unique.has(p.id))assert.deepEqual(p,unique.get(p.id))
      unique.set(p.id,p)
      timed++
    }
    if(q.title.includes('연속'))sameType++
    if(q.changedSpeed)changedSpeed++
    views.push(q.at)
  }
  const reference=deriveGame(record).speeds
  const typeCounts={}, names={},issues=[]
  let sameSpeed=0,sameTypeLabel=0,withType=0
  for(const [id,p] of unique){
    const row=reference.find(s=>s.pitchId===id)
    const match=row && row.value===p.value && row.unit===p.unit && row.ms/1000===p.at
    if(match)sameSpeed++
    if(p.type)withType++
    const type=row && p.type===pitchNames[row.pitchType]
    if(p.type && type)sameTypeLabel++
    if(!match || p.type && !type || row?.pitcher && row.pitcher!==p.pitcher ||
       row?.batter && row.batter!==p.batter)issues.push(id)
    typeCounts[p.type||'미확인']=(typeCounts[p.type||'미확인']||0)+1
    names[p.pitcher]=1
  }
  const conditions=[]
  for(const [focus,level] of [['','all'],['home','all'],['away','all'],['','key'],['','off']]){
    const choices=choiceAudit()
    const seen=new Set(),shown=new Set()
    const stats=auditTimeline(times,t=>read(t,focus),{level,
      onFrame(c,view,detail){
        choices.update(c,{view})
        if(detail?.flow?.kind==='pitches')seen.add(detail.flow.at)
      },
      onCue({cue}){
        if(cue.flow?.kind==='pitches')shown.add(cue.flow.at)
      }
    })
    assert.equal(stats.invalid,0)
    if(level==='off')assert.equal(stats.cues,0)
    for(const t of [...shown,...seen])assert.ok(views.includes(t))
    const {frames,reports,cues,highlights,logged,repeated18,underOne,tones,invalid}=stats
    conditions.push({focus,level,frames,reports,cues,highlights,logged,repeated18,underOne,tones,invalid,
      choices:choices.result(),withSequenceOnDesk:seen.size,withSequenceOnCue:shown.size})
  }
  return {key,sourceMs:record.sourceMs,pitches:data.actions.filter(p=>p.kind==='pitch').length,
    battles:candidates.size,sequences:views.length,timed,unique:unique.size,
    pitchers:Object.keys(names).length,sameType,changedSpeed,sameSpeed,withType,sameTypeLabel,
    typeCounts,issues,conditions}
}

const report=[]
for(const key of ['league','marineros'])report.push(await verify(key))
console.log(JSON.stringify(report,null,2))
assert.deepEqual(report.map(q=>q.issues),[[],[]])
