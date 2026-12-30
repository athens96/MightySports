// Diagnostic contacts after synchronization. These frames were chosen
// after viewing detector output. Compare centers on the exact source clock,
// not the nearest observed point, and report unlabelled paths separately.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { considered } from '../public/observations.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { parsePitchChecks, pitchQuality } from '../public/pitch-checks.mjs'
const file = (k) => readFileSync(new URL('../../docs/broadcast/lmbp-' + k + '.csv', import.meta.url), 'utf8')
const marks = parsePitchChecks(file('pitches'), '215', '10128')
const centers = file('contact')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((s) => {
    const [ms, frame, x, y] = s.split(',').map(Number)
    assert.ok([ms, frame, x, y].every(Number.isSafeInteger))
    assert.ok(x >= 0 && x < 960 && y >= 0 && y < 540)
    assert.ok(frame > Math.round(0.03 * ms) && frame <= Math.round(0.03 * ms) + 45)
    return { ms, frame, x, y }
  })
const controls = [1527350, 3461250, 3489867, 3504350, 3604450, 9841280]

export function checkExits(events, comparison, points = centers, negative = controls) {
  const rows = new Map(comparison.rows.filter((r) => r.kind === 'pitch').map((r) => [r.ms, r]))
  const at = new Map()
  for (const c of events.filter((e) => e.kind === 'contact' && considered(e))) {
    if (!at.has(c.related)) at.set(c.related, [])
    at.get(c.related).push(c)
  }
  const byPitch = new Set(),
    unique = new Set(),
    paths = new Set(),
    controlIDs = new Set()
  const result = {
    scenes: 0,
    withTrack: 0,
    withMatch: 0,
    marks: points.length,
    aligned: 0,
    missing: [],
    different: [],
    multiple: [],
    maxError: 0,
    controls: negative.length,
    assessed: 0,
    unexpected: [],
    ungraded: []
  }
  let maximum = 0
  for (const p of points) {
    const row = rows.get(p.ms)
    assert.ok(row)
    assert.ok(!unique.has(p.frame))
    unique.add(p.frame)
    byPitch.add(p.ms)
    const events = row.status === 'found' ? (at.get(row.pitchId) ?? []) : []
    if (events.length) paths.add(p.ms)
    const samples = events.flatMap((e) => e.ball).filter((b) => Math.round(b.ms * 0.03) === p.frame)
    if (!samples.length) result.missing.push(p.frame)
    else if (samples.length > 1) result.multiple.push(p.frame)
    else {
      const { x, y } = samples[0],
        err = Math.hypot(x - p.x, y - p.y)
      maximum = Math.max(maximum, err)
      if (err > 5) result.different.push({ ...p, measured: [x, y] })
      else result.aligned++
    }
  }
  const misses = new Set([...result.missing, ...result.different.map((p) => p.frame), ...result.multiple])
  result.withMatch = new Set(points.filter((p) => !misses.has(p.frame)).map((p) => p.ms)).size
  result.withTrack = paths.size
  result.scenes = byPitch.size
  result.maxError = Math.round(maximum * 100) / 100
  for (const ms of negative) {
    const row = rows.get(ms)
    assert.ok(row && !byPitch.has(ms))
    if (row.status !== 'found') continue
    result.assessed++
    controlIDs.add(row.pitchId)
    if (at.has(row.pitchId)) result.unexpected.push(ms)
  }
  const graded = new Set([...byPitch].map((ms) => rows.get(ms).pitchId))
  for (const [id, matched] of at)
    if (!controlIDs.has(id) && !graded.has(id)) result.ungraded.push(...matched.map((e) => e.ms))
  return result
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  const q = pitchQuality({ ...d, analysis: { ...d.analysis, pitchChecks: marks } }, deriveGame(d))
  console.log(JSON.stringify(checkExits(d.analysis.vision.events, q.comparison)))
}
