/** Pass only video observations to the live spectator. No annotation file. */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { commentaryClock } from '../web/watch.mjs'

const { soccerReader } = await import(new URL('commentary.mjs',foot))
const { empty } = await import(new URL('match.mjs',foot))
const load = file => JSON.parse(readFileSync(file,'utf8'))

function play(r){
  const ed=empty(), read=soccerReader(), talk=commentaryClock()
  let previous
  const visible=[], speech=[], desk=[], blocked=[]
  for(const [i,frame] of r.frames.entries()){
    const c=read(r,ed,frame.t)
    const {view,detail}=talk(c,true,'all')
    if(c.wait==='리플레이 전환 추정'){
      blocked.push(i)
      if(view || detail || c.board || c.next || c.point)throw Error('unexplained evidence')
    }
    if(view) {
      if(view.cue.at>frame.t || view.cue.t>frame.t)throw Error('future speech')
      visible.push(i)
      if(view!==previous)speech.push(i)
    }
    if(detail && !detail.passive)desk.push(i)
    previous=view
  }
  return {visible,speech,desk,blocked}
}

const [detected, directory, year]=process.argv.slice(2)
for(const name of readdirSync(directory).filter(n=>/^[0-9]+_[a-z0-9]+\.json$/.test(n)).sort()){
  const {clip,signals,detector}=load(join(directory,name))
  if(+year!==clip.year)continue
  for(const [mode,rate] of [['standard',6],['detail',10]]){
    const {result:r,revision,clip:picture}=load(join(detected,mode,name))
    if(r.fps!==rate || picture.digest!==clip.digest || r.frames.some(f=>f.broadcastWipe))
      throw Error('unmatched archived input')
    const before=play(r)
    for(const i of signals[rate])r.frames[i].broadcastWipe=true
    const {blocked,...after}=play(r)
    console.log(JSON.stringify({key:clip.key,frames:r.frames.length,fps:rate,mode,revision,detector,before,after,blocked}))
  }
}
