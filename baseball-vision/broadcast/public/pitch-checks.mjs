import { validName } from './lineup.mjs'
import { timestamp } from './scoring.mjs'
import { upper, indexReport } from './time-index.mjs'
import { parseTime } from './record.mjs'
import { lossSummary } from './frame-intake.mjs'

export const markNames = {
  pitch: '투구',
  repeat: '반복',
  advert: '광고',
  warmup: '연습 투구',
  noPitch: '투구 중단'
}
export const checkLabels = {
  found: '투구 일치',
  miss: '투구 누락',
  duplicate: '투구 중복',
  extra: '추가 검출',
  false: '잘못 집계',
  clear: '투구 집계 안 함',
  pending: '미수집'
}
const windowMs = 500

// A release mark tests whether a pitch was found. A center mark tests one
// specific frame of that pitch. Never use an adjacent or interpolated point.
function validateCenters(values, marks) {
  const labels = new Set(marks.filter((m) => m.kind === 'pitch').map((m) => m.ms))
  if (!Array.isArray(values) || values.length > 4096)
    throw new Error('공 위치 기준은 4096개까지 입력할 수 있습니다.')
  return values.map((p, i) => {
    if (
      !labels.has(p?.pitchMs) ||
      !timestamp(p.ms) ||
      Math.abs(p.ms - p.pitchMs) > 1500 ||
      (i > 0 && p.ms <= values[i - 1].ms) ||
      !Number.isInteger(p.x) ||
      !Number.isInteger(p.y) ||
      p.x < 0 ||
      p.x >= 960 ||
      p.y < 0 ||
      p.y >= 540
    )
      throw new Error(
        '투구 기준 시각, 프레임 시각(투구 전후 1.5초), 가로 0~959, 세로 0~539를 확인하세요. 프레임 시각은 중복될 수 없습니다.'
      )
    return { pitchMs: p.pitchMs, ms: p.ms, x: p.x, y: p.y }
  })
}

export function validatePitchChecks(check) {
  const { fromMs, toMs, marks } = check ?? {}
  if (
    !Array.isArray(marks) ||
    !marks.length ||
    marks.length > 4096 ||
    !((fromMs === null && toMs === null) || (timestamp(fromMs) && timestamp(toMs) && fromMs < toMs))
  )
    throw new Error(
      '투구 기준 시각을 1~4096개 입력하세요. 검증 구간은 시작과 끝을 모두 입력하거나 둘 다 비우세요.'
    )
  let last = -1
  const valid = {
    fromMs,
    toMs,
    marks: marks.map(({ ms, kind, batter = '' }) => {
      if (
        !timestamp(ms) ||
        ms <= last ||
        (fromMs != null && (ms < fromMs || ms > toMs)) ||
        typeof kind !== 'string' ||
        !Object.hasOwn(markNames, kind) ||
        (batter !== '' && (kind !== 'pitch' || !validName(batter)))
      )
        throw new Error('투구 기준 시각이 겹치거나 검증 구간을 벗어났습니다. 구분과 타자명도 확인하세요.')
      last = ms
      return { ms, kind, batter }
    })
  }
  if (check.centers !== undefined) valid.centers = validateCenters(check.centers, valid.marks)
  return valid
}

export function parsePitchChecks(text, from = '', to = '', coordinates = '') {
  const marks = []
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const parts = line.split(',').map((s) => s.trim())
    const [time, label = '투구', batter = ''] = parts
    const ms = parseTime(time)
    const kind = Object.keys(markNames).find((k) => markNames[k] === label || k === label)
    if (ms == null || !kind || parts.length > 3 || (batter && (!validName(batter) || kind !== 'pitch')))
      throw new Error(i + 1 + '행의 시각과 구분을 확인하세요. 예) 01:23.456,투구,한이준')
    marks.push({ ms, kind, batter })
  }
  const bound = (s) => (s.trim() ? (parseTime(s.trim()) ?? NaN) : null)
  const centers = []
  for (const [i, line] of coordinates.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    const parts = line.split(',').map((s) => s.trim())
    if (parts.length !== 4 || !parts.slice(2).every((v) => /^\d+$/.test(v)))
      throw new Error('공 위치 ' + (i + 1) + '행 형식을 확인하세요. 예) 4.033,4.100,502,218')
    centers.push({
      pitchMs: parseTime(parts[0]),
      ms: parseTime(parts[1]),
      x: Number(parts[2]),
      y: Number(parts[3])
    })
  }
  return validatePitchChecks({
    fromMs: bound(from),
    toMs: bound(to),
    ...(centers.length ? { centers: centers.sort((a, b) => a.ms - b.ms) } : {}),
    marks: marks.sort((a, b) => a.ms - b.ms)
  })
}

function compareCenters(centers, pitches, comparison, until) {
  const byId = new Map(pitches.map((p) => [p.id, p]))
  const found = new Map(
    comparison.rows.filter((r) => r.status === 'found').map((r) => [r.ms, byId.get(r.pitchId)])
  )
  const limit = 5
  const rows = centers.map((mark) => {
    const { pitchMs, ms, x, y } = mark
    const e = found.get(pitchMs)
    const sample = e?.ball.find((p) => p.ms === ms)
    if (!sample)
      return { ...mark, pitchId: e?.id, status: ms > until ? 'pending' : e ? 'missing' : 'noPitch' }
    const error = Math.hypot(sample.x - x, sample.y - y)
    return {
      ...mark,
      pitchId: e.id,
      actual: [sample.x, sample.y],
      error,
      status: error <= limit ? 'aligned' : 'offset'
    }
  })
  const errors = rows.filter((p) => p.actual).map((p) => p.error)
  const expected = rows.filter((p) => p.status !== 'pending').length
  return {
    rows,
    limit,
    expected,
    measured: errors.length,
    aligned: errors.filter((x) => x <= limit).length,
    mean: errors.length ? errors.reduce((s, x) => s + x, 0) / errors.length : null,
    max: errors.length ? Math.max(...errors) : null
  }
}

// Assign a detection only to the nearest marked instant within half a second.
// If a burst hits that mark repeatedly, only the closest is a match.
// Unmarked pitches are scored only when a fully annotated window is supplied.
function assess(check, candidates, until, details) {
  const { marks, fromMs, toMs } = check
  const buckets = marks.map(() => [])
  const rows = []
  const counts = {
    expected: 0,
    found: 0,
    missed: 0,
    extra: 0,
    duplicated: 0,
    wrong: 0,
    withBall: 0,
    batterMatch: 0,
    batterWrong: 0,
    batterUnknown: 0,
    pending: 0
  }
  function detection(e) {
    const prior = details.get(e.id)
    return {
      pitchId: e.id,
      observed: e.ms,
      ballPoints: e.ball.length,
      delayMs: e.confirmed - e.ms,
      observedBatter: prior?.batter ?? ''
    }
  }
  for (const e of candidates) {
    if (fromMs != null && (e.ms < fromMs || e.ms > toMs)) continue
    const i = upper(marks, 'ms', e.ms)
    const prev = e.ms - (marks[i - 1]?.ms ?? -Infinity),
      next = (marks[i]?.ms ?? Infinity) - e.ms
    if (Math.min(prev, next) <= windowMs) buckets[prev <= next ? i - 1 : i].push(e)
    else if (fromMs != null) {
      counts.extra++
      rows.push({ ms: e.ms, status: 'extra', ...detection(e) })
    }
  }
  for (const [i, m] of marks.entries()) {
    const list = buckets[i].sort((a, b) => Math.abs(a.ms - m.ms) - Math.abs(b.ms - m.ms))
    const main = list[0]
    let status
    if (!main && m.ms > until) {
      status = 'pending'
      counts.pending++
    } else if (m.kind === 'pitch') {
      counts.expected++
      status = main ? 'found' : 'miss'
      if (main) {
        counts.found++
        if (main.ball.length) counts.withBall++
        if (m.batter) {
          const actual = details.get(main.id)?.batter
          if (!actual) counts.batterUnknown++
          else if (actual === m.batter) counts.batterMatch++
          else counts.batterWrong++
        }
      } else counts.missed++
    } else {
      status = main ? 'false' : 'clear'
      if (main) counts.wrong++
    }
    rows.push({ ...m, status, ...(main ? { ...detection(main), offsetMs: main.ms - m.ms } : {}) })
    for (const e of list.slice(1)) {
      counts.duplicated++
      rows.push({ ...m, status: 'duplicate', ...detection(e), offsetMs: e.ms - m.ms })
    }
  }
  rows.sort((a, b) => a.ms - b.ms)
  return { counts, rows }
}

function latency(items) {
  const delays = items.filter((d) => d >= 0 && Number.isFinite(d)).sort((a, b) => a - b)
  if (!delays.length) return null
  return {
    n: delays.length,
    p50: delays[Math.ceil(delays.length * 0.5) - 1],
    p95: delays[Math.ceil(delays.length * 0.95) - 1]
  }
}
// Coverage of the two displayed names. A name inferred only from a
// number, batting order or reviewed play is not a reading of the panel.
export function matchupTiming(p) {
  if (p.prior.side && p.prior.batter && p.prior.pitcher) return 'direct'
  if (p.linked?.side && p.linked.batter && p.linked.pitcher) return 'linked'
  return 'missing'
}
export function pitchQuality(d, game) {
  const raw = (d.analysis?.vision?.events ?? []).filter((e) => e.kind === 'pitch')
  const pitches = game.groups.flatMap((g) => g.pitches)
  const valid = pitches.map((p) => p.actions[0])
  const firstSignals = valid.flatMap((e) => (e.initial ? [e.initial] : []))
  const matchups = { direct: 0, linked: 0, missing: 0 }
  const waits = []
  for (const p of pitches) {
    const stage = matchupTiming(p)
    matchups[stage]++
    if (stage === 'linked') waits.push(p.linked.known - p.ms)
  }
  if (waits.length) matchups.delay = { ...latency(waits), max: waits.reduce((a, b) => Math.max(a, b)) }
  const summary = {
    ...(d.analysis?.vision?.losses?.length ? { losses: lossSummary(d.analysis.vision.losses, valid) } : {}),
    detected: raw.length,
    ...(raw.some((e) => e.preview)
      ? { previews: raw.filter((e) => e.preview).map((e) => ({ early: e.id, at: e.ms, ...e.preview })) }
      : {}),
    retained: valid.length,
    withBall: valid.filter((e) => e.ball.length).length,
    withPlatePlayers: valid.filter(
      (e) => e.ball.length && e.player.length && e.platePlayers?.batter && e.platePlayers.catcher
    ).length,
    withBatter: pitches.filter((p) => p.prior.batter).length,
    matchups,
    linkedBatter: pitches.filter((p) => p.linked?.missing.includes('batter')).length,
    linkedPitcher: pitches.filter((p) => p.linked?.missing.includes('pitcher')).length,
    pitchDelay: latency(valid.map((e) => e.confirmed - e.ms)),
    ...(firstSignals.length ? { initialDelay: latency(firstSignals.map((e) => e.confirmed - e.ms)) } : {}),
    scoreDelay: latency(d.events.map((e) => e.confirmed - e.at))
  }
  const timed = (items, targetMs) => {
    const times = items.map((e) => e.elapsedMs).filter(Number.isFinite)
    return times.length
      ? {
          ...latency(times),
          targetMs,
          over: times.filter((t) => t > targetMs).length
        }
      : null
  }
  const pitch = timed(valid, 2000),
    initial = timed(firstSignals, 2000),
    score = timed(d.events, 3000)
  if (game.countSteps?.length) {
    const steps = game.countSteps
    const unmatched = steps.filter((c) => c.pitchId == null)
    const matched = steps.length - unmatched.length
    summary.countAudit = { total: steps.length, matched, unmatched, other: valid.length - matched }
  }
  if (pitch || initial || score) summary.elapsed = { pitch, score, ...(initial ? { initial } : {}) }
  const check = d.analysis?.pitchChecks
  if (!check) return summary
  // Reviewing a detection must not erase its original name comparison.
  const idx = indexReport(d)
  const details = new Map(raw.map((e) => [e.id, idx.at(e.ms)]))
  const original = assess(check, raw, d.sourceMs, details)
  const reviewed = assess(check, valid, d.sourceMs, details)
  const linked = new Map(details)
  for (const p of pitches) if (p.linked) linked.set(p.id, p.linked)
  return {
    ...summary,
    comparison: {
      windowMs,
      completeWindow: check.fromMs !== null,
      original: original.counts,
      reviewed: reviewed.counts,
      ...(check.centers?.length
        ? { centers: compareCenters(check.centers, valid, reviewed, d.sourceMs) }
        : {}),
      ...(summary.linkedBatter ? { withLinks: assess(check, valid, d.sourceMs, linked).counts } : {}),
      rows: reviewed.rows
    }
  }
}

export function checkText(c) {
  const miss = c.missed ? ' · 누락 ' + c.missed : ''
  const incorrect = c.extra + c.duplicated + c.wrong
  return (
    '일치 ' +
    c.found +
    '/' +
    c.expected +
    '구 · 일치 중 공 경로 ' +
    c.withBall +
    '구' +
    miss +
    ' · 추가·중복·오탐 ' +
    incorrect +
    '건' +
    (c.pending ? ' · 미수집 ' + c.pending + '건' : '')
  )
}
