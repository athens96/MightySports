// Rebuild from local motion results and optional compressed full games in the order used
// in docs/broadcast/game-validation.md. Never include source video or paths.
import { readFileSync } from 'node:fs'
import { parseArchive } from '../public/analysis.mjs'
import { parsePitchChecks } from '../public/pitch-checks.mjs'
import { measurement } from './check-unseen.mjs'
import { measureArticle } from './check-may.mjs'
import { fieldCheck, fieldWindows } from './check-news-field.mjs'

import { timeLabels } from './check-time.mjs'

const clips = [
  { type: 'mbcHome', from: '21', to: '77', marks: [23, 32.53, 44.52, 49.5, 51.32, 54.51, 62.89, 73.05] },
  {
    type: 'mbcFirst',
    from: '16',
    to: '70',
    marks: [18.08, 21.35, 26.39, 32.58, 34.02, 35.68, 41.42, 47.34, 56.94, 62.98, 67.43]
  }
]
const centers = readFileSync(new URL('../../docs/broadcast/mbc-ball.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((s) => s.split(',').map(Number))

function measure(index) {
  const path = process.argv[index + 2]
  if (!path) throw new Error('node tests/build-measurements.mjs first.json second.json')
  const { type, from, to, marks } = clips[index]
  const d = parseArchive(readFileSync(path, 'utf8'))
  const { vision } = d.analysis
  if (
    d.events.length ||
    d.graphics ||
    !vision ||
    vision.events.some((e) => e.review || e.hold) ||
    d.sourceMs < Number(to) * 1000
  )
    throw new Error('검토 전 동작 분석 결과가 필요합니다.')
  const marked = centers
    .filter(([clip]) => clip === index + 1)
    .map(([, pitch, frame, x, y]) => [pitch / 1000, Math.round((frame * 1000) / 30) / 1000, x, y].join(','))
  const item = {
    version: 1,
    sourceType: type,
    example: true,
    endConfirmedByUser: false,
    sourceMs: d.sourceMs,
    activeMs: 0,
    spans: d.spans,
    events: [],
    counts: [],
    analysis: {
      vision,
      plays: [],
      tracks: [],
      pitchChecks: parsePitchChecks(marks.join('\n'), from, to, marked.join('\n'))
    }
  }
  parseArchive(JSON.stringify(item))
  return JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":')
}
const data = clips.map((_, i) => measure(i))
if (process.argv[5] || process.argv[6])
  for (const i of [3, 4]) {
    const { item } = measurement(i, process.argv[i + 2])
    data.push(JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":'))
  }
if (process.argv[7] || process.argv[8]) {
  if (data.length !== 4) throw Error('5월 보도 앞에 보도 3·4의 동작 분석 결과를 지정하세요.')
  for (const i of [5, 6]) {
    const { item } = measureArticle(i, process.argv[i + 2])
    data.push(JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":'))
  }
}
if (process.argv.slice(10).some(Boolean)) {
  if (data.length !== 6) throw Error('10월 보도 앞에 보도 1~6의 동작 분석 결과를 지정하세요.')
  for (const i of process.argv.length > 13 ? [7, 8, 9, 10, 11] : [7, 8, 9]) {
    const { item } = measureArticle(i, process.argv[i + 3])
    data.push(JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":'))
  }
}
if (process.argv.length > 15) {
  for (const n of [12, 13]) {
    const d = parseArchive(readFileSync(process.argv[n + 3], 'utf8'))
    fieldCheck(n, d)
    if (d.events.length || d.graphics || d.analysis.plays.length || d.analysis.tracks.length)
      throw Error('검토 전 주루·수비 분석 기록이 필요합니다.')
    const { sourceMs, spans, recording } = d
    const item = {
      version: 1,
      sourceType: n === 12 ? 'mbcRunning' : 'mbcSliding',
      example: true,
      endConfirmedByUser: false,
      sourceMs,
      recording,
      activeMs: 0,
      spans,
      events: [],
      counts: [],
      analysis: { vision: d.analysis.vision, plays: [], tracks: [] },
      fieldMarks: fieldWindows(n)
    }
    parseArchive(JSON.stringify(item))
    data.push(JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":'))
  }
}
if (process.argv[17]) {
  const d = parseArchive(readFileSync(process.argv[17], 'utf8'))
  const {
    sourceMs,
    spans,
    recording,
    analysis: { vision }
  } = d
  const pitchChecks = timeLabels()
  if (
    data.length !== 13 ||
    d.events.length ||
    d.graphics ||
    d.analysis.plays.length ||
    d.analysis.tracks.length ||
    vision.events.some((e) => e.review || e.hold) ||
    vision.stats.frames <= Math.round(pitchChecks.toMs * 0.03)
  )
    throw Error('타임 신호 영상 전체를 검토 전에 분석한 기록이 필요합니다.')
  // sourceMs ends at the last published observation. The frame counter
  // above checks that the recording itself covered the annotated range.
  pitchChecks.toMs = Math.min(pitchChecks.toMs, sourceMs)
  const item = {
    version: 1,
    sourceType: 'mbcTime',
    teams: d.teams,
    example: true,
    endConfirmedByUser: false,
    sourceMs,
    recording,
    activeMs: 0,
    spans,
    events: [],
    counts: [],
    analysis: { vision, plays: [], tracks: [], pitchChecks, lineup: d.analysis.lineup }
  }
  parseArchive(JSON.stringify(item))
  data.push(JSON.stringify(item).replaceAll('},{"id":', '},\n{"id":'))
}
function payload(path) {
  if (!path) return ''
  const value = readFileSync(path, 'utf8').trim()
  if (!/^[A-Za-z0-9+/]+=*$/.test(value)) throw new Error('전체 경기 압축 자료를 확인하세요.')
  return value
}
console.log(
  '// Generated by tests/build-measurements.mjs. Local measurements only.\nexport const recordedClips = [\n' +
    data.join(',\n') +
    '\n]\nexport const league = ' +
    JSON.stringify(payload(process.argv[4])) +
    '\nexport const marineros = ' +
    JSON.stringify(payload(process.argv[9]))
)
