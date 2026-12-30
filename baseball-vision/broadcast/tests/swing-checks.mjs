// A movement label is not an umpire's ruling. Checked swings, bunts and
// unclear endings have separate bins. Exclude them from either denominator.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { considered } from '../public/observations.mjs'
import { articleReference, reviewedActions } from './may-reference.mjs'

const labels = readFileSync(new URL('../../docs/broadcast/lmbp-swings.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [ms, action] = line.split(',')
    return { ms: +ms, action }
  })

export function checkSwings(events, comparison, table = labels) {
  const rows = comparison.rows.filter((x) => x.kind === 'pitch')
  const marks = new Map(table.map((x) => [x.ms, x.action]))
  const seen = new Set()
  const shots = new Map()
  const held = new Set()
  const posture = { detected: 0, missed: [], extra: [], unmatched: [], duplicate: [] }
  for (const e of events) {
    if (e.kind === 'bunt' && considered(e) && Array.isArray(e.bat) && e.bat.length >= 6) held.add(e)
    if (e.kind !== 'swing' || !considered(e)) continue
    if (!shots.has(e.related)) shots.set(e.related, [])
    shots.get(e.related).push(e)
  }
  const bins = Object.fromEntries(
    ['swing', 'take', 'partial', 'bunt'].map((key) => [key, { marked: 0, detected: 0, noPitch: 0 }])
  )
  const errors = { missed: [], extra: [], duplicate: [], unmatched: [] }
  for (const row of rows) {
    const label = marks.get(row.ms)
    if (!Object.hasOwn(bins, label) || seen.has(row.ms))
      throw Error('스윙 대조표와 투구 시각이 일치하지 않습니다.')
    seen.add(row.ms)
    const bin = bins[label]
    bin.marked++
    if (row.status !== 'found') bin.noPitch++
    const candidates = row.status === 'found' && shots.get(row.pitchId)
    const bunts = row.status === 'found' ? [...held].filter((e) => e.related === row.pitchId) : []
    if (bunts.length) {
      for (const e of bunts) held.delete(e)
      if (bunts.length > 1) posture.duplicate.push(row.ms)
      if (label === 'bunt') posture.detected++
      else posture.extra.push(row.ms)
    } else if (label === 'bunt') posture.missed.push(row.ms)
    if (candidates?.length) {
      shots.delete(row.pitchId)
      bin.detected++
      if (label === 'take') errors.extra.push(row.ms)
      if (candidates.length > 1) errors.duplicate.push(row.ms)
    } else if (label === 'swing') errors.missed.push(row.ms)
  }
  if (
    !seen.size ||
    marks.size !== table.length ||
    table.some((a) => !Number.isSafeInteger(a.ms) || a.ms < 0 || !Object.hasOwn(bins, a.action))
  )
    throw Error('스윙 기준표의 투구 수를 확인하세요.')
  for (const list of shots.values())
    for (const e of list)
      if (e.ms >= rows[0].ms - 500 && e.ms <= rows.at(-1).ms + 1500) errors.unmatched.push(e.ms)
  for (const e of held)
    if (e.ms >= rows[0].ms - 500 && e.ms <= rows.at(-1).ms + 1500) posture.unmatched.push(e.ms)
  return { ...bins, ...errors, posture }
}

const clips = readFileSync(new URL('../../docs/broadcast/mbc-swings.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [recording, ms, action] = line.split(',')
    return { recording, ms: +ms, action }
  })
const recordingTypes = [
  'mbcHome',
  'mbcFirst',
  'mbcNight',
  'mbcShade',
  'mbcMay',
  'mbcPark',
  'mbcFinalDay',
  'mbcPlayoffs',
  'mbcWildCard',
  'mbcStrikeouts',
  'mbcPreview'
]

export function checkClipSwings(d, { reviewed = false } = {}) {
  const number = recordingTypes.indexOf(d.sourceType) + 1
  const recording = 'MBC' + number
  const labels =
    number >= 5
      ? reviewed
        ? reviewedActions(number)
        : articleReference(number).pitches
      : clips.filter((r) => r.recording === recording)
  const c = d.scorecard.quality.comparison
  if (!number || !c || c.rows.filter((x) => x.kind === 'pitch').length !== labels.length)
    throw Error('공개 중계의 투구 시각과 동작 기준표를 확인하세요.')
  const stats = checkSwings(d.analysis.vision.events, c, labels)
  return { recording, ...stats }
}

// Load only already measured coordinates. Neither the pose model nor the
// motion detector sees these labels when it produces the clips.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { parseArchive } = await import('../public/analysis.mjs')
  const { recordedClips } = await import('../public/recorded-clips.mjs')
  const results = recordedClips
    .filter((c) => recordingTypes.includes(c.sourceType))
    .map((c) => checkClipSwings(parseArchive(JSON.stringify(c))))
  if (new Set(results.map((r) => r.recording)).size !== recordingTypes.length)
    throw Error('국내 중계 실측 자료 열한 개가 필요합니다.')
  console.log(JSON.stringify(results, null, 2))
}
