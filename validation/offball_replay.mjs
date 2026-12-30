// Replay the unedited match ledger, then serialize only metrics available
// in the app. The child receives one period and no supplier event labels.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const use = (f) => import(pathToFileURL(path.join(process.argv[2], f + '.mjs')))
const { empty } = await use('match')
const { tacticSequences } = await use('tactics')
const { matchLedger } = await use('progression')
const match = JSON.parse(fs.readFileSync(0, 'utf8'))
const edits = empty()
const cards = tacticSequences(match, edits)
const events = new Map(match.events.map((q) => [q.id, q]))
const prior = new Map()
const chains = []
for (const card of cards) {
  if (card.wall || card.movement) continue
  const passes = card.flows.filter((q) => q.pass)
  let last = null
  for (const p of passes) {
    if (prior.has(p.id)) throw Error('overlapping pass sequences')
    prior.set(p.id, last)
    last = p.id
  }
  if (passes.length) chains.push(passes.map((q) => q.id))
}
const out = []
for (const side of ['H', 'A']) {
  const sign = () => match.homeDirection * (side === 'H' ? 1 : -1)
  const legs = matchLedger(match, edits, side, sign)(Infinity, cards)
  for (const q of legs) {
    const e = events.get(q.id)
    if (e?.type !== 'pass' || e.side !== side || e.track !== q.from || e.other !== q.to ||
      e.scene !== q.scene || e.known !== q.known || !prior.has(q.id))
      throw Error('invalid ledger event')
    const r = q.reception, p = r?.pressure, t = q.thirdMan
    const ids = t?.ids
    if (t) {
      let f = events.get(prior.get(q.id))
      if (!f || ids.length !== 3 || f.track !== ids[0] || f.other !== ids[1] ||
        ids[1] !== e.track || ids[2] !== e.other || new Set(ids).size !== 3)
        throw Error('third player was not the receiver')
    }
    out.push({
      id: q.id, valid: q.supported,
      length: q.length, start: q.start, end: q.end,
      move: r ? { start: r.start, end: r.end, metres: r.displacement, forward: r.progress } : null,
      space: p ? { gain: p.gain, gap: p.arrival.metres, saved: p.fixed.metres } : null,
      third: t ? { first: prior.get(q.id), early: t.early, run: t.advance } : null
    })
  }
}
process.stdout.write(JSON.stringify({ legs: out, chains }))
