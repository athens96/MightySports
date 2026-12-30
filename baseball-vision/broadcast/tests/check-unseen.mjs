// Run the unmodified, video-only pass before opening this comparison.
// Attach the reference only after detection, for evaluation and replay.
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { parseArchive } from '../public/analysis.mjs'
import { parsePitchChecks } from '../public/pitch-checks.mjs'
import { checkRoles } from './role-checks.mjs'

const ms = (n) => Math.round((n * 1000) / 30)
const labels = readFileSync(new URL('../../docs/broadcast/mbc-unseen.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split(','))
export function unseenReference(number) {
  if (![3, 4].includes(number)) throw Error('보도 번호를 확인하세요.')
  const recording = 'MBC' + number
  const [expected, duration] = number === 3 ? [14, 109076] : [12, 107207]
  const roles = new Map()
  const coords = []
  for (const [name, start, side, frame, x, y] of labels) {
    if (name !== recording) continue
    const t = ms(start),
      position = { R: 'right', L: 'left' }[side]
    if (!position || (roles.has(t) && roles.get(t).position !== position))
      throw Error('같은 투구의 위치 구분이 다릅니다.')
    roles.set(t, { recording, ms: t, position })
    if (frame) coords.push([t / 1000, ms(frame) / 1000, x, y].join(','))
  }
  if (roles.size !== expected) throw Error('기준 투구 수가 다릅니다.')
  return { recording, duration, roles, coords }
}

export function measurement(number, path) {
  const { recording, duration, roles, coords } = unseenReference(number)
  if (!path) throw Error('node tests/check-unseen.mjs MBC3.json MBC4.json')
  const d = parseArchive(readFileSync(path, 'utf8'))
  const { vision } = d.analysis
  if (
    d.events.length ||
    d.graphics ||
    !vision ||
    vision.events.some((e) => e.review || e.hold) ||
    !d.recording ||
    Math.abs(d.recording.durationMs - duration) > 35
  )
    throw Error(recording + ' 전체 영상의 검토 전 동작 분석 결과를 사용하세요.')
  d.analysis.pitchChecks = parsePitchChecks(
    Array.from(roles.keys(), (t) => t / 1000).join('\n'),
    '0',
    String(d.recording.durationMs / 1000),
    coords.join('\n')
  )
  const item = {
    version: 1,
    sourceType: number === 3 ? 'mbcNight' : 'mbcShade',
    example: true,
    endConfirmedByUser: false,
    sourceMs: d.recording.durationMs,
    activeMs: 0,
    spans: d.spans,
    events: [],
    counts: [],
    analysis: { vision, plays: [], tracks: [], pitchChecks: d.analysis.pitchChecks }
  }
  const verified = parseArchive(JSON.stringify(item))
  const { comparison: c } = verified.scorecard.quality
  return {
    item,
    recording,
    roles: checkRoles(recording, vision.events, c, [...roles.values()]),
    comparison: c
  }
}
function check(number, path) {
  const { recording, roles, comparison: c } = measurement(number, path)
  const { rows, ...centers } = c.centers
  return {
    recording,
    counts: c.original,
    centers,
    roles,
    unmatched: c.rows.filter((r) => r.status !== 'found' || !r.ballPoints),
    mismatches: rows
      .filter((x) => x.status !== 'aligned')
      .map((r) => ({ frame: Math.round((r.ms * 30) / 1000), ...r }))
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify([check(3, process.argv[2]), check(4, process.argv[3])], null, 2))
