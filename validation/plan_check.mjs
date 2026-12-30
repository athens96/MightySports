// Evaluate the live, default coaching checks independently for the two sides.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const input = name => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const {empty} = await input('match')
const {observationBuffer, observedMoment, planDraft, comparePlan} = await input('tactics')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const ed = empty(), read = observationBuffer(r.fps)
if (r.events.length) throw new Error('No events permitted')
const limits = {support:2,wide:36,press:3,compact:30}
const output = []
for (const f of r.frames) {
  if (Math.abs(f.t-Math.round(f.t)) > 1e-6) continue
  const result = [f.scene, f.t]
  for (const side of ['H','A']) {
    const ctx = observedMoment(r,ed,f.t,side,[],read)
    if (ctx.last?.t !== f.t) throw new Error('Unexpected gap in reference timeline')
    const row = {n:ctx.shape.out.length,owner:ctx.shape.owner?.id??null}
    for (const [name,limit] of Object.entries(limits)) {
      const plan = planDraft(ctx,name)
      if (plan.limit !== limit) throw new Error('Changed default')
      row[name] = comparePlan(ctx,plan).status
    }
    result.push(row)
  }
  output.push(result)
}
process.stdout.write(JSON.stringify(output))

