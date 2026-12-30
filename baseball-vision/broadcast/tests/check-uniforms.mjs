// Independent torso marks. Match each person at most once per frame, using
// position and time without consulting a player's estimated side. A captured
// pose outside its confirmed shirt intervals is an abstention.
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { indexReport, range } from '../public/time-index.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { considered } from '../public/observations.mjs'
import { sideAt } from '../public/uniform-evidence.mjs'
import { marks } from './check-field.mjs'

const participants = ['attack', 'defense', 'umpire', 'coach']
export const targets = readFileSync(
  new URL('../../docs/broadcast/lmbp-uniforms.csv', import.meta.url),
  'utf8'
)
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line, i) => {
    const [pa, n, ...xy] = line.split(',').map((x) => (x === '' ? null : Number(x)))
    const m = marks[i]
    if (xy.length !== 8 || m?.pa !== pa || !Number.isInteger(n) || n < m.start || n >= m.start + 99)
      throw Error('유니폼 대조 구간 오류')
    const pos = participants.map((_, j) => {
      const x = xy[2 * j],
        y = xy[2 * j + 1]
      if (x === null && y === null) return null
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= 960 || y < 0 || y >= 540)
        throw Error('몸통 기준점 오류')
      return [x, y]
    })
    return { pa, n, pos }
  })
if (targets.length !== marks.length) throw Error('유니폼 대조표 길이 오류')
// Match a visible torso to at most one actor; require a matching camera frame.
function bodyPoint(p) {
  const q = p.joints
  if (!q || [0, 1, 2, 3, 12, 13, 14, 15].some((j) => q[j] < 0)) return
  const [x, y] = [0, 1].map((i) => (q[i] + q[i + 2]) * 0.3 + (q[i + 12] + q[i + 14]) * 0.2)
  return { x, y }
}
function linked(tracks, { n, pos }) {
  const near = []
  for (const e of tracks) {
    for (const p of e.player) {
      const dt = Math.abs(Math.round(p.ms * 0.03) - n)
      const body = bodyPoint(p)
      if (!body || dt > 4) continue
      for (const [j, target] of pos.entries()) {
        if (!target) continue
        const err = Math.hypot(body.x - target[0], body.y - target[1])
        if (err <= 27) near.push({ id: e.id, ms: p.ms, j, err, dt, cost: err + dt * 5 })
      }
    }
  }
  const placed = [],
    seen = new Set()
  for (const a of near.sort((a, b) => a.cost - b.cost)) {
    if (placed[a.j] || seen.has(a.id)) continue
    placed[a.j] = a
    seen.add(a.id)
  }
  return pos.map((p, i) => (p ? (placed[i] ?? null) : undefined))
}
export function gradeOne({ pa, n, pos }, events, spans = []) {
  const idx = indexReport({ spans })
  const filtered = events.filter((e) => considered(e) && !idx.blocked(e))
  const byId = new Map(filtered.map((e) => [e.id, e]))
  const matches = linked(
    filtered.filter((e) => e.kind === 'run' || e.kind === 'stance'),
    { n, pos }
  )
  return matches.flatMap((match, i) => {
    if (!pos[i]) return []
    const e = match && byId.get(match.id),
      parent = e && byId.get(e.related)
    const valid =
      parent?.kind === 'pitch' &&
      e.ms >= parent.ms &&
      e.ms - parent.ms <= 9500 &&
      !range(idx.stops, 'start', parent.ms, e.ms + 1).length
    const actual = valid ? sideAt(e.uniform, match.ms) : null
    return [
      {
        pa,
        frame: n,
        expected: participants[i],
        actual: actual ?? null,
        event: e?.id ?? null,
        correct: actual ? actual === participants[i] : null,
        distance: match ? Math.round(match.err * 100) / 100 : null,
        dt: match?.dt ?? null,
        linked: !!valid
      }
    ]
  })
}
export function summarize(rows) {
  const summary = (items) => ({
    targets: items.length,
    found: items.filter((r) => r.event).length,
    linked: items.filter((r) => r.linked).length,
    correct: items.filter((r) => r.correct).length,
    wrong: items.filter((r) => r.correct === false).length,
    unassigned: items.filter((r) => r.event && !r.actual).length
  })
  return {
    combined: summary(rows.filter((r) => ['attack', 'defense'].includes(r.expected))),
    ...Object.fromEntries(participants.map((key) => [key, summary(rows.filter((r) => r.expected === key))]))
  }
}
export function checkUniforms(d) {
  const events = d.analysis?.vision?.events
  if (!events || events.some((e) => e.review)) throw Error('검토 전 경기 동작 기록이 필요합니다.')
  const rows = targets.flatMap((m) => gradeOne(m, events, d.spans))
  return { ...summarize(rows), rows }
}
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('node tests/check-uniforms.mjs game.json')
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  console.log(JSON.stringify(checkUniforms(d), null, 2))
}
