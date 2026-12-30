// Compare unreviewed detections only. Count a timing match, a measured
// ball and a matched center separately so a path after contact cannot
// by itself look like a successfully tracked incoming pitch.
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { parseArchive } from '../public/analysis.mjs'
import { checkZone } from './check-zone.mjs'
import { checkClipSwings } from './swing-checks.mjs'
import { checkRoles } from './role-checks.mjs'
import { unseenReference } from './check-unseen.mjs'
import { articleReference } from './may-reference.mjs'

// The editorial captions are scored separately from both swing motion
// and the game's result. A total such as 10K is one graphic, not ten plays.
const bannerChecks = readFileSync(
  new URL('../../docs/broadcast/mbc-extra-banners.csv', import.meta.url),
  'utf8'
)
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((row) => row.split(','))
function checkBanners(name, comparison, readings) {
  const source = bannerChecks.filter(([clip]) => clip === name)
  if (!source.length) return {}
  const pitches = comparison.rows.filter((r) => r.kind === 'pitch')
  if (pitches.length !== source.length) throw Error('판정 자막 대조 개수가 맞지 않습니다.')
  const rest = new Set(readings)
  let bannerTargets = 0,
    bannerFound = 0
  for (const [i, [, frame, code]] of source.entries()) {
    const target = pitches[i]
    if (Math.round(0.03 * target.ms) !== Number(frame)) throw Error('판정 자막의 기준 투구가 다릅니다.')
    if (code === 'none') continue
    bannerTargets++
    if (target.status !== 'found') continue
    const actual = readings.find((b) => b.pitchId === target.pitchId)
    if (actual && (actual.code === 'totalK' ? actual.count + 'K' : actual.code) === code) {
      rest.delete(actual)
      bannerFound++
    }
  }
  return { bannerTargets, bannerFound, bannerUnexpected: rest.size }
}

export function checkNews(clip) {
  const d = parseArchive(JSON.stringify(clip))
  const swing = checkClipSwings(d)
  const reviewed = checkClipSwings(d, { reviewed: true })
  const name = swing.recording
  const n = Number(name.slice(3)),
    c = d.scorecard.quality.comparison
  const events = d.analysis.vision.events
  if (
    events.some((e) => e.review || e.hold) ||
    d.events.length ||
    d.analysis.plays.length ||
    c.original.pending
  )
    throw Error(name + '의 검토 전 측정 기록이 필요합니다.')
  const labels =
    n < 3 ? undefined : n < 5 ? [...unseenReference(n).roles.values()] : articleReference(n).pitches
  const roles = checkRoles(name, events, c, labels)
  const z = checkZone(d),
    xy = c.centers
  const one = new Set(xy.rows.filter((r) => r.status === 'aligned').map((r) => r.pitchMs))
  const hits = c.rows.filter((r) => r.kind === 'pitch' && r.status === 'found')
  const { expected, found, withBall, extra, duplicated, wrong } = c.original
  return {
    recording: name,
    expected,
    found,
    withBall,
    withCenter: one.size,
    extra,
    duplicated,
    wrong,
    afterContextWrong: c.reviewed.wrong,
    previews: events.filter((e) => e.preview).length,
    banners: d.scorecard.banners?.length ?? 0,
    ...checkBanners(name, c, d.scorecard.banners ?? []),
    repeats: c.rows.filter((r) => r.kind === 'repeat' && r.status !== 'duplicate').length,
    centers: xy.expected,
    aligned: xy.aligned,
    offset: xy.measured - xy.aligned,
    missing: xy.expected - xy.measured,
    roles: roles.correct,
    swapped: roles.swapped.length,
    swings: swing.swing.marked,
    swingFound: swing.swing.detected,
    takes: swing.take.marked,
    falseSwings: swing.take.detected,
    bunts: swing.bunt.marked,
    buntFound: swing.posture.detected,
    falseBunts: swing.posture.extra.length,
    reviewedSwings: reviewed.swing.marked,
    reviewedSwingFound: reviewed.swing.detected,
    reviewedBunts: reviewed.bunt.marked,
    reviewedBuntFound: reviewed.posture.detected,
    reviewedFalseBunts: reviewed.posture.extra.length,
    duplicateBunts: swing.posture.duplicate.length,
    unlinkedBunts: swing.posture.unmatched.length,
    buntSwings: swing.bunt.detected,
    partial: swing.partial.marked,
    partialSwings: swing.partial.detected,
    unlinkedSwings: swing.unmatched.length,
    duplicateSwings: swing.duplicate.length,
    zones: z.visible,
    zoneFound: z.aligned,
    zoneOffset: z.different.length,
    zoneExtra: z.extra.length,
    noCenters: hits.filter((r) => !one.has(r.ms)).map((r) => r.ms)
  }
}

export function newsTotals(rows) {
  const sum = { recording: 'MBC' }
  for (const row of rows)
    for (const [key, value] of Object.entries(row))
      if (Number.isSafeInteger(value)) sum[key] = (sum[key] ?? 0) + value
  return sum
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { recordedClips } = await import('../public/recorded-clips.mjs')
  const rows = recordedClips
    .filter((c) => c.analysis.pitchChecks && c.sourceType !== 'mbcTime')
    .map(checkNews)
  if (rows.length !== 11 || rows.some((r, i) => r.recording !== 'MBC' + (i + 1)))
    throw Error('국내 중계 실측 예시 11개가 순서대로 필요합니다.')
  console.log(
    JSON.stringify(
      {
        rows,
        all: newsTotals(rows),
        october: newsTotals(rows.slice(6, 9)),
        extraClips: newsTotals(rows.slice(9))
      },
      null,
      2
    )
  )
}
