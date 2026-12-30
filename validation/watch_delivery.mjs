/** Compare the spectator at each real callback with a replay at the same media time.
 * Use the event snapshots actually published, never the final event list as live input.
 */
import { readFileSync,writeFileSync } from 'node:fs'
import {choiceAudit} from './watch_choices.mjs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { commentaryClock } from '../web/watch.mjs'
const { soccerReader }=await import(new URL('commentary.mjs',foot))
const { empty,kitColors,measuredKits,confirmTeamColors }=await import(new URL('match.mjs',foot))

function content(c){
  return [c.phase,c.side,c.key,c.at,c.scene,c.wait,c.soft,c.score,c.clock,c.source,c.good,c.caution,c.next,
    c.flow?.ids,c.duel,c.board?.owner,c.board?.time,c.board?.ball,c.board?.pins,c.facts,c.watchFor,c.answers,c.stakes]
}
const utterance=v=>v && [v.identity,v.tone,v.cue[v.tone],v.cue.at,v.cue.reply]
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)

// An archived file can contain a later colour estimate. Count the
// difference in the before-board separately from changes to the dialogue.
function withoutTint(view) {
 const data=structuredClone(utterance(view))
 for(const side of data?.[4]?.before?.sides??[])delete side.color
 return data
}

export function delivered(record,snapshots,focus='',confirmAt){
 if(confirmAt!=null && (!Number.isFinite(confirmAt) || confirmAt<0))throw Error('Invalid confirmation time')
 const stream={frames:[]}
 let edits=empty(), raw, seen
 const choices=choiceAudit()
 let live=soccerReader(), playback=soccerReader()
 let online=commentaryClock(), replay=commentaryClock()
 const stats={deliveries:0,frames:0,calls:0,different:0,bannerDifference:0,corrections:0,
   sourceChanges:0,displayChanges:0,appearanceOnly:0,dialogueMismatch:0,paletteMismatch:0,
   goals:[],tones:{},replies:[],events:0,waiting:0,pendingStamp:0,errors:0,mismatches:[],failures:[]}
 let at=-Infinity,wall=-Infinity,prior
 const received=new Map(),goalIds=new Set(),displayedLines=new Map()
 const error=(detail,t)=>{stats.errors++;if(stats.failures.length<6)stats.failures.push({t,detail})}
 const arrival=[]
 for(const stage of snapshots) {
   const {size,delta}=stage
   if(!Number.isInteger(size)||size<stream.frames.length||size>record.frames.length||
    !Number.isFinite(stage.at)||!Number.isFinite(stage.wall)||
    stage.at<at||stage.wall<wall||delta.frames||delta.edits)throw Error('Invalid snapshot')
   wall=stage.wall
   at=stage.at
   Object.assign(stream,delta)
   for(let i=stream.frames.length;i<size;i++){
      if(record.frames[i].t>at)throw Error('Snapshot contains future coordinates')
      stream.frames.push(record.frames[i])
   }
   stats.deliveries++
   if(!size)continue
   if(stream.frames.at(-1).t!==at)throw Error('Mismatched camera time')
   for(const e of stream.events){
     const old=received.get(e.id)
     if(old && same(old,e))continue
     const known=e.known??e.t
     // A 6 Hz image time is stored to four decimals; caption logs use
     // milliseconds. Never give the UI that tolerance. Test it against a
     // copy with every not-yet-known event physically removed, below.
     const rounded=e.source==='caption' && known===Math.round(at*1000)/1000
     if(e.t>known || (known>at && !rounded))error('Event released ahead of evidence',at)
     if(known>at && rounded)stats.pendingStamp++
     if(old)stats.corrections++
     else {
       stats.events++
       arrival.push(Math.max(0,at-known))
       if(e.type==='goal')stats.goals.push({id:e.id,incident:e.t,known,delivered:at,score:e.score})
     }
     received.set(e.id,e)
   }
   if(record.kitHistory && !same(stream.kitHistory, record.kitHistory.filter(h=>h.t<=at))){
     error('Kit history ahead of time or replaced',at)
   }
   if(confirmAt!=null && at>=confirmAt && !edits.kitConfirmed && measuredKits(stream,at)){
     edits=empty()
     confirmTeamColors(stream,edits,false,at)
     stats.confirmed=at
     live=soccerReader();playback=soccerReader()
     choices.reset()
     online=commentaryClock();replay=commentaryClock()
     prior=null
   }
   const displayed=kitColors(stream,edits,at)
   if(!same(displayed,kitColors(record,edits,at))){
     stats.paletteMismatch++
     if(record.kitHistory)error('Kit colour differs on replay',at)
   }
   if(raw && !same(raw,stream.colors))stats.sourceChanges++
   if(seen && !same(seen,displayed))stats.displayChanges++
   raw=stream.colors
   seen=displayed
   const c=live(stream,edits,at,focus)
   if(stream.events.some(e=>(e.known??e.t)>at)){
     const events=stream.events.filter(e=>(e.known??e.t)<=at)
     const visible=soccerReader()({...stream,events},edits,at,focus)
     if(!same(content(c),content(visible)))error('Event visible before confirmation',at)
   }
   const r=playback(record,edits,at,focus)
   const tick=online(c)
   choices.update(c,tick,wall)
   const {view,detail,pulse}=tick
   const other=replay(r).view
   if(c.wait)stats.waiting++
   for(const q of [c,view?.cue,detail,pulse]){
     if(q&&(q.at>at||q.t>at||q.board?.time>at||q.start>q.at||q.reply?.at>at))error('Future text or position',at)
   }
   if(c.wait&&!c.soft&&(view||detail||pulse||c.board))error('Text on a hard break',at)
   if(view&&view!==prior) {
     stats.calls++
     stats.tones[view.tone]=(stats.tones[view.tone]??0)+1
     const {reply,scene}=view.cue
     const line=view.cue[view.tone]
     if(reply) {
       const first=displayedLines.get(reply.at)
       if(!first || first.scene!==scene || first.line!==reply.line || first.answered ||
          !(reply.at<view.cue.at && view.cue.at<=at))error('Reply has no matching displayed question',at)
       else first.answered=true
       const before=reply.before?.board,after=view.cue.board
       if(before && !(before.time<=reply.at && after && before.time<after.time && after.time<=at))
         error('Invalid comparison times',at)
       stats.replies.push({topic:reply.topic,asked:reply.at,known:view.cue.at,shown:at,
         question:reply.line,answer:line,paired:Boolean(before&&after)})
     }
     displayedLines.set(at,{line,scene})
     if(view.cue.priority>=3) {
       const goal=stats.goals.findLast(g=>g.known<=at&&same(g.score,view.cue.score))
       if(!goal)error('Score banner before receipt',at)
       else if(!goalIds.has(goal.id)){goalIds.add(goal.id);goal.shown=at}
     }
   }
   if(!same(content(c),content(r))){
     stats.different++
     if(stats.mismatches.length<5)stats.mismatches.push({at,online:c.phase,archive:r.phase,change:
       content(c).flatMap((v,i)=>same(v,content(r)[i])?[]:[i])})
   }
   if(!same(utterance(view),utterance(other))){
     stats.bannerDifference++
     if(same(withoutTint(view),withoutTint(other)))stats.appearanceOnly++
     else stats.dialogueMismatch++
   }
   prior=view
 }
 if(stream.frames.length!==record.frames.length||!stream.complete||!same(record.events,stream.events))throw Error('Partial delivery')
 stats.frames=stream.frames.length
 stats.wall=wall
 stats.choices=choices.result()
 arrival.sort((a,b)=>a-b)
 stats.deliveryDelay=Object.fromEntries([.5,.95,1].map(p=>[p,arrival.length?+arrival[Math.ceil(arrival.length*p)-1].toFixed(3):null]))
 return stats
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [path,dest,side,confirmation]=process.argv.slice(2)
 const read=name=>readFileSync(join(path,name),'utf8')
 const snapshot=read('output.json')
 const input=JSON.parse(read('run.json'))
 if(!input.stableFrames||createHash('sha256').update(snapshot).digest('hex')!==input.sha256)throw Error('Different source')
 const stages=read('delivery.ndjson').trim().split('\n').map(s=>JSON.parse(s))
 const stats=delivered(JSON.parse(snapshot),stages,side,confirmation==null?undefined:Number(confirmation))
 console.log(JSON.stringify(stats))
 if(dest)writeFileSync(dest,JSON.stringify({input,...stats},null,2)+'\n',{flag:'wx'})
 if(stats.errors)process.exitCode=1
}
