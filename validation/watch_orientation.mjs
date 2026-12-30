// Preserve time, period, mapped outfield players and team colours. Discard
// keeper roles, direction labels, score, events and possession before giving
// each observation to the same streaming estimator as the spectator view.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { foot } from '../tools/sources.mjs'

const { fieldOrder } = await import(new URL('orientation.mjs', foot))
const { empty } = await import(new URL('match.mjs', foot))
const file = process.argv[2]
const payload = readFileSync(file)
const input = JSON.parse(file.endsWith('.gz') ? gunzipSync(payload) : payload)
const doc = {
  settings: { skip: input.settings.skip },
  projection: { method: input.projection.method },
  fps: input.fps
}
const ed = empty()

function trial(width) {
  const stream = { ...doc, frames: [] }
  const read = fieldOrder(stream)
  const byPeriod = new Map()
  let updates = 0,
    unknown = 0
  for (const source of input.frames) {
    const { t, period, state, map, scene } = source
    const centre = source.b?.[4]
    const frame = {
      t,
      period,
      state,
      map,
      scene,
      b: [],
      p: source.p.filter(
        (p) => p[2] === 'player' && (!width || (Number.isFinite(centre) && Math.abs(p[7] - centre) <= width))
      )
    }
    stream.frames.push(frame)
    const result = read(frame, ed)
    updates++
    if (!period || !map || state !== 'play') {
      if (result) throw Error('invalid frame')
      unknown++
      continue
    }
    if (!byPeriod.has(period))
      byPeriod.set(period, { left: 0, right: 0, wait: 0, observations: 0, switches: 0, lastSign: 0, started: t })
    const counts = byPeriod.get(period)
    counts.observations++
    if (!result) {
      counts.wait++
      continue
    }
    if (
      result.last >= result.until ||
      result.until > t ||
      result.from > result.last ||
      result.last < t - 40.001 ||
      result.agree < 4 ||
      result.agree < 0.8 * result.total ||
      ![1, -1].includes(result.home)
    )
      throw Error('invalid lookback')
    counts.first ??= t
    if (counts.lastSign && counts.lastSign !== result.home) counts.switches++
    counts.lastSign = result.home
    counts[result.home > 0 ? 'right' : 'left']++
  }
  return { updates, unknown, byPeriod: Object.fromEntries(byPeriod) }
}
const result = { full: trial(0) }
if (process.argv.includes('--crop')) {
  result.window44 = trial(22)
  result.window28 = trial(14)
}
process.stdout.write(JSON.stringify(result))
