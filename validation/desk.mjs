// Use exactly the application's pass, off-ball and transition ledgers, without review edits.
// Input is a single period. This runner never opens the provider's reference files.
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const root = process.argv[2]
const load = (name) => import(pathToFileURL(path.join(root, name + '.mjs')))
const { empty } = await load('match')
const { tacticSequences } = await load('tactics')
const { matchLedger } = await load('progression')
const { wingIndex } = await load('runs')
const { transitionLedger } = await load('transitions')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const ed = empty()
const cards = tacticSequences(r, ed)
const out = { routes: [], wings: [], changes: [], wide: [] }
for (const side of ['H', 'A']) {
  const sign = () => r.homeDirection * (side === 'H' ? 1 : -1)
  const legs = matchLedger(r, ed, side, sign)(Infinity, cards)
  for (const q of legs) {
    out.routes.push({
      id: q.id, valid: q.supported, reason: q.reason || q.issue, length: q.length,
      time: q.end - q.start, bypass: q.bypassed?.length ?? null,
      breaks: q.breaks?.map(b => b.type) ?? null, opp: q.opponents,
      gain: q.progress, third: q.enteredThird, movement: q.reception?.kind ?? null,
      spare: q.space, pressure: q.after
    })
  }
  const read = wingIndex(r, ed, side, sign)
  for (const w of read(Infinity, legs)) {
    out.wings.push({ side, kind: w.kind, scene: w.scene, track: w.runner.id, other: w.carrier.id,
      start: w.start, t: w.crossing, end: w.known, advance: w.advance })
  }
  out.wide.push({ side, ...read.coverage() })
  for (const q of transitionLedger(r, ed, side, sign)(Infinity, cards)) {
    out.changes.push({
      id: q.id, side, scene: q.scene, t: q.loss, track: q.lostBy, other: q.carrier,
      pressure: q.first, support: q.support, regain: q.regain?.at ?? null,
      regainPlayer: q.regain?.id ?? null, status: q.status, marks: q.marks
    })
  }
}
process.stdout.write(JSON.stringify(out))

