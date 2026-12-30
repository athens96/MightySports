/** Replay preprocessed ACB coordinates locally, without provider event labels.
 * Keep a per-event link to what this spectator actually heard. */
import { readFileSync, writeFileSync } from 'node:fs'
import {choiceAudit} from './watch_choices.mjs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { commentaryClock } from '../web/watch.mjs'

import { routeOverlay } from '../web/watch-map.mjs'

function checkReceiver(q,pass,asked,frames) {
  if(q.reply?.topic!=='패스 후보')return
  const at=q.reply.at, first=asked.get(at), result=q.reply.delivery
  if(!pass || !first || !result || first.who!==pass.from || first.side!==q.side ||
      at>pass.release || pass.received>q.at || first.scene!==q.scene ||
      result.owner!==pass.from || result.to!==pass.to || result.side!==q.side ||
      result.contact!==pass.release || result.received!==pass.received ||
      result.matched!==(first.id===pass.to))throw Error('Unpaired release, question or receiver')
  asked.delete(at)
  const row=frames.get(pass.received)
  const person=row?.players.find(p=>p.id===pass.to)
  if(!person || person.side!==q.side || row.scene!==q.scene)throw Error('Missing reception')
  const guards=row.players.filter(p=>p.side===(person.side==='A'?'B':'A') &&
    Number.isFinite(p.x) && Number.isFinite(p.y))
  const metres=Math.min(...guards.map(p=>Math.hypot(p.x-person.x,p.y-person.y)))
  if(!Number.isFinite(metres) || !(Math.abs(metres-result.nearest)<.00001))
    throw Error('Defender distance mismatch')
  const diagram=routeOverlay(q)?.board
  if(diagram){
    const xy=(t,id)=>{const p=frames.get(t)?.players.find(p=>p.id===id);return p && [p.x,p.y]}
    const expected=[[xy(at,pass.from),xy(at,first.id)], [xy(pass.release,pass.from),xy(pass.received,pass.to)]]
    if(JSON.stringify(expected)!==JSON.stringify([diagram.option,diagram.passes.at(-1)]))
      throw Error('Comparison endpoints do not match the input')
  }
  const report={asked:at,picked:first.id,same:result.matched,overlay:!!diagram,metres}
  if(result.proposedGap!=null || result.chosenGap!=null){
    const start=frames.get(pass.release)
    const markers=start.players.filter(p=>guards.some(g=>g.id===p.id && g.side===p.side))
    if(result.matched || markers.length!==5)throw Error('Incomplete defence')
    for(const [id,k] of [[pass.to,'chosen'],[first.id,'proposed']]){
      const p=start.players.find(p=>p.id===id && p.side===q.side)
      const gap=Math.min(...markers.map(g=>Math.hypot(p.x-g.x,p.y-g.y)))
      if(!(Math.abs(result[k+'Gap']-gap)<.00001))throw Error('Unverified release distance')
      report[k]=gap
    }
  }
  if(result.carried!=null){
    const coords=[]
    for(const [t,f] of frames){
      if(t>pass.release)break
      if(t<at)continue
      const p=f.players.find(p=>p.id===pass.from && p.side===q.side)
      coords.push([p.x,p.y])
    }
    const [x,y]=coords[0],[u,v]=coords.at(-1)
    if(!(Math.abs(Math.hypot(x-u,y-v)-result.carried)<.00001) ||
        JSON.stringify(q.board.moves[0])!==JSON.stringify(coords) ||
        diagram && JSON.stringify(diagram.moves[0])!==JSON.stringify(coords))throw Error('Broken control path')
    report.carried=result.carried
  }
  return report
}

export function observedHoops(parts,focus='') {
  if(!['','A','B'].includes(focus))throw Error('A팀, B팀 또는 흐름 따라 중 하나를 선택하세요.')
  const stats={frames:0,spoken:0,waiting:0,flags:0,corrections:0,replies:0,unknown:0,shown:0,cautions:0,duels:0}
  const detections=[], calls=[], eligible=[]
  const choices=choiceAudit()
  let latest=-Infinity
  for(const part of parts) {
    if(part.sport!=='basketball')throw Error('농구 기록이 필요합니다.')
    const h=new CourtHistory(part)
    const refs=new Map(), source=new Map()
    for(const e of h.events){
      if(['screen','drive','pass','switch'].includes(e.kind)&& !e.gap){
        const {kind,scene,side,id,to,t,known,received}=e
        const index=detections.length
        detections.push({kind,scene,side,id,to,t,known,received})
        source.set(e.key,index)
        if(kind==='pass')refs.set([t,received,id,to].join('/'),index)
        if(kind==='screen')refs.set([t,id,to].join('/'),index)
      }
    }
    const events=new Map(h.events.map(e=>[e.key,e]))
    choices.reset()
    const talk=commentaryClock()
    const asked=new Map(), inputFrames=new Map(part.frames.map(f=>[f.t,f]))
    const selected=new Set()
    let prior
    for(const f of h.frames){
      if(f.t<=latest)throw Error('궤적 시간 순서 확인')
      latest=f.t
      const c=courtWatch(h,f.t,focus)
      const meta=events.get(c.key)
      if(meta?.kind==='switch' && !selected.has(c.key)) {
        selected.add(c.key)
        const index=refs.get([meta.t,meta.id,meta.to].join('/'))
        if(index==null||c.at<meta.known || c.at>f.t)stats.flags++
        else eligible.push({src:index,key:'switch',t:f.t,at:c.at,scene:f.scene})
      }
      const tick=talk(c)
      choices.update(c,tick)
      const {view,detail,pulse}=tick
      stats.frames++
      if(c.wait)stats.waiting++
      if(c.wait && !c.soft && (view||detail||pulse||c.board))stats.flags++
      if(view){
        stats.shown++
        if(view.cue.at>f.t || view.cue.t>f.t)stats.flags++
      }
      if(view&&view!==prior) {
        const q=view.cue
        const e=events.get(q.key)
        let src=source.get(q.key)
        if(e?.pass && !e.gap){
          const p=e.pass
          src=refs.get([p.release,p.received,p.from,p.to].join('/'))
        }else if(e && ['roll','pop','switch'].includes(e.kind))
          src=refs.get([e.t,e.id,e.to].join('/'))
        const d=detections[src]
        const msg=q[view.tone]
        if(/NaN|undefined|Infinity/.test(msg) || !msg || q.at>f.t)stats.flags++
        if(d && (d.known>q.at+.0001 || d.scene!==f.scene))stats.flags++
        if(e && (e.pass || ['roll','pop','switch'].includes(e.kind)) && !d)stats.unknown++
        const space=e?.pass
        const offer=q.watchFor?.topic==='패스 후보' && view.tone===q.watchFor.tone && !q.delayed && !q.reply
        if(offer)asked.set(f.t,{who:q.board.owner,id:q.watchFor.recipient,side:q.side,scene:q.scene})
        const receiver=checkReceiver(q,space,asked,inputFrames)
        calls.push({t:f.t,at:q.at,scene:f.scene,phase:q.phase,side:q.side,key:e?.kind,src,tone:view.tone,msg,
          topic:q.reply?.topic,offer:offer||undefined,receiver,duel:q.duel?.map(x=>x.title),
          change:space&&[space.initialSpace,space.arrivalSpace,space.moved],reading:q.receiving})
        if(view.tone==='caution')stats.cautions++
        if(q.reply)stats.replies++
        if(q.duel)stats.duels++
        if(q.receiving)stats.corrections++
        stats.spoken++
      }
      prior=view
    }
  }
  return {stats,calls,detections,eligible,choices:choices.result()}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
 const [file,out,side]=process.argv.slice(2)
 const raw=readFileSync(file)
 const input=createHash('sha256').update(raw).digest('hex')
 const rows=observedHoops(JSON.parse(gunzipSync(raw)),side)
 writeFileSync(out,JSON.stringify({input,...rows}),{flag:'wx'})
 console.log(JSON.stringify(rows.stats))
 if(rows.stats.flags)process.exitCode=1
}
