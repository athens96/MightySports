// Compact numeric transport for the production CourtHistory and its option ranking.
// There are no reference event ids, shot labels, clock values or roster roles here.
import { readFileSync } from 'node:fs'
import { endianness } from 'node:os'
import { CourtHistory } from '../web/court-analysis.mjs'
import { basketOptions } from '../web/court-hoops.mjs'
import { validateFrame } from '../web/court-schema.mjs'

const width = 36
const data = readFileSync(0)
if (endianness() !== 'LE' || data.byteLength % (width * 8) || data.byteOffset % 8) {
  throw Error('Unexpected little-endian tracking payload')
}
const input = new Float64Array(data.buffer, data.byteOffset, data.byteLength / 8)
const prefix = process.argv.includes('--prefix')
const attackFlip = process.argv.includes('--flip') ? -1 : 1
const history = new CourtHistory({
  sport: 'basketball', edits: [], frames: [], config: { attack: 0 }
})
const idCache = new Map()
function id(n) {
  if (!idCache.has(n)) idCache.set(n, String(n))
  return idCache.get(n)
}
function frameAt(i) {
  const t = input[i] / 1000
  const scene = input[i + 1]
  const x = input[i + 3], y = input[i + 4], z = input[i + 5]
  const ball = Number.isFinite(x)
    ? { x, y, z, u: Math.min(1, Math.max(0, x / 28)), v: Math.min(1, Math.max(0, y / 15)),
        w: 0.24 / 28, h: 0.24 / 15, q: 1, source: 'coordinates' }
    : null
  const players = []
  let first = Infinity, next = Infinity, owner = null
  const low = ball && 0 <= z && z <= 8
  for (let k = i + 6; k < i + width; k += 3) {
    const tag = input[k]
    if (!tag) continue
    const player = {
      x: input[k + 1], y: input[k + 2], q: 1, id: id(Math.abs(tag)), side: tag > 0 ? 'A' : 'B'
    }
    players.push(player)
    if (low) {
      const d = Math.hypot(x - player.x, y - player.y)
      if (d < first) {
        next = first
        first = d
        owner = player.id
      } else if (d < next) next = d
    }
  }
  const contact = players.length >= 2 && first <= 1.15 && next - first >= 0.25
    ? { id: owner, q: 0.90, evidence: 'reach' } : null
  return { t, scene, status: 'play', players, ball, rims: [], contact }
}

const ms = t => Math.round(t * 1000)
function options(f, sender) {
  if (!f || f.players.length !== 10 || !f.attack ||
      f.players.filter(p => p.side === 'A').length !== 5) return null
  const list = basketOptions(f.players, sender, f.attack)
  if (list.length !== 4) return null
  // Apart from the app rank, ties use the observation order, not the app's ranking.
  const by = (key, sign) => {
    let best = null
    for (const p of f.players) {
      const opt = list.find(o => o.id === p.id)
      if (opt && (!best || (opt[key] - best[key]) * sign > 0)) best = opt
    }
    return Number(best.id)
  }
  const flipped = basketOptions(f.players, sender, -f.attack)
  return [ms(f.t), ...list.map(o => Number(o.id)), by('span', -1), by('pressure', 1), by('gain', 1),
    Number(flipped[0].id)]
}

const rows = [], counts = {}, log = []
let contacts = 0, controls = 0, previous = -1
for (let i = 0; i < input.length; i += width) {
  const observation = frameAt(i)
  validateFrame(observation, previous)
  previous = observation.t
  history.record.config.attack = input[i + 2] * attackFlip
  const f = history.add(observation)
  if (observation.contact) contacts++
  if (f.control) controls++
  if (prefix) log.push([observation.contact?.id ?? null, f.control ?? null])
  for (const e of history.events) {
    counts[e.kind] = (counts[e.kind] || 0) + 1
    if (!['pass', 'change', 'gap'].includes(e.kind)) continue
    if (e.scene !== f.scene || e.known !== f.t) throw Error('Confirmation must be observed')
    const row = {
      kind: e.kind, scene: e.scene, side: e.side === 'A' ? 1 : 2, from: Number(e.id), to: Number(e.to),
      release: ms(e.t), arrival: ms(e.received), known: ms(e.known)
    }
    if (e.kind === 'pass') {
      const at = history.frames.findLast(g => g.t === e.t)
      const earlier = history.frames.findLast(g => g.scene === e.scene && ms(g.t) <= row.release - 400)
      if (at?.scene !== e.scene || at.t !== e.pass.release) throw Error('Release not observed')
      row.choice = options(at, e.id)
      row.early = earlier && row.release - ms(earlier.t) <= 560 ? options(earlier, e.id) : null
      row.span = Math.round(e.span * 1000)
      row.pressure = e.pass.initialSpace == null ? null : Math.round(e.pass.initialSpace * 1000)
      row.tracked = earlier?.control === e.id
    }
    rows.push(row)
  }
  // The history's own engine retains its observation window, movement and deduplication state.
  // Keep a larger window of observations for reconstructing the earlier tactical choice.
  history.events.length = 0
  if (history.frames.length > 360) history.frames.splice(0, 200)
}
process.stdout.write(JSON.stringify({frames: input.length / width, contacts, controls, rows, counts, log}))

