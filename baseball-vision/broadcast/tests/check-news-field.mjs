// Sparse, event-level checks for cropped broadcast views. A point measures
// position only and cannot grant a player identity or a baserunning result.
// Score the best *single* event for a path as well as any observed samples.
// A network of unrelated events must not pass the continuity check.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { compareField } from '../public/field-checks.mjs'
const marks = readFileSync(new URL('../../docs/broadcast/mbc-field.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((s) => {
    const [n, scene, subject, from, to, f, x, y, h] = s.split(',')
    return { n: Number(n), scene, subject, from: +from, to: +to, f: +f, x: +x, y: +y, h: +h }
  })

export function fieldWindows(n) {
  const paths = new Map()
  for (const p of marks.filter((p) => p.n === n)) {
    const key = p.subject + '-' + p.scene
    if (!paths.has(key))
      paths.set(key, { scene: p.scene, subject: p.subject, from: p.from, to: p.to, points: [] })
    paths.get(key).points.push(p)
  }
  return [...paths.values()]
}

export function fieldCheck(n, recording) {
  const windows = fieldWindows(n)
  if (!windows.length) throw Error('MBC 12 또는 13을 지정해 주세요.')
  const events = recording?.analysis?.vision?.events
  if (
    !events ||
    events.some((e) => e.review || e.hold) ||
    recording.sourceMs * 0.03 < Math.max(...windows.map((w) => w.to))
  )
    throw Error('수정하지 않은 중계 동작 기록이 필요합니다.')
  return { clip: n, ...compareField(windows, events) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [s, path] = process.argv.slice(2)
  if (!s || !path) throw Error('node tests/check-news-field.mjs 12|13 recording.json')
  console.log(JSON.stringify(fieldCheck(+s, parseArchive(readFileSync(path, 'utf8'))), null, 2))
}
