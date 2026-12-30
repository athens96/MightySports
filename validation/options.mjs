// Replay actual live passing lanes. Always call the product function with an
// ordered prefix of the current half. The runner receives no reference events.
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'

const input = name => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const {empty} = await input('match')
const {observationBuffer} = await input('tactics')
const {laneOptions} = await input('progression')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const edits = empty(), read = observationBuffer(r.fps)
if (r.events.length) throw new Error('Unexpected labels')
const recent = [], output = []
let last = -Infinity
for (const [i, f] of r.frames.entries()) {
  if (f.t <= last || !f.map || f.state !== 'play') throw new Error('Incomplete time grid')
  if (f.t-last > 1.55/r.fps) recent.length = 0
  last = f.t
  while (recent.length && f.t - recent[0].t > .55) recent.shift()
  const row = read(f, edits, i)
  recent.push(row)
  const owner = row.owner
  if (!owner) continue
  const d = owner.side === 'H' ? r.homeDirection : -r.homeDirection
  const options = laneOptions(recent, owner.side, d)
  const choices = options.map(q => [q.to,q.status,+q.length.toFixed(5),+q.progress.toFixed(3)])
  output.push([f.scene,f.t,owner.id,owner.side,choices])
}
process.stdout.write(JSON.stringify(output))

