// Replay the same player/ball samples twice. Change only the role column.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const moduleAt = (name) => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const { empty } = await moduleAt('match')
const { tacticSequences } = await moduleAt('tactics')
const { transitionLedger } = await moduleAt('transitions')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const edits = empty()

function ledger() {
  const plays = tacticSequences(r, edits)
  const results = []
  for (const side of ['H', 'A']) {
    const view = transitionLedger(r, edits, side, () => (side === 'H' ? 1 : -1))
    for (const q of view(Infinity, plays)) {
      const base = {
        id: q.id,
        scene: q.scene,
        side,
        t: q.loss,
        known: q.known,
        track: q.lostBy,
        other: q.carrier,
        status: q.status,
        recovery: q.regain?.at ?? null,
        first: q.first?.id ?? null,
        goal: q.goal.win,
        zone: q.zone
      }
      results.push({
        base,
        info: {
          reason: q.reason ?? '',
          samples: q.samples,
          field: q.visible,
          balls: q.balls,
          control: q.control,
          last: q.last,
          confirmed: q.regain?.known ?? null
        }
      })
    }
  }
  return results.sort((a, b) => a.base.t - b.base.t)
}
const normal = ledger()
const roles = ['H', 'A'].map((side) => {
  const dir = side === 'H' ? 1 : -1
  const roster = r.frames[0].p.filter((p) => p[1] === side).sort((p, q) => dir * (p[7] - q[7]))
  return { id: roster[0][0], side, lead: Math.abs(roster[1][7] - roster[0][7]) }
})
for (const f of r.frames) {
  for (const p of f.p) {
    if (p[2] !== 'player') throw Error('Unexpected pre-existing role')
    if (roles.some((q) => q.id === p[0] && q.side === p[1])) p[2] = 'keeper'
  }
}
process.stdout.write(JSON.stringify({ normal, roles, keeper: ledger() }))
