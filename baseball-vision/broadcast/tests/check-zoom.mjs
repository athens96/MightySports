import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ZoomBases } from '../engine/zoom-bag.mjs'
import { decode } from '../verify.mjs'

// The independent check knows the start of each camera shot. Only the
// verifier sees the reference centres. Do not initialise a tracker from them.
const data = (name) =>
  readFileSync(new URL('../../docs/broadcast/marineros-' + name + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(','))
export function bagMarks() {
  const marks = []
  for (const [scene, f, x, y, d] of data('second'))
    marks.push({ bag: 2, scene, frame: +f, x: +x, y: +y, tolerance: +d })
  for (const [f, x, y, d] of data('third'))
    marks.push({ bag: 3, scene: 'third', frame: +f, x: +x, y: +y, tolerance: +d })
  return marks
}
export async function checkZoom(file, step = 1) {
  if (![1, 2, 3].includes(step)) throw new Error('sample step must be 1, 2 or 3')
  const result = []
  for (const [name, start] of [
    ['dive', 35290],
    ['tag', 98156],
    ['third', 57789]
  ]) {
    const labels = bagMarks().filter((r) => r.scene === name)
    const end = labels.at(-1).frame + 2
    const trackers = Array.from({ length: step }, () => new ZoomBases())
    let frame = start
    for await (const { data } of decode(
      file,
      null,
      { width: 960, height: 540 },
      30,
      end - start + 1,
      start,
      true
    )) {
      trackers[frame % step].update(data, Math.round((frame * 100) / 3))
      frame++
    }
    for (const mark of labels) {
      const d = trackers[mark.frame % step].history?.get(Math.round((mark.frame * 100) / 3))
      const bag = d?.length === 13 ? 2 : d?.length === 14 ? 3 : undefined
      const error = d ? Math.hypot(d[9] - mark.x, d[10] - mark.y) : null
      result.push({
        ...mark,
        error,
        matched: bag === mark.bag && error <= mark.tolerance,
        hidden: !!d?.[12],
        detected: bag,
        center: d?.slice(9, 11)
      })
    }
  }
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('node tests/check-zoom.mjs <video> [1|2|3]')
  const step = Number(process.argv[3] ?? 1)
  const points = await checkZoom(process.argv[2], step)
  const summary = {}
  for (const key of new Set(points.map((r) => r.scene))) {
    const group = points.filter((r) => r.scene === key),
      found = group.filter((r) => r.matched),
      measured = found.filter((r) => !r.hidden)
    summary[key] = {
      marks: group.length,
      matched: found.length,
      visible: measured.length,
      estimated: found.length - measured.length,
      missing: group.filter((r) => r.error == null).length,
      maxError: Math.max(0, ...group.map((r) => r.error ?? 0))
    }
  }
  console.log(JSON.stringify({ step, summary, points }, null, 2))
  if (step === 1 && points.some((r) => !r.matched)) process.exitCode = 1
}
