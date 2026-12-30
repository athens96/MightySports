import { eventNames, states, timeLabel } from './record.mjs'
import { scoreLayouts } from './auto-board.mjs'
import { describeAction, validateVision } from './observations.mjs'
import { normalizeLineup, validGraphics } from './lineup.mjs'
import { latest, indexReport } from './time-index.mjs'
import { readPlans } from './dugout.mjs'
import { validatePitchChecks } from './pitch-checks.mjs'

import {
  manualPlay,
  ongoing,
  outcomes,
  integer,
  timestamp,
  text,
  validInning,
  stealText
} from './scoring.mjs'
import { withScorecard } from './game.mjs'
import { plateTargets, referenceBox } from './links.mjs'
export { manualPlay, outcomes, playerStats } from './scoring.mjs'

const pair = (a) => Array.isArray(a) && a.length === 2 && a.every((v) => integer(v, 0, 99))

export function stamp(ms) {
  return timeLabel(ms) + '.' + String(ms % 1000).padStart(3, '0')
}

export const halfLabel = (e) => (e.inning ? e.inning + '회' + (e.half ?? '') : '회 미확인')

// Changes are recorded at the source time the reviewer had reached, even
// when the original pitch was much earlier. Multiple edits can share a clock.
export function revisePlay(analysis, previous, next, at) {
  const plays = analysis.plays
  if (previous && !plays.includes(previous))
    throw new Error('이미 변경된 기록입니다. 타석을 다시 선택하세요.')
  if (!previous && !next) throw new Error('기록을 확인하세요.')
  if (
    next &&
    plays.some(
      (p) =>
        p !== previous &&
        p.ms === next.ms &&
        ((!ongoing(next.code) && !ongoing(p.code)) ||
          (p.code === next.code && p.batter === next.batter && p.side === next.side))
    )
  ) {
    throw new Error('같은 시각의 기록이 있습니다. ‘기록 수정’을 이용하세요.')
  }
  if (!analysis.revisions) {
    const known = plays.reduce((v, p) => Math.max(v, p.ms), Math.max(0, at))
    analysis.revisions = plays.map((play) => ({ known, previous: null, play }))
  }
  const known = Math.max(0, at, next?.ms ?? 0, previous?.ms ?? 0, analysis.revisions.at(-1)?.known ?? 0)
  analysis.revisions.push({ known, previous: previous ?? null, play: next ?? null })
  analysis.plays = plays.filter((p) => p !== previous)
  if (next) analysis.plays.push(next)
  analysis.plays.sort((a, b) => a.ms - b.ms)
}

const savedPlay = (p) => manualPlay({ ...p, runners: p.scorers.join(',') }, p.ms)

function checkRevisions(items, plays) {
  const fail = () => new Error('수정 이력과 현재 타석이 일치하지 않습니다.')
  if (!Array.isArray(items) || items.length > 20000) throw fail()
  const active = new Map()
  let time = 0
  const revisions = items.map((r) => {
    if (!timestamp(r?.known) || r.known < time || (!r.previous && !r.play)) throw fail()
    const previous = r.previous ? savedPlay(r.previous) : null
    const play = r.play ? savedPlay(r.play) : null
    time = r.known
    if (time < (previous?.ms ?? 0) || time < (play?.ms ?? 0)) throw fail()
    if (previous && !active.delete(JSON.stringify(previous))) throw fail()
    if (play) {
      const key = JSON.stringify(play)
      if (active.has(key)) throw fail()
      active.set(key, play)
    }
    return { known: time, previous, play }
  })
  if (active.size !== plays.length || !plays.every((p) => active.delete(JSON.stringify(p)))) throw fail()
  return revisions
}

// A confirmed score belongs to the first time the verifier knew it, not the first candidate frame.
export function videoFlow(report) {
  const items = []
  function boardAt(ms) {
    const span = latest(report.spans, 'start', ms)
    if (span?.kind !== 'active' || ms > span.end) return
    const e = report.events[span.event]
    if (e && e.confirmed <= ms) return { score: [e.away, e.home], inning: e.inning }
  }
  for (const [i, e] of report.events.entries()) {
    const prev = report.events[i - 1]
    const changed = prev && (e.away !== prev.away || e.home !== prev.home)
    const delta =
      changed && e.type === 'score'
        ? e.away !== prev.away
          ? '원정 +' + (e.away - prev.away)
          : '홈 +' + (e.home - prev.home)
        : ''
    items.push({
      ms: e.confirmed,
      kind: changed ? 'change' : 'board',
      inning: e.inning,
      label: '점수판',
      title: eventNames[e.type],
      score: [e.away, e.home],
      detail: delta,
      note:
        '첫 관찰 ' +
        stamp(e.at) +
        ' · 반영 ' +
        stamp(e.confirmed) +
        (e.type === 'resync' ? ' · 공백 사이의 득점 과정은 미확인입니다.' : '')
    })
  }
  for (const c of report.counts) {
    const e = report.events[c.event]
    items.push({
      ms: c.confirmed,
      kind: 'count',
      label: '볼카운트',
      inning: e.inning,
      title: c.values[0] + '볼 · ' + c.values[1] + '스트라이크 · ' + c.values[2] + '아웃',
      score: [e.away, e.home],
      note: '표시등에서 확인된 카운트입니다.'
    })
  }
  const actionIndex = new Map()
  for (const e of report.analysis?.vision?.events ?? []) {
    items.push({ ...boardAt(e.ms), ...describeAction(e, report, actionIndex) })
    actionIndex.set(e.id, e)
  }
  for (const span of report.spans) {
    if (['active', 'pending', 'visual'].includes(span.kind)) continue
    items.push({
      ms: span.start,
      kind: 'gap',
      label: '제외',
      title: states[span.kind],
      detail: stamp(span.start) + ' ~ ' + stamp(span.end),
      note: '이 구간의 점수와 카운트는 미확인입니다.'
    })
  }
  for (const play of report.analysis?.plays ?? []) {
    const { ms, side, inning, batter, slot, no, pitcher, pitcherNo, code, rbi, scorers, note } = play
    items.push({
      ...boardAt(ms),
      ms,
      inning,
      half: side === 'away' ? '초' : '말',
      kind: 'manual',
      label: '직접 기록',
      play,
      title: [slot && slot + '번', batter, no && '#' + no, outcomes[code]].filter(Boolean).join(' '),
      detail: [
        pitcher && '투수 ' + pitcher + (pitcherNo ? ' #' + pitcherNo : ''),
        stealText(play),
        scorers.length && '득점 ' + scorers.join(' · '),
        rbi != null && rbi + '타점'
      ]
        .filter(Boolean)
        .join(' / '),
      note
    })
  }
  for (const [trackIndex, track] of (report.analysis?.tracks ?? []).entries()) {
    const { points, kind, label, stopReason } = track
    const ms = points[0].ms
    const target = kind === 'ball' ? '공' : '선수'
    items.push({
      ...boardAt(ms),
      ms,
      trackIndex,
      kind: 'motion',
      label: '움직임',
      title: target + ' 추적' + (label ? ' · ' + label : ''),
      detail: stamp(ms) + ' ~ ' + stamp(points.at(-1).ms) + ' · ' + points.length + '개 위치',
      note: stopReason ? '추적 중지 · ' + stopReason : '영상에서 선택한 대상의 화면 좌표입니다.'
    })
  }
  return items.sort((a, b) => a.ms - b.ms)
}

const baseState = (s) => {
  const runners = s.bases.flatMap((name, i) => (name ? [i + 1 + '루 ' + name] : []))
  return s.outs === 3
    ? '3아웃'
    : (s.outs ? s.outs + '사' : '무사') + ' ' + (runners.join(' · ') || '주자 없음')
}

const pitchText = (p) => [p.type, p.kmh && p.kmh + 'km/h', p.result].filter(Boolean).join(' ')

export function referenceFlow(data) {
  return data.events.map((e) => ({
    label: e.mbc ? '기록 + MBC 일부' : '타석 기록',
    kind: 'reference',
    inning: e.inning,
    half: e.half,
    seq: e.seq,
    score: e.after.score,
    scored: e.scorers.length > 0,
    title: e.slot + '번 ' + e.batter + ' · ' + e.outcome,
    detail:
      '투수 ' +
      e.pitcher +
      ' · ' +
      e.pa +
      '번째 타석' +
      (e.completedPA ? '' : ' 진행 중') +
      '\n' +
      baseState(e.before) +
      ' → ' +
      baseState(e.after) +
      (e.scorers.length
        ? '\n득점 ' + e.scorers.join(' · ') + ' / ' + (e.rbi == null ? '타점 미확인' : e.rbi + '타점')
        : '') +
      (e.pitches?.length
        ? '\n투구 ' + e.pitches.length + '개 · ' + e.pitches.map(pitchText).join(' → ')
        : ''),
    note: e.note,
    mbc: e.mbc
  }))
}

export function referenceTracks(data) {
  const s = data.samples
  if (!s) return []
  return ['fielding', 'pitch'].flatMap((key) => {
    const t = s[key]
    if (!t?.points?.length) return []
    return [
      {
        kind: key,
        width: s.width,
        height: s.height,
        reference: true,
        points: t.points.map(([frame, ms, x, y, hx, hy]) => ({ frame, ms, x, y, hx, hy }))
      }
    ]
  })
}

// Compare exact changes in chronological order. A gap, initial score or correction
// is evidence of a state only. It must not validate an unobserved play.
export function compareReference(observed, reference, recording) {
  const { game, events } = reference
  const targets = events
    .filter((e) => e.scorers.length)
    .map((e) => ({
      seq: e.seq,
      inning: e.inning,
      half: e.half,
      batter: e.batter,
      outcome: e.outcome,
      scorers: e.scorers,
      before: { score: e.before.score },
      after: { score: e.after.score }
    }))
  const box = referenceBox(reference)
  return {
    game,
    basis: 'score_changes',
    targets,
    plateTargets: plateTargets(reference),
    ...(box ? { box } : {}),
    rows: alignScores(observed, reference, recording)
  }
}

// Some operators increment the score separately for runners crossing home.
// Compare those updates as one play only during a continuous, named turn.
// The original events, time of each increase and timeline remain untouched.
function steppedScore(events, start, target, recording) {
  if (!recording?.graphics?.length || !target || target.scorers.length < 2) return
  const before = events[start - 1],
    first = events[start]
  const side = target.half === '초' ? 'away' : 'home'
  const other = side === 'home' ? 'away' : 'home'
  const goal = before[side] + target.scorers.length
  if (first[side] >= goal || before.away !== target.before.score[0] || before.home !== target.before.score[1])
    return
  const idx = indexReport(recording)
  const steps = []
  let count
  for (let i = start; i < events.length; i++) {
    const e = events[i]
    if (
      e.type !== 'score' ||
      e.inning !== target.inning ||
      e[other] !== before[other] ||
      e[side] <= events[i - 1][side] ||
      e[side] > goal ||
      e.confirmed - first.confirmed > 5000
    )
      return
    const reading = idx.at(e.confirmed)
    if (
      reading.batter !== target.batter ||
      reading.side !== side ||
      !reading.counts ||
      reading.score?.[0] !== e.away ||
      reading.score?.[1] !== e.home ||
      (count && count !== reading.counts.join())
    )
      return
    count = reading.counts.join()
    steps.push({ time: e.confirmed, score: [e.away, e.home] })
    if (e[side] === goal) {
      if (
        idx.breaks.some((s) => s.start < e.confirmed && s.end > first.at) ||
        recording.analysis?.vision?.events?.some(
          (p) => p.kind === 'pitch' && p.ms >= first.at && p.ms <= e.confirmed
        )
      )
        return
      return steps
    }
  }
}

export function alignScores(observed, reference, recording) {
  const targets = reference.events.filter((e) => e.scorers.length)
  let next = 0
  const rows = []
  for (let index = 1; index < observed.length; index++) {
    const prev = observed[index - 1]
    const current = observed[index]
    if (prev.away === current.away && prev.home === current.home) continue
    const steps = steppedScore(observed, index, targets[next], recording)
    if (steps) index += steps.length - 1
    const now = observed[index]
    const score = [now.away, now.home]
    const i = targets.findIndex(
      (e, j) => j >= next && e.after.score[0] === now.away && e.after.score[1] === now.home
    )
    const base = { time: now.confirmed, score, inning: now.inning, ...(steps ? { steps } : {}) }
    if (i < 0) {
      rows.push({ ...base, result: 'unmatched' })
      continue
    }
    for (; next < i; next++) rows.push({ expected: targets[next].seq, result: 'missing' })
    const e = targets[i]
    const exact = e.before.score[0] === prev.away && e.before.score[1] === prev.home && now.type === 'score'
    const result =
      now.inning != null && now.inning !== e.inning
        ? 'mismatch'
        : !exact
          ? 'gap'
          : now.inning == null
            ? 'scoreOnly'
            : 'match'
    rows.push({ ...base, expected: e.seq, result })
    next++
  }
  for (const e of targets.slice(next)) rows.push({ expected: e.seq, result: 'missing' })
  return rows
}

export function blockedAt(spans, ms) {
  const span = latest(spans, 'start', ms)
  return span && (span.end == null || ms <= span.end) && !['active', 'visual'].includes(span.kind)
    ? states[span.kind]
    : null
}

function validPoint(p, width, height) {
  return (
    timestamp(p.ms) &&
    Number.isFinite(p.x) &&
    p.x >= 0 &&
    p.x < width &&
    Number.isFinite(p.y) &&
    p.y >= 0 &&
    p.y < height
  )
}

function validGame(game) {
  if (!text(game?.away) || !text(game.home) || !pair(game.score) || game.away === game.home) return false
  if (
    game.notes != null &&
    (!Array.isArray(game.notes) || game.notes.length > 30 || !game.notes.every((n) => text(n, 500)))
  )
    return false
  const [a, h] = game.score
  const winner = a === h ? null : a > h ? game.away : game.home
  if (game.winner != null && game.winner !== winner) return false
  const innings = game.innings
  if (innings == null) return true
  return (
    Array.isArray(innings) &&
    innings.length === 2 &&
    innings.every(
      (line, side) =>
        Array.isArray(line) &&
        validInning(line.length) &&
        line.length === innings[0].length &&
        line.every((n, i) => integer(n, 0, 99) || (side === 1 && i === line.length - 1 && n === null)) &&
        line.reduce((sum, n) => sum + n, 0) === game.score[side]
    )
  )
}

function validPlay(e, prev) {
  if (
    !integer(e?.seq, 1, Number.MAX_SAFE_INTEGER) ||
    !validInning(e.inning) ||
    !['초', '말'].includes(e.half) ||
    !text(e.batter) ||
    !text(e.outcome) ||
    !pair(e.before?.score) ||
    !pair(e.after?.score) ||
    !Array.isArray(e.scorers) ||
    e.scorers.length > 4 ||
    !e.scorers.every((s) => text(s, 32))
  )
    return false
  const side = e.half === '초' ? 0 : 1
  return (
    e.after.score[side] - e.before.score[side] === e.scorers.length &&
    e.after.score[1 - side] === e.before.score[1 - side] &&
    (!prev || (e.seq > prev.seq && e.before.score.join() === prev.after.score.join()))
  )
}

const validPitches = (pitches) =>
  Array.isArray(pitches) &&
  pitches.length <= 100 &&
  pitches.every(
    (p) =>
      text(p?.result, 20) &&
      integer(p.balls, 0, 3) &&
      integer(p.strikes, 0, 2) &&
      (p.type === undefined || text(p.type, 20)) &&
      (p.kmh === undefined || integer(p.kmh, 0, 200))
  )

const validSource = (s) =>
  [s?.title, s?.license, s?.changes].every((v) => text(v)) &&
  [s.url, s.licenseUrl].every((v) => text(v, 300) && v.startsWith('https://'))

function validateReference(d) {
  const { game, events, batters, pitchers, samples } = d
  const validTeam = (p) => [game.away, game.home].includes(p.team) && text(p.name, 32)
  const state = (s) =>
    pair(s?.score) &&
    integer(s.outs, 0, 3) &&
    Array.isArray(s.bases) &&
    s.bases.length === 3 &&
    s.bases.every((n) => n === null || text(n, 32))
  if (
    !validGame(game) ||
    (d.source !== undefined && !validSource(d.source)) ||
    !Array.isArray(batters) ||
    !batters.every(validTeam) ||
    !Array.isArray(pitchers) ||
    !pitchers.every(validTeam) ||
    !Array.isArray(events) ||
    !events.length ||
    !events.every((e, i) => {
      return (
        validPlay(e, events[i - 1]) &&
        e.seq === i + 1 &&
        integer(e.pa, 1, events.length) &&
        text(e.pitcher) &&
        integer(e.slot, 1, 9) &&
        state(e.before) &&
        state(e.after) &&
        e.team === (e.half === '초' ? game.away : game.home) &&
        (e.rbi === null || integer(e.rbi, 0, e.scorers.length)) &&
        (e.pitches === undefined || validPitches(e.pitches)) &&
        typeof e.completedPA === 'boolean' &&
        (!e.mbc ||
          (Number.isFinite(e.mbc.start) &&
            e.mbc.start >= 0 &&
            Number.isFinite(e.mbc.end) &&
            e.mbc.end > e.mbc.start))
      )
    }) ||
    events.at(-1).after.score.join() !== game.score.join()
  ) {
    throw new Error('경기 참고 기록의 타석과 점수 흐름을 확인하세요.')
  }
  if (samples) {
    for (const track of referenceTracks(d)) {
      if (
        !integer(track.width, 1, 16384) ||
        !integer(track.height, 1, 16384) ||
        track.points.length > 4096 ||
        !track.points.every(
          (p, i) =>
            validPoint(p, track.width, track.height) &&
            (!i || p.ms > track.points[i - 1].ms) &&
            ((p.hx == null && p.hy == null) ||
              validPoint({ x: p.hx, y: p.hy, ms: p.ms }, track.width, track.height))
        )
      ) {
        throw new Error('참고 경기의 추적 좌표를 확인하세요.')
      }
    }
  }
  return d
}

// The long example is data, decoded on demand. Parse each version afresh so
// a review or rejection in one copy never changes the other copy.
export async function readMeasurement(payload, reviewed) {
  if (!payload || typeof DecompressionStream === 'undefined')
    throw new Error('전체 경기 자료를 열 수 없습니다. 압축 해제를 지원하는 브라우저에서 다시 시도하세요.')
  const zipped = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0))
  const stream = new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))
  const { raw, revisions, stem } = await new Response(stream).json()
  raw.sourceType = (stem === 'marineros' ? 'marineros' : 'lmbp') + (reviewed ? 'Reviewed' : 'Auto')
  raw.example = true
  if (reviewed) {
    raw.analysis.revisions = revisions
    raw.analysis.plays = revisions.map((x) => x.play).sort((a, b) => a.ms - b.ms)
  }
  return parseArchive(JSON.stringify(raw))
}

export function parseArchive(json) {
  const d = JSON.parse(json)
  if (d?.game) return validateReference(d)
  const bad = () => new Error('검증기에서 저장한 기록 또는 타석별 분석 JSON이 필요합니다.')
  if (
    !timestamp(d?.sourceMs) ||
    (d.endConfirmedByUser != null && typeof d.endConfirmedByUser !== 'boolean') ||
    !integer(d.activeMs, 0, d.sourceMs) ||
    ![d.events, d.counts, d.spans].every(Array.isArray)
  )
    throw bad()
  const ordered = (items, key, check) =>
    items.every((item, i) => item && integer(item[key], i ? items[i - 1][key] : 0, d.sourceMs) && check(item))
  if (
    !ordered(
      d.events,
      'confirmed',
      (e) =>
        pair([e.away, e.home]) &&
        (e.elapsedMs == null || timestamp(e.elapsedMs)) &&
        (e.inning == null || validInning(e.inning)) &&
        integer(e.at, 0, e.confirmed) &&
        Object.hasOwn(eventNames, e.type)
    ) ||
    !ordered(
      d.counts,
      'confirmed',
      (c) =>
        integer(c.event, 0, d.events.length - 1) &&
        Array.isArray(c.values) &&
        c.values.length === 3 &&
        c.values.every((v, i) => integer(v, 0, [3, 2, 2][i]))
    ) ||
    !ordered(d.spans, 'start', (s) => Object.hasOwn(states, s.kind) && integer(s.end, s.start, d.sourceMs))
  )
    throw bad()
  const { plays = [], tracks = [] } = d.analysis || {}
  if (d.analysis?.pitchChecks !== undefined)
    d.analysis.pitchChecks = validatePitchChecks(d.analysis.pitchChecks)
  if (d.recording !== undefined) {
    const { durationMs, width, height } = d.recording ?? {}
    if (
      !timestamp(durationMs) ||
      !durationMs ||
      ((width != null || height != null) && (!integer(width, 1, 65536) || !integer(height, 1, 65536)))
    )
      throw bad()
    d.recording = width ? { durationMs, width, height } : { durationMs }
  }
  if (d.graphics !== undefined && !validGraphics(d.graphics, d.sourceMs)) throw bad()
  if (d.analysis?.lineup !== undefined) d.analysis.lineup = normalizeLineup(d.analysis.lineup)
  if (d.analysis?.vision != null && !validateVision(d.analysis.vision)) throw bad()
  if (d.analysis?.vision?.events?.some((e) => e.pitcherTail?.at(-1)?.ms > d.sourceMs)) throw bad()
  if (d.analysis?.vision?.banners?.some((b) => b.confirmed > d.sourceMs)) throw bad()
  const scan = d.analysis?.boardScan
  if (scan !== undefined) {
    if (
      !scan ||
      typeof scan !== 'object' ||
      Array.isArray(scan) ||
      (scan.layout === null
        ? scan.at !== undefined
        : typeof scan.layout !== 'string' ||
          !Object.hasOwn(scoreLayouts, scan.layout) ||
          !integer(scan.at, 0, d.sourceMs))
    )
      throw bad()
    d.analysis.boardScan = scan.layout === null ? { layout: null } : { layout: scan.layout, at: scan.at }
  }
  if (
    !Array.isArray(plays) ||
    !Array.isArray(tracks) ||
    !tracks.every(
      (t) =>
        ['ball', 'player'].includes(t.kind) &&
        (t.label == null || t.label === '' || text(t.label, 40)) &&
        (t.stopReason == null || t.stopReason === '' || text(t.stopReason)) &&
        integer(t.width, 1, 16384) &&
        integer(t.height, 1, 16384) &&
        Array.isArray(t.points) &&
        t.points.length > 1 &&
        t.points.length <= 121 &&
        t.points.every((p, i) => validPoint(p, t.width, t.height) && (!i || p.ms > t.points[i - 1].ms))
    )
  )
    throw bad()
  d.analysis = {
    ...d.analysis,
    tracks,
    plays: plays.map(savedPlay)
  }
  if (d.analysis.plans !== undefined) d.analysis.plans = readPlans(d.analysis.plans)
  if (d.analysis.revisions !== undefined)
    d.analysis.revisions = checkRevisions(d.analysis.revisions, d.analysis.plays)
  const saved = d.analysis.comparison
  if (saved?.targets != null) {
    const ts = saved.targets
    if (
      saved.basis !== 'score_changes' ||
      !validGame(saved.game) ||
      !Array.isArray(ts) ||
      !ts.every((e, i) => validPlay(e, ts[i - 1]) && e.scorers.length) ||
      (ts.at(-1)?.after.score ?? [0, 0]).join() !== saved.game.score.join()
    )
      throw bad()
    // Always recompute matches from the two independent sequences.
    saved.rows = alignScores(d.events, { events: ts }, d)
    if (saved.plateTargets != null) {
      validateReference({ game: saved.game, events: saved.plateTargets, batters: [], pitchers: [] })
      if (
        !saved.plateTargets.every(
          (e) =>
            typeof e.code === 'string' &&
            (!e.code || Object.hasOwn(outcomes, e.code)) &&
            typeof e.no === 'string' &&
            /^\d{0,3}$/.test(e.no) &&
            (e.pitcherNo == null || (typeof e.pitcherNo === 'string' && /^\d{0,3}$/.test(e.pitcherNo)))
        )
      )
        throw bad()
    }
  }
  if (saved?.plateTargets !== undefined && saved?.targets == null) throw bad()
  if (saved?.box != null) {
    if (!saved.plateTargets?.length) throw bad()
    const box = referenceBox({ game: saved.game, batters: saved.box.batters, pitchers: saved.box.pitchers })
    if (!box) throw new Error('참고 경기의 팀과 선수별 합계를 확인하세요.')
    saved.box = box
  }
  d.teams = {
    away: text(d.teams?.away) ? d.teams.away : '원정팀',
    home: text(d.teams?.home) ? d.teams.home : '홈팀'
  }
  return withScorecard(d)
}
