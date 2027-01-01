/** Offline replay of the same commentary clock used by all four desks.
 * This checks time order, silent cuts, coverage and cadence. It cannot
 * establish tactical accuracy without independent football annotations. */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { parseArgs } from 'node:util'
import { bb, foot } from './sources.mjs'
import { commentaryClock, visibleFlow, watchPresentation } from '../web/watch.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { isCourt, readCourt } from '../web/court-schema.mjs'

const { soccerReader } = await import(new URL('commentary.mjs',foot))
const { validate, empty } = await import(new URL('match.mjs',foot))
const { diamondWatch } = await import(new URL('diamond-watch.mjs',bb))
const { parseArchive } = await import(new URL('analysis.mjs',bb))
const mark = c => JSON.stringify([c.sport,c.scene,c.side,c.key ?? c.phase,c.plan])
const important=c=>c&&!c.wait&&c.priority>=2&&c.phase
const add=(d,k)=>{d[k]=(d[k]||0)+1}

export function auditTimeline(times,read,{level='all',maxSeconds=Infinity,onCue,onFlow,onFrame}={}) {
  if(!['all','key','off'].includes(level)||!(maxSeconds>0)) throw Error('해설 빈도와 검사할 길이를 확인하세요.')
  const clock=commentaryClock()
  const highlights=new Set(), heard=new Set(), logged=new Set(), flows=new Set()
  const summary={
    frames:0,reports:0,waiting:0,speech:0,duels:0,cues:0,deferred:0,underOne:0,underTwo:0,
    repeated18:0,peak10:0,invalid:0,errors:[],tones:{},phases:{},pauses:{},samples:[]
  }
  const recent=[]
  let previous, lastTime, lastEntry, start
  const error=(reason,t)=> {
    if (summary.errors.length<8) summary.errors.push({reason,t})
    summary.invalid++
  }
  const close=t=>{
    if(!previous)return
    if(t-previous.shown<1-1e-7) summary.underOne++
    if(t-previous.shown<2-1e-7) summary.underTwo++
  }
  for(const t of times) {
    if(!Number.isFinite(t)||t<0||t<=lastTime) throw Error('시각은 오름차순이어야 합니다.')
    start??=t
    if(t-start>maxSeconds)break
    const c=read(t)
    lastTime=t
    summary.frames++
    if(c.wait) {
      add(summary.pauses,c.wait)
      summary.waiting++
    }
    const {cue,view,detail,recent:log,pulse}=clock(c,true,level)
    onFrame?.(c,view,detail)
    const flow=visibleFlow(c,pulse,level)
    if(flow) {
      const key=JSON.stringify([pulse.scene,pulse.side,flow.title,flow.ids])
      if(!flows.has(key)){
        flows.add(key)
        if(!Number.isFinite(flow.at)||flow.at>pulse.at||flow.start>flow.at||flow.at>t||
          flow.matches.length!==flow.ids.length||new Set(flow.ids).size!==flow.ids.length)error('flow',t)
        onFlow?.({t,flow,side:pulse.side,scene:pulse.scene})
      }
    }
    if(c.duel && (c.wait || c.duel.length!==2 || c.duel[0].side===c.duel[1].side ||
        c.duel.some(row=>!c.sides?.some(s=>s.id===row.side) || !row.title || !row.why ||
          /undefined|NaN|Infinity/.test(row.title+row.why))))error('duel',t)
    if(detail)summary.reports++
    if (view)summary.speech++
    if(important(cue)) highlights.add(mark(cue))
    if(important(view?.cue)) heard.add(mark(view.cue))
    if(log[0] && log[0]!==lastEntry) {lastEntry=log[0];logged.add(mark(log[0].cue))}
    if(c.wait && !c.soft && (detail || view || pulse || c.board)) error('break',t)
    for (const q of [c,detail,view?.cue,pulse]) {
      if(!q) continue
      if(q.t>t || q.at>t || q.start>t)error('future',t)
      if(q.phase && !q.wait && (!Number.isFinite(q.at) || q.at<0 ||
          (q.start!=null && (!Number.isFinite(q.start) || q.start>q.at + .0001 || q.start<0))))error('anchor',t)
      if(q.scene!=null && c.scene!=null && q.scene!==c.scene)error('scene',t)
    }
    if(view!==previous) {
      close(t)
      if(view) {
        const v=view.cue
        add(summary.tones,view.tone)
        add(summary.phases,v.phase)
        summary.cues++
        if(v.duel)summary.duels++
        onCue?.(view)
        if(v.delayed)summary.deferred++
        const line=v[view.tone]
        if(v.reply && v.prefer && view.tone!==v.prefer)error('reply',t)
        if(!line||/(?:undefined|NaN|Infinity)/.test(line)) error('text',t)
        while(recent.length && t-recent[0].t>=18)recent.shift()
        if(recent.some(b=>b.line===line))summary.repeated18++
        recent.push({t,line})
        summary.peak10=Math.max(summary.peak10,recent.filter(e=>t-e.t<10).length)
        if(summary.samples.length<8)summary.samples.push({shown:t,at:v.at,tone:view.tone,phase:v.phase})
      }
      previous=view
    }
  }
  return {...summary,start: start??null,end:lastTime??null,
    highlights:highlights.size,highlighted:heard.size,logged:logged.size,flows:flows.size}
}

export function auditRecord(record,options={}) {
  const {team='',level='all'}=options
  let sport,times,read,teams
  if(isCourt(record?.sport)){
    const history = new CourtHistory(readCourt(record))
    sport=record.sport
    times=history.frames.map(f=>f.t)
    teams=['A','B']
    read=t=>watchPresentation(courtWatch(history,t,team))
  }else if(record?.settings && record?.frames) {
    const r=validate(record)
    const edits=r.edits || empty()
    const analyze=soccerReader()
    sport='soccer'
    teams=['H','A']
    times=r.frames.map(f=>f.t)
    read=t=>analyze(r,edits,t,team)
  }else{
    const data=parseArchive(JSON.stringify(record))
    if(data.game || !Number.isFinite(data.sourceMs)) throw Error('영상 시각이 있는 야구 기록이 필요합니다.')
    sport='baseball'
    teams=['away','home']
    const analyze=diamondWatch({...data,actions:data.analysis?.vision?.events||[],practice:data.sourceType==='practice' && data.example})
    times=Array.from({length:Math.floor(data.sourceMs/100)+1},(_,i)=>i/10)
    read=t=>analyze(t,team)
  }
  if(team && !teams.includes(team)) throw Error('해설할 팀은 '+teams.join(' 또는 ')+' 중 하나를 고르세요.')
  return {sport,team,level,...auditTimeline(times,read,options)}
}

async function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    team:{type:'string'},level:{type:'string'},seconds:{type:'string'}
  }})
  if (!positionals.length) throw Error('node tools/watch-audit.mjs [--level all|key|off] 경기.json [경기2.json.gz ...]')
  for (const path of positionals){
    const bytes=await readFile(path)
    const json=path.endsWith('.gz') ? gunzipSync(bytes,{maxOutputLength:512*1024*1024}) : bytes
    const result=auditRecord(JSON.parse(json), {
      ...values,maxSeconds:values.seconds==null?Infinity:Number(values.seconds)
    })
    console.log(JSON.stringify({file:basename(path),...result}))
    if(result.invalid)process.exitCode=1
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(error=>{
    console.error(error.message)
    process.exitCode=1
  })
