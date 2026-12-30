/** Log the spectator feed for the pixel-derived replay caches. No hit labels,
 * pose references, previous event lists or ball classifications are read by the viewer.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {CourtHistory} from '../web/court-analysis.mjs'
import {currentFrame} from '../web/court-schema.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {commentaryClock} from '../web/watch.mjs'
import {routeOverlay} from '../web/watch-map.mjs'
import {choiceAudit} from './watch_choices.mjs'

const modes={auto:30,default:15,sparse:5,bare:30,detail:30}

export function observedTennis({frames,config},fps,focus=''){
  const session={sport:'tennis',config:{...config,match:'singles',attack:0,sport:'tennis',fps},
    teams:['A','B'],edits:[],source:'file',frames,duration:frames.at(-1)?.t||0}
  const h=new CourtHistory(session)
  const events=new Map(h.events.map(e=>[e.key,e]))
  const shots=[], ids=new Map()
  for(const e of h.events) {
    if(e.kind!=='stroke' && e.kind!=='serve')continue
    const f=h.frames[currentFrame(h.frames,e.t)]
    const p=f?.players.find(p=>p.id===e.id)
    if(f.t!==e.t || f.scene!==e.scene || !Number.isFinite(p?.x) || ids.has(e.t))throw Error('Missing or duplicate player')
    ids.set(e.t,shots.length)
    shots.push({t:e.t,known:e.known,side:p.x<11.885?'near':'far',id:e.id,scene:e.scene,x:p.x,y:p.y})
  }
  const matches=h.events.filter(e=>e.exchange).map(e=>({kind:e.kind,usable:e.exchange.usable,q:e.q,coverage:e.exchange.coverage,seconds:e.exchange.seconds,
    start:ids.get(e.exchange.sent),end:ids.get(e.exchange.received),known:e.known,key:e.key}))
  const refs=new Map(matches.map((e,i)=>[e.key,i]))
  const choices=choiceAudit()
  const clock=commentaryClock()
  const stats={frames:0,wait:0,flags:0,spoken:0,duels:0,shown:0,replies:0,judgements:0}
  const calls=[], eligible=[], asked=new Map()
  const seen=new Set()
  let prior
  for(const f of h.frames) {
    const cue=courtWatch(h,f.t,focus)
    if(refs.has(cue.key)&&!seen.has(cue.key)) {seen.add(cue.key);eligible.push(refs.get(cue.key))}
    const tick=clock(cue)
    choices.update(cue,tick)
    const {view,pulse,detail}=tick
    stats.frames++
    if(cue.wait)stats.wait++
    if(cue.wait&&!cue.soft&&(view||pulse||detail||cue.board))stats.flags++
    if(view)stats.shown++
    if(view && view!==prior){
      const c=view.cue, e=events.get(c.key)
      const src=refs.get(c.key)
      const line=c[view.tone]
      if(!line || /NaN|undefined|Infinity/.test(line) || c.at>f.t || c.t>f.t ||
        (e && (e.known>c.at || e.scene!==f.scene)) || (e?.exchange && !matches[src]?.usable))stats.flags++
      if(c.duel)stats.duels++
      if(c.reply)stats.replies++
      if(view.tone!=='next')stats.judgements++
      stats.spoken++
      const trace={}
      if(c.watchFor?.topic==='다음 타구 코스' && !c.reply && !c.delayed && view.tone===c.watchFor.tone)
        asked.set(f.t,{src,line})
      if(c.reply?.topic==='다음 타구 코스'){
        const question=asked.get(c.reply.at)
        const first=matches[question?.src], last=matches[src]
        if(!first || !last || first.end!==last.start || question.line!==c.reply.line ||
           c.reply.at>=shots[last.end].t) throw Error('Unpaired contacts or missing question')
        const diagram=routeOverlay(c)
        if(diagram){
          const coords=[first.start,first.end,last.end].map(i=>[shots[i].x,shots[i].y])
          if(JSON.stringify(coords)!==JSON.stringify(diagram.board.rally))throw Error('Different contact coordinates')
        }
        Object.assign(trace,{prior:question.src,asked:c.reply.at,overlay:!!diagram})
        asked.delete(c.reply.at)
      }
      calls.push({...trace,at:c.at,t:f.t,phase:c.phase,kind:e?.kind,src,tone:view.tone,line,
        topic:c.reply?.topic,observed:c.observed,side:c.side})
    }
    prior=view
  }
  return {stats,shots,matches,calls,eligible,choices:choices.result()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [root,out,focus='']=process.argv.slice(2)
 if(!root||!out||!['','A','B'].includes(focus))throw Error('node watch_tennis.mjs <lab/cache> <file> [A|B]')
 const records=[]
 for (const [name,folder]of [['tracknet','tracknet-replay'],['racket','rally-speeds']]){
   for (const key of readdirSync(join(root,folder)).sort()){
    if(!/^\d+(?:-\d+)?$/.test(key))continue
    for (const file of readdirSync(join(root,folder,key)).filter(f=>f.endsWith('.json')).sort()){
      const mode=file.slice(0,-5)
      const fps=name==='tracknet'?modes[mode]:Number(mode)
      if(!Number.isFinite(fps)||fps<=0)throw Error('Unexpected condition')
      const bytes=readFileSync(join(root,folder,key,file))
      const {frames,config}=JSON.parse(bytes)
      const input=createHash('sha256').update(bytes).digest('hex')
      const doc=observedTennis({frames,config},fps,focus)
      records.push({name,key,mode,input,...doc})
      if(doc.stats.flags)throw Error('Invalid cue in '+key)
    }
   }
 }
 writeFileSync(out,JSON.stringify(records),{flag:'wx'})
 console.log(records.length,'trials',records.reduce((v,r)=>v+r.stats.frames,0),'input rows')
}
