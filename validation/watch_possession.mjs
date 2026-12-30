/** Regression scenes selected while reviewing the local Belmont broadcast.
 * These checks measure retained/withheld suggestions, never true tactical intent.
 * node validation/watch_possession.mjs reports/Belmont-Watch.json [output.json]
 */
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {foot} from '../tools/sources.mjs'
import {commentaryClock} from '../web/watch.mjs'
import {repeatedPlays} from '../web/watch-repeat.mjs'
import {choiceAudit} from './watch_choices.mjs'
const {soccerReader}=await import(new URL('commentary.mjs',foot))
const {empty}=await import(new URL('match.mjs',foot))

const fixture=new URL('watch_possession.tsv',import.meta.url)
const baseline='d739f4e7a9691ac9f30beed06c16f117f6316be083aa70b4f6212b946d0e49b6'
const kinds=new Set(['pressure','support','guard','triangle','inside','isolated','arriving','lane',
  'closing','triangleOption','outnumbered','width','centre','wing'])
const track=c=>c?.board?.owner!=null && !c.reply && !c.inconclusive && !c.passive && !c.wait && kinds.has(c.key)
const observation=({t,side,key})=>({t,side,key})
export function readCases(){
  const rows=readFileSync(fixture,'utf8').split(/\r?\n/).slice(1).filter(Boolean)
  return rows.map(row=>{
    const [t,side,former,check,note]=row.split('\t')
    if(!Number.isFinite(+t) || !['H','A'].includes(side) || !kinds.has(former) ||
       !['play','wait','other','restart'].includes(check))throw Error('invalid scene '+row)
    return {t:+t,side,former,check,note}
  })
}
export function matchWindows(checks,cues){
  const picks=cues.filter(track).map(observation)
  const duels=cues.filter(c=>c.key==='contest' && !c.reply).map(observation)
  return checks.map(row=>{
    const span=row.check==='wait'?1.8:.6
    const inRange=p=>p.t>=row.t-1e-6 && p.t<=row.t+span+1e-6
    const first=picks.find(inRange)
    const same=picks.find(p=>inRange(p) && p.side===row.side)
    const contest=duels.find(p=>inRange(p) && p.side===row.side)
    return {...row,first,same,contest,hasContest:duels.some(inRange)}
  })
}

function group(samples) {
  const result={}
  for(const {check,first,same,former,contest,hasContest} of samples){
    const n=(result[check]??={count:0,any:0,side:0,original:0,contests:0,retained:0})
    if(hasContest)n.contests++
    if(same || contest)n.retained++
    n.count++
    if(first)n.any++
    if(same)n.side++
    if(same?.key===former)n.original++
  }
  return result
}

export function review(record){
  const read=soccerReader(),ed=empty(),talk=commentaryClock(),choices=choiceAudit()
  const hud=repeatedPlays(),desk=repeatedPlays()
  const calls=[],live=[],pairs=[],tones={}
  let previous
  const note=(memory,c,t,kind)=>{
    if(!c || c.wait || c.inconclusive || c.passive || !(c.good||c.next||c.caution))return
    const item=memory.record(c,t)
    if(item)pairs.push({kind,at:item.at,prior:item.cue.repeat.before.t,side:c.side,
      type:item.title,count:item.count,change:item.change})
  }
  for(const f of record.frames) {
    const c=read(record,ed,f.t)
    const tick=talk(c)
    choices.update(c,tick)
    const {view,detail}=tick
    if(view && view!==previous) {
      calls.push({...observation(view.cue),t:f.t,origin:view.cue.t,tone:view.tone,
        reply:view.cue.reply?.topic,advice:track(view.cue)})
      tones[view.tone]=(tones[view.tone]||0)+1
      if(track(view.cue) || view.cue.key==='contest')live.push({...observation(view.cue),t:f.t,board:{owner:view.cue.board.owner}})
      note(hud,view.cue,f.t,'hud')
    }
    previous=view
    note(desk,detail,f.t,'desk')
  }
  const samples=matchWindows(readCases(),live)
  const overview={frames:record.frames.length,calls:calls.length,tones,replies:calls.filter(c=>c.reply).length,
    advice:live.filter(track).length,contests:live.filter(z=>z.key==='contest').length,wall:calls.filter(c=>c.key==='wall').length,
    pairs:Object.fromEntries(['hud','desk'].map(kind=>{
      const selections=pairs.filter(p=>p.kind===kind)
      return [kind,{n:selections.length,withCount:selections.filter(p=>p.change).length}]
    })),checks:group(samples)}
  return {overview,samples,pairs,choices:choices.result(),calls}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const file=readFileSync(process.argv[2]||new URL('../reports/Belmont-Watch.json',import.meta.url))
  const hash=createHash('sha256').update(file).digest('hex')
  if(hash!==baseline)throw Error('Scene checks require the Belmont-Watch.json version listed in WATCH_RESULTS.md')
  const report={sha256:hash,...review(JSON.parse(file))}
  if(process.argv[3])writeFileSync(process.argv[3],JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report.overview,null,2))
  if(report.overview.checks.wait.any || report.overview.checks.wait.contests || !report.overview.wall ||
    !report.calls.some(c=>c.reply && c.t>3499.8 && c.t<3505))process.exitCode=1
}
