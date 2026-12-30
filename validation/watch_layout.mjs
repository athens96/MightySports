// Availability of the actual on-demand readout on a full soccer timeline.
// A new segment starts on a scene boundary or a hole in the recording.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {foot} from '../tools/sources.mjs'
import {currentSelection} from '../web/watch.mjs'
const {soccerReader}=await import(new URL('commentary.mjs',foot))
const {empty}=await import(new URL('match.mjs',foot))
for(const file of process.argv.slice(2)){
  const bytes=readFileSync(file)
  const r=JSON.parse(file.endsWith('.gz')?gunzipSync(bytes):bytes)
  const read=soccerReader(),ed=r.edits??empty()
  const make=()=>({frames:0,windows:0,tiny:0,long:0,oneSecondFrames:0})
  const normal=make(),expanded=make(),button=make()
  const state=new Map(),samples=[],groups={},end=f=>f.t+1/r.fps
  let field=0,extra=0,first=null,prior
  function run(g,t,available){
    const held=state.get(g)
    if(held && (!available || t-prior.t>1.55/r.fps || prior.scene!==frame.scene || prior.period!==frame.period)){
      const duration=end(prior)-held.start
      g.windows++
      if(duration<.5-1e-5)g.tiny++
      if(duration>=1-1e-5) {
        g.long++
        g.oneSecondFrames+=held.n
      }
      state.delete(g)
    }
    if(available){
      if(!state.has(g))state.set(g,{start:t,n:0})
      state.get(g).n++
      g.frames++
    }
  }
  let frame
  for(frame of r.frames){
    const c=read(r,ed,frame.t),actual=currentSelection(c)
    if(frame.state==='play')field++
    if(c.layout) {
      const v=c.layout
      const image=v.board.screen
      const ids=image?v.board.pins.map(p=>p.id):v.board.band.players
      if(frame.state!=='play' || v.priority || !v.passive || !c.wait || actual!==v || v.start>frame.t-(image?.46:.59) ||
         v.board.owner!=null || v.board.option || (!image && v.board.ball) || v.at>frame.t || v.board.time>frame.t ||
         (image && (frame.map || !['pair','between'].includes(v.screenReading?.kind) || !v.board.lines?.length)) ||
         ids.length<(image || v.pair?2:3) || ids.some(id=>!v.board.players.some(p=>p.id===id)))
          throw Error('invalid passive layout at '+frame.t)
      extra++
      const k=image?'screen':v.board.band.index
      groups[k]=(groups[k]||0)+1
      first??=frame.t
      if(!samples.length || frame.t-samples.at(-1).t>300)samples.push({t:frame.t,phase:v.phase})
    }
    run(normal,frame.t,!!(actual&&!c.wait))
    run(expanded,frame.t,!!actual)
    run(button,frame.t,!c.wait||!!c.soft)
    prior=frame
  }
  for(const key of state.keys())run(key,end(prior),false)
  if(!field||expanded.frames!==extra+normal.frames)throw Error('missing observations')
  console.log(JSON.stringify({file,fps:r.fps,frames:r.frames.length,field,normal,expanded,button,extra,groups,first,samples}))
}
