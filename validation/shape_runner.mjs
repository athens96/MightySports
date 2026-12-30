// No provider phase names or intervals are visible during this pass.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

const input = (name) => import(pathToFileURL(path.join(process.argv[2],name+'.mjs')))
const {empty} = await input('match')
const {observationBuffer, observedMoment, nearestFormations, teamStyleReview} = await input('tactics')
const r = JSON.parse(fs.readFileSync(0,'utf8'))
const edits = empty()
const state = [], formations = [], styles = []
const reduce = (x) => x == null ? null : Math.round(x*1000)/1000
const read = observationBuffer(r.fps)
let last = -Infinity
for (const f of r.frames) {
  const everyFive = f.t >= last + 5 - 1e-6
  if (!everyFive && !r.shapeTrace) continue
  if (everyFive) last = f.t
  const pair = [f.t]
  for (const side of ['H','A']) {
    const sign = side==='H' ? r.homeDirection : -r.homeDirection
    const {shape} = observedMoment(r,edits,f.t,side,[],read)
    pair.push(shape.out.length, reduce(shape.width), reduce(shape.depth))
    if (!everyFive) continue
    const fit = nearestFormations(shape.out,sign)
    const names = fit.choices.slice(0,3).map(a=>a.formation)
    formations.push({t:f.t,scene:f.scene,side,n:shape.out.length,names,
      weak:!!fit.weak,close:!!fit.close,error:reduce(fit.choices[0]?.mean)})
  }
  if (r.shapeTrace) state.push(pair)
}
for (const side of ['H','A']) {
  const get = teamStyleReview(r,edits,side,()=>side==='H' ? r.homeDirection : -r.homeDirection)
  for (const s of get()) {
    styles.push({side,t:s.known,start:s.start,end:s.end,scene:s.scene,kind:s.style,score:s.score,
       choices:s.choices.map(c=>c.id),title:s.title})
  }
}
process.stdout.write(JSON.stringify({state,formations,styles}))

