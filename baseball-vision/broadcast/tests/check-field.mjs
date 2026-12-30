// Reproduce the first-base checks using the source at 30 fps or an
// unreviewed archive. Only the start times are supplied to the detector.
// A cue is an approach for replay. It cannot decide a putout.
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { baseCues } from '../public/field-plays.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { considered } from '../public/observations.mjs'
import { indexReport } from '../public/time-index.mjs'

const frameNo = (ms) => Math.round((ms * 30) / 1000)
const clock = (n) => Math.round((n * 1000) / 30)
const length = 99
const tolerance = 8
const read = (name) =>
  readFileSync(new URL('../../docs/broadcast/lmbp-' + name + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((row) => row.split(',').map((n) => (n === '' ? null : Number(n))))
const throws = read('throws')
export const marks = read('first').map(([pa, start, frame, x, y, pass]) => ({
  pa,
  start,
  frame,
  x,
  y,
  pass,
  targets: throws.filter(([n]) => n === pa).map(([, frame, x, y]) => ({ frame, x, y }))
}))

const error = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
const round = (x) => Math.round(x * 100) / 100

export function checkField(mark, events, spans = [], bag, padding = 0) {
  const { pa, start, frame, pass, targets } = mark
  const inWindow = (n) => n >= start - padding && n < start + length + padding
  const cues = baseCues(events, spans)
    .filter((c) => c.to === 1 && c.role === 'runner' && inWindow(frameNo(c.ms)))
    .map((c) => ({ frame: frameNo(c.ms), exit: c.exit }))
  const matches =
    pass == null
      ? []
      : cues
          .map((c) => ({ delta: c.frame - pass, exit: c.exit }))
          .sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta))
  const nearest = matches[0]?.delta ?? null
  const hit = nearest != null && Math.abs(nearest) <= tolerance
  const { blocked } = indexReport({ spans })
  const field = events.filter(
    (e) =>
      considered(e) &&
      !blocked(e) &&
      ['field', 'running'].includes(e.view) &&
      ['flight', 'throw'].includes(e.kind)
  )
  const pixels = field.flatMap((e) => e.ball).filter((p) => inWindow(frameNo(p.ms)))
  const samples = targets.map((mark) => {
    const distances = pixels.filter((p) => frameNo(p.ms) === mark.frame).map((p) => error(p, mark))
    return {
      frame: mark.frame,
      found: distances.filter((d) => d <= 5).length,
      error: distances.length ? round(Math.min(...distances)) : null,
      extra: distances.length - Number(distances.some((d) => d <= 5))
    }
  })
  return {
    pa,
    frame,
    ...(bag === undefined
      ? {}
      : { base: bag ? round(error(mark, bag)) : null, baseOK: !!bag && error(mark, bag) <= 12 }),
    pass,
    delta: nearest,
    hit,
    ...(hit && matches[0].exit ? { exitOnly: true } : {}),
    extra: cues.length - Number(hit),
    samples
  }
}

export function summarize(rows) {
  const targets = rows.flatMap((r) => r.samples)
  const positions = rows.filter((r) => 'base' in r)
  const confirmed = rows.filter((r) => r.hit)
  const negative = rows.filter((r) => r.pass == null)
  return {
    windows: rows.length,
    ...(positions.length
      ? {
          base: {
            count: positions.length,
            within12: positions.filter((r) => r.baseOK).length,
            missing: positions.filter((r) => r.base == null).length
          }
        }
      : {}),
    runner: {
      visible: rows.length - negative.length,
      within8frames: confirmed.length,
      approach: confirmed.filter((r) => !r.exitOnly).length,
      exitOnly: confirmed.filter((r) => r.exitOnly).length,
      extra: rows.reduce((s, r) => s + r.extra, 0),
      noPass: negative.length,
      incorrectInNoPass: negative.filter((r) => r.extra).length,
      maxMatchedFrames: confirmed.length ? Math.max(...confirmed.map((r) => Math.abs(r.delta))) : null
    },
    ball: {
      count: targets.length,
      within5: targets.filter((s) => s.found).length,
      missing: targets.filter((s) => s.error === null).length,
      extraAtMarks: targets.reduce((s, t) => s + t.extra, 0),
      maxMatchedPixels: targets.some((s) => s.found)
        ? Math.max(...targets.filter((t) => t.found).map((t) => t.error))
        : null
    }
  }
}

export function checkArchive(d, padding = 0) {
  const events = d.analysis?.vision?.events
  if (
    !events ||
    events.some((e) => e.review) ||
    d.sourceMs < clock(Math.max(...marks.map((m) => m.start + length + padding)))
  )
    throw new Error('검토 전 전체 경기의 동작 분석 기록이 필요합니다.')
  // A full archive stores only the planes belonging to event samples.
  // No inference about missing per-frame bag positions is possible here.
  return marks.map((mark) => checkField(mark, events, d.spans, undefined, padding))
}

async function excerpts(path) {
  const { decode } = await import('../verify.mjs')
  const { PlayDetector } = await import('../engine/plays.mjs')
  const { firstPixel } = await import('../engine/diamond.mjs')
  const { poseDetector } = await import('../engine/pose.mjs')
  const { localAssets } = await import('../prepare-vision.mjs')
  const detect = await poseDetector(...(await localAssets()))
  const result = []
  for (const mark of marks) {
    const { start } = mark,
      events = new Map(),
      detector = new PlayDetector({ detect })
    const fits = []
    let i = start
    for await (const image of decode(path, null, { width: 960, height: 540 }, 30, length, start, true)) {
      const r = await detector.scan(clock(i++), image.data)
      fits.push(r.camera?.diamond)
      for (const e of r.events) events.set(e.id, e)
    }
    if (i !== start + length) throw new Error('대조 구간에 필요한 영상이 부족합니다.')
    const fit = fits[mark.frame - start]
    const [x, y] = fit ? firstPixel(fit) : []
    result.push(checkField(mark, [...events.values()], [], fit ? { x, y } : null))
  }
  return result
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw new Error('node tests/check-field.mjs recording.webm 또는 game.json')
  const path = resolve(process.argv[2])
  const archive = /\.json$/i.test(path)
  const d = archive && parseArchive(readFileSync(path, 'utf8'))
  const rows = d ? checkArchive(d) : await excerpts(path)
  // Preserve the original 99-frame metric for comparing to the excerpts.
  // The continuous video also has a full tolerance interval at both ends.
  // Count any extra approaches in the expanded windows, including negatives.
  const extended = d && checkArchive(d, tolerance)
  const context = extended
    ? {
        padding: tolerance,
        runner: summarize(extended).runner,
        rows: extended.map(({ pa, pass, delta, hit, extra }) => ({ pa, pass, delta, hit, extra }))
      }
    : undefined
  console.log(
    JSON.stringify({ mode: archive ? 'continuous' : 'excerpts', ...summarize(rows), rows, context }, null, 2)
  )
}
