// Compare hand-marked BROADCAST INSETS. These are not the centers of
// the moving ball in the actual picture and are never graded as such.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { checkClipSwings } from './swing-checks.mjs'

const labels = ['mbc-zone.csv', 'mbc-october-zone.csv', 'mbc-extra-zone.csv'].flatMap((name) =>
  readFileSync(new URL('../../docs/broadcast/' + name, import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((t) => t.split(','))
)

export function checkZone(d) {
  const { recording } = checkClipSwings(d)
  const source = labels.filter((r) => r[0] === recording)
  const c = d.scorecard.quality.comparison.rows.filter((r) => r.kind === 'pitch')
  if (!source.length || source.length !== c.length)
    throw Error('투구 위치 표식 대조표와 기준 투구 수가 다릅니다.')
  const rows = d.scorecard.zoneMarks ?? [],
    remaining = new Set(rows)
  const summary = {
    recording,
    total: source.length,
    visible: 0,
    partial: 0,
    aligned: 0,
    missing: [],
    extra: [],
    different: [],
    max: 0
  }
  for (const [i, [, index, frame, left, top, w, h, x, y, view]] of source.entries()) {
    const p = c[i]
    if (+index !== i + 1 || !['visible', 'partial', 'covered', 'none'].includes(view))
      throw Error('표식 대조 순서 또는 구분을 확인하세요.')
    if (view === 'partial') summary.partial++
    if (view !== 'visible') continue
    if (
      ![frame, left, top, w, h, x, y].every((v) => Number.isInteger(+v)) ||
      +w < 1 ||
      +h < 1 ||
      Math.abs(+frame / 0.03 - p.ms) > 1500
    )
      throw Error('표식 좌표나 시각이 잘못되었습니다.')
    summary.visible++
    const match = p.status === 'found' && rows.find((r) => r.pitchId === p.pitchId)
    if (!match) {
      summary.missing.push(i + 1)
      continue
    }
    remaining.delete(match)
    const delta = Math.hypot(match.x - x, match.y - y)
    const crop = Math.max(
      Math.abs(match.left - left),
      Math.abs(match.top - top),
      Math.abs(match.width - w),
      Math.abs(match.height - h)
    )
    const lag = Math.abs(Math.round(match.at * 0.03) - frame)
    summary.max = Math.max(summary.max, delta)
    if (delta <= 3 && crop <= 2 && lag <= 6) summary.aligned++
    else summary.different.push({ pitch: i + 1, delta, crop, lag })
  }
  summary.extra = [...remaining].map((r) => r.ms)
  return summary
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { recordedClips } = await import('../public/recorded-clips.mjs')
  const reports = recordedClips.filter(
    (c) => c.analysis.pitchChecks && c.sourceType?.startsWith('mbc') && c.sourceType !== 'mbcTime'
  )
  if (reports.length !== 11) throw Error('국내 중계 실측 예시 11개가 필요합니다.')
  console.log(
    JSON.stringify(
      reports.map((c) => checkZone(parseArchive(JSON.stringify(c)))),
      null,
      2
    )
  )
}
