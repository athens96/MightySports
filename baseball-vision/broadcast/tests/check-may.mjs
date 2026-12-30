import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { parseArchive } from '../public/analysis.mjs'
import { articleReference } from './may-reference.mjs'
import { checkRoles } from './role-checks.mjs'
import { checkSwings } from './swing-checks.mjs'

export function measureArticle(number, path) {
  const { duration, checks, pitches, type, recording } = articleReference(number)
  if (!path) throw Error(recording + '의 동작 분석 결과 JSON을 지정하세요.')
  const d = parseArchive(readFileSync(path, 'utf8'))
  const { vision } = d.analysis
  if (
    !vision ||
    d.events.length ||
    d.graphics ||
    d.analysis.plays.length ||
    vision.events.some((e) => e.review || e.hold) ||
    !d.recording ||
    Math.abs(d.recording.durationMs - duration) > 35 ||
    Math.abs(vision.stats.frames - msToFrames(duration)) > 1
  )
    throw Error(recording + ' 원본의 검토 전 동작 분석 결과를 사용하세요.')
  const item = {
    version: 1,
    sourceType: type,
    example: true,
    endConfirmedByUser: false,
    sourceMs: duration,
    activeMs: 0,
    spans: d.spans,
    events: [],
    counts: [],
    analysis: { vision, plays: [], tracks: [], pitchChecks: checks }
  }
  const { comparison: c } = parseArchive(JSON.stringify(item)).scorecard.quality
  const roles = checkRoles(recording, vision.events, c, pitches)
  const swings = checkSwings(vision.events, c, pitches)
  const { rows, ...centers } = c.centers
  return {
    item,
    recording,
    counts: c.original,
    centers,
    roles,
    swings,
    rows: c.rows,
    offsets: rows.filter((r) => r.status !== 'aligned')
  }
}
function msToFrames(n) {
  return Math.round((n * 30) / 1000)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const list =
    process.argv.length > 7 ? [5, 6, 7, 8, 9, 10, 11] : process.argv.length > 4 ? [5, 6, 7, 8, 9] : [5, 6]
  const result = list
    .map((n) => measureArticle(n, process.argv[n - 3]))
    .map(({ item, ...summary }) => summary)
  console.log(JSON.stringify(result, null, 2))
}
