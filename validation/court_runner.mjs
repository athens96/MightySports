// The same history object powers the app, including contact confirmation and event deduplication.
import { createInterface } from 'node:readline'
import { CourtHistory } from '../web/court-analysis.mjs'
import { validateFrame } from '../web/court-schema.mjs'

for await (const line of createInterface({input:process.stdin, crlfDelay:Infinity})) {
  const input = JSON.parse(line)
  let previous = -1
  for (const f of input.frames) {
    validateFrame(f, previous)
    previous = f.t
  }
  const history = new CourtHistory(input)
  const actions = history.events.map(({kind, side, id, to, t, received, known, scene, verdict, exchange}) =>
    ({kind, side, id, to, t, received, known, scene, verdict, exchange}))
  const control = history.frames.map(f => f.control ?? null)
  process.stdout.write(JSON.stringify({name:input.name, control, actions}) + '\n')
}

