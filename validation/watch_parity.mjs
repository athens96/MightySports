// Compare a progressively delivered feed with a finished report. No labels.
// Running the same reader twice detects cache, ordering and seek differences,
// not incorrect tactical interpretations shared by both playback paths.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { foot } from '../tools/sources.mjs'
import { commentaryClock } from '../web/watch.mjs'
const { soccerReader } = await import(new URL('commentary.mjs', foot))
const { empty } = await import(new URL('match.mjs', foot))

function compared(c) {
  return JSON.stringify([c.scene,c.t,c.at,c.phase,c.key,c.side,c.source,c.state,c.score,c.start,
    c.wait,c.soft,c.good,c.caution,c.next,c.passIds,c.flow?.ids,c.facts,c.board?.time,c.board?.owner,
    c.board?.option,c.board?.ball,c.board?.pins,c.runner,c.watchFor,c.answers,c.group,c.groupMeasure,c.leadIn,c.stakes])
}

export function replayParity(record,{focus='',boundaries=false}={}) {
  const through = e => Math.max(e.known ?? e.t, e.t)
  const ordered = record.events.slice().sort((a,b)=>through(a)-through(b))
  const stream = {...record,frames:[],events:[],finish:null,endHint:null}
  const edits=record.edits || empty()
  const replay=soccerReader(), incoming=soccerReader()
  const text=commentaryClock(), liveText=commentaryClock()
  const result={focus,boundaries,frames:0,events:0,samples:0,invalid:0,errors:[]}
  const times=record.frames.map(f=>f.t)
  if(boundaries) {
    for(const item of ordered) {
      if (through(item) > times[0] && through(item) <= record.frames.at(-1).t) {
        times.push(through(item)-.000001,through(item))
      }
    }
    times.sort((x,y)=>x-y)
  }
  for (const t of new Set(times)) {
    while (record.frames[result.frames]?.t<=t) stream.frames.push(record.frames[result.frames++])
    while (result.events<ordered.length && through(ordered[result.events])<=t) {
      stream.events.push(ordered[result.events++])
    }
    if (record.finish?.t<=t)stream.finish=record.finish
    if (record.endHint?.t<=t)stream.endHint=record.endHint
    if(!stream.frames.length)continue
    result.samples++
    const library=replay(record,edits,t,focus)
    const viewer=incoming(stream,edits,t,focus)
    const a=text(library).view, b=liveText(viewer).view
    let reason
    if(library.at>t || library.board?.time>t || viewer.at>t || viewer.board?.time>t)reason='future'
    else if(compared(library)!==compared(viewer))reason='observation'
    else if(a?.identity!==b?.identity || a?.tone!==b?.tone || a?.cue[a.tone]!==b?.cue[b.tone])reason='shown'
    if(reason) {
      result.invalid++
      if(result.errors.length<5) result.errors.push({reason,t,replay:library.phase,live:viewer.phase,
        known:library.at,at:viewer.at,owner:library.board?.owner,other:viewer.board?.owner})
    }
  }
  return result
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  for (const file of process.argv.slice(2)) {
    const raw=readFileSync(file)
    const record=JSON.parse(file.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:512*1024*1024}):raw)
    const comparison=replayParity(record,{boundaries:true})
    console.log(JSON.stringify({file:basename(file),...comparison}))
    if(comparison.invalid)process.exitCode=1
  }
}
