// A visible throw after an umpire's signal still has a physical path.
// Check that path separately from whether it entered the game totals.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { considered } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'

const load = (suffix) =>
  readFileSync(new URL('../../docs/broadcast/mbc-time' + suffix + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(','))
const marks = load('').map(([a, b, c, status, bat, detail]) => ({
  a: +a,
  b: +b,
  frame: c ? +c : null,
  status,
  bat,
  detail
}))
const centers = load('-centers').map(([f, t, x, y]) => ({ release: +f, frame: +t, x: +x, y: +y }))
const ms = (f) => Math.round((f * 100) / 3)
export function timeLabels() {
  const active = marks.filter((m) => m.status === 'live')
  return {
    fromMs: 0,
    toMs: ms(marks.at(-1).b),
    marks: marks.map((r) => ({
      kind: r.status === 'live' ? 'pitch' : r.status === 'repeat' ? 'repeat' : 'noPitch',
      ms: ms(r.frame ?? Math.round((r.a + r.b) / 2))
    })),
    centers: centers
      .filter((p) => active.some((r) => p.release === r.frame))
      .map((p) => ({ pitchMs: ms(p.release), ms: ms(p.frame), x: p.x, y: p.y }))
  }
}
export function checkTime(d) {
  const events = d.analysis.vision.events
  const all = events.filter((e) => e.kind === 'pitch' || e.kind === 'repeat')
  const remaining = new Set(all)
  const samples = []
  for (const m of marks) {
    if (!m.frame) continue
    const release = ms(m.frame)
    const candidates = [...remaining]
      .filter((e) => Math.abs(e.ms - release) <= 500)
      .sort((a, b) => Math.abs(a.ms - release) - Math.abs(b.ms - release))
    const p = candidates[0]
    if (p) remaining.delete(p)
    const points = centers
      .filter((c) => c.release === m.frame)
      .map((c) => {
        const measured = p?.ball.find((item) => item.ms === ms(c.frame))
        return {
          ...c,
          ...(measured
            ? { at: [measured.x, measured.y], error: Math.hypot(measured.x - c.x, measured.y - c.y) }
            : {})
        }
      })
    const related = events.filter((e) => p && e.related === p.id)
    samples.push({
      ...m,
      detected: p?.id,
      found: p?.ms,
      counted: p ? considered(p) : false,
      kind: p?.kind,
      signals: p?.signals,
      pitcher: p?.player.length ?? 0,
      batter: p?.platePlayers?.batter?.length ?? 0,
      catcher: p?.platePlayers?.catcher?.length ?? 0,
      swing: related.some((e) => e.kind === 'swing'),
      contact: related.some((e) => e.kind === 'contact'),
      points,
      aligned: points.filter((c) => c.error <= 5).length
    })
  }
  const extra = [...remaining].map((e) => {
    const frame = Math.round(e.ms * 0.03)
    return {
      frame,
      id: e.id,
      signals: e.signals,
      status: marks.find((m) => m.a <= frame && m.b >= frame)?.status ?? 'cut',
      counted: considered(e)
    }
  })
  const live = samples.filter((s) => s.status === 'live')
  const aligned = (ss) => ss.reduce((a, p) => a + p.aligned, 0)
  return {
    physical: samples.filter((s) => s.detected != null).length,
    points: aligned(samples),
    live: live.filter((s) => s.counted).length,
    extraCounted: extra.filter((e) => e.counted).length,
    aligned: aligned(live),
    offset: samples.flatMap((s) => s.points).filter((p) => p.error > 5).length,
    swings: live.filter((s) => s.bat === 'swing' && s.swing).length,
    wrong: live.filter((s) => s.bat === 'take' && s.swing).length,
    time: samples.find((s) => s.status === 'time')?.counted,
    extra,
    samples
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  console.log(JSON.stringify(checkTime(d)))
}
