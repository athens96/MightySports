import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { firstPixel } from '../engine/diamond.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { firstApproach } from '../public/park-scene.mjs'

export function crossingMarks() {
  return readFileSync(new URL('../../docs/broadcast/first-crossing.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [frame, x, y, u, v, b, c] = line.split(',')
      return { frame: +frame, runner: [+x, +y], other: u && v ? [+u, +v] : null, first: [+b, +c] }
    })
}
const dist = ([x, y], [u, v]) => Math.hypot(x - u, y - v)
const frame = (p) => Math.round(p.ms * 0.03)

// Score a single track per person across the overlap. A new ID after it
// cannot fill in the old path. Keep the reference on the nearer side of
// the pair; don't give two people credit for a merged pose.
function samplesFor(e, role, marks) {
  const used = new Set(),
    points = [],
    alternate = role === 'runner' ? 'other' : 'runner'
  const path = e.player.filter((q) => q.joints)
  for (const mark of marks) {
    if (!mark[role]) continue
    const closest = path
      .filter((p) => !used.has(p.ms) && Math.abs(frame(p) - mark.frame) <= 2)
      .sort((a, b) => Math.abs(frame(a) - mark.frame) - Math.abs(frame(b) - mark.frame))[0]
    if (!closest) continue
    const body = [closest.x, closest.y]
    const error = dist(body, mark[role])
    if (error > 14 || (mark[alternate] && dist(body, mark[alternate]) <= error)) continue
    used.add(closest.ms)
    points.push({
      frame: mark.frame,
      at: frame(closest),
      error,
      ...(closest.diamond?.length === 7 ? { bagError: dist(firstPixel(closest.diamond), mark.first) } : {})
    })
  }
  return { id: e.id, found: points.length, points }
}
export function checkFirstCrossing(events, marks = crossingMarks()) {
  const candidates = events.filter(
    (e) =>
      ['run', 'stance'].includes(e.kind) &&
      frame({ ms: e.endMs }) >= marks[0].frame - 2 &&
      frame({ ms: e.startMs }) <= marks.at(-1).frame + 2
  )
  const possibilities = (role) => [
    ...candidates.map((e) => samplesFor(e, role, marks)),
    { found: 0, points: [] }
  ]
  let best
  for (const runner of possibilities('runner'))
    for (const other of possibilities('other')) {
      if (runner.id && runner.id === other.id) continue
      const total = runner.found + other.found
      if (best && best.total >= total) continue
      const track = candidates.find((e) => e.id === runner.id)
      const approach = track && firstApproach(track.player, true)
      best = {
        total,
        runner,
        other,
        bag: runner.points.filter((p) => p.bagError <= 9).length,
        ...(approach ? { approach: frame(approach) } : {})
      }
    }
  return best
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  console.log(JSON.stringify(checkFirstCrossing(d.analysis.vision.events)))
}
