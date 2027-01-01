import { observationHTML } from './coverage.mjs'
import { poseSummary, validPose, poseCounts, modelName, touchLabel, usableContact } from './pose.mjs'
import { reviewedFrame, insideImage } from './ball.mjs'
import { checkLineup, directory, kickRoster, lineupName, usesKickRoster } from './lineup.mjs'

export const types = {
  goal: '골',
  shot: '슈팅',
  pass: '패스',
  turnover: '소유권 전환',
  assist: '도움',
  save: '선방',
  miss: '슈팅 빗나감',
  block: '수비 차단',
  disallowed: '골 무효',
  corner: '코너킥',
  free: '프리킥',
  penalty: '페널티킥',
  offside: '오프사이드',
  foul: '반칙',
  yellow: '경고',
  red: '퇴장',
  sub: '선수 교체',
  note: '메모',
  score: '점수 관측',
  check: '점수 검토'
}
export const states = {
  play: '경기 화면',
  off: '경기 외 화면',
  close: '근접 화면',
  skip: '수동 제외',
  gap: '중계 입력 공백',
  repeat: '반복 화면',
  black: '검은 화면',
  frozen: '정지 화면'
}
export const sources = { motion: '동작 추정', caption: '중계 자막', manual: '직접 기록' }
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export const pad = (n) => String(n).padStart(2, '0')
export function time(seconds, decimal = false) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–'
  const n = Math.floor(seconds)
  return (
    (n >= 3600 ? Math.floor(n / 3600) + ':' : '') +
    pad(Math.floor(n / 60) % 60) +
    ':' +
    pad(n % 60) +
    (decimal ? '.' + Math.floor((seconds - n) * 10 + 1e-7) : '')
  )
}
export function seconds(value) {
  const s = String(value).trim()
  if (!s || !/^(\d+:){0,2}\d+(?:\.\d+)?$/.test(s)) return NaN
  const fields = s.split(':').map(Number)
  if (fields.slice(1).some((x) => x >= 60)) return NaN
  return fields.reduce((n, x) => n * 60 + x, 0)
}
export function intervals(source, start = 0, end = Infinity) {
  const ranges = []
  for (const piece of source.split(/[\n,]+/)) {
    if (!piece.trim()) continue
    const pair = piece
      .trim()
      .split(/\s*[-~–—]\s*/)
      .map(seconds)
    if (
      pair.length !== 2 ||
      !pair.every(Number.isFinite) ||
      pair[0] < start ||
      pair[0] >= pair[1] ||
      pair[1] > end
    )
      throw Error('제외 구간을 분석 범위 안에서 00:30-01:10 형식으로 입력하세요.')
    ranges.push(pair)
  }
  const merged = []
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    if (merged.length && merged.at(-1)[1] >= range[0]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], range[1])
    else merged.push(range)
  }
  return merged
}
export const percent = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '–')
export function empty() {
  return { patches: [], hidden: [], players: {}, skip: [], swap: false, final: null }
}
// Optional, versioned by media time and team. These are coaching instructions,
// never observations or edits to the match event stream.
export const planKinds = {
  formation: {
    name: '포메이션 유지',
    metric: '허용 평균 위치 차이',
    unit: 'm',
    min: 1,
    max: 20,
    initial: 8,
    hint: '필드 선수 10명이 보일 때 팀의 관측 폭·길이에 맞춰 대형을 비교합니다. 공격 방향은 현재 화면을 기준으로 선택하세요.'
  },
  support: {
    name: '짧은 패스 지원',
    metric: '16m 안 동료',
    unit: '명',
    min: 1,
    max: 5,
    initial: 2,
    hint: '볼 소유자 주변에 짧게 받을 동료를 확보합니다.'
  },
  wide: {
    name: '측면 전개',
    metric: '최소 좌우 폭',
    unit: 'm',
    min: 18,
    max: 65,
    initial: 36,
    hint: '좌우 폭을 넓히고 바깥 1/3에서 공을 받습니다.'
  },
  oneTwo: {
    name: '원투패스',
    metric: '리턴 제한 시간',
    unit: '초',
    min: 1,
    max: 5,
    initial: 3,
    hint: '패스한 선수가 2m 이상 이동해 공을 돌려받습니다.'
  },
  switch: {
    name: '반대 측면 전환',
    metric: '최소 횡이동',
    unit: 'm',
    min: 23,
    max: 60,
    initial: 32,
    hint: '한쪽 측면에서 반대 측면으로 패스를 연결합니다.'
  },
  press: {
    name: '협력 압박',
    metric: '첫 수비수 거리 이내',
    unit: 'm',
    min: 1,
    max: 6,
    initial: 3,
    hint: '상대 볼 소유자에게 한 명이 붙고 다른 선수가 6m 안에서 돕습니다.'
  },
  compact: {
    name: '수비 간격 유지',
    metric: '최대 전후 길이',
    unit: 'm',
    min: 12,
    max: 55,
    initial: 30,
    hint: '상대 소유 때 화면에 보이는 필드 선수들의 앞뒤 간격을 좁힙니다.'
  },
  restart: {
    name: '프리킥 마무리',
    metric: '준비 후 슈팅 이내',
    unit: '초',
    min: 1,
    max: 8,
    initial: 4,
    hint: '정지한 공과 수비벽이 관측된 시점부터 슈팅까지를 확인합니다.'
  }
}
// Count outfield players from the defending goal. These are geometric
// references, not assertions about player roles or the starting line-up.
export const formationGuide = {
  '4-3-3': '네 명 뒤에 중원 세 명과 전방 세 명을 둡니다.',
  '4-4-2': '네 명씩 두 줄을 이루고 앞에 두 명을 둡니다.',
  '4-2-3-1': '중원 두 명 앞에 세 명이 서고 한 명이 가장 높이 섭니다.',
  '3-5-2': '후방 세 명에서 중원 다섯 명으로 폭을 넓힙니다.',
  '3-4-3': '후방과 전방에 세 명씩, 두 줄 사이에 네 명을 둡니다.',
  '5-3-2': '후방 다섯 명 앞에 중원 세 명과 전방 두 명을 둡니다.',
  '4-1-4-1': '포백 앞에 한 명, 그 앞에 네 명이 한 줄을 이룹니다.',
  '2-3-5': '피라미드 · 후방 두 명, 중원 세 명, 전방 다섯 명으로 폭을 넓힙니다.',
  '3-2-2-3': 'WM · 1930년대 아스널의 배치처럼 중원에 두 쌍을 둡니다.',
  '4-2-4': '1950년대 브라질의 배치처럼 중원 두 명을 두 줄의 네 명이 감쌉니다.',
  '3-2-5': '후방 세 명과 그 앞의 두 명을 남기고 다섯 명을 높이 배치합니다.',
  '3-2-4-1': '세 명과 두 명이 뒤를 받치고 전방 한 명 아래 네 명을 둡니다.'
}
export const formations = Object.keys(formationGuide)
export const passPlans = ['support', 'wide', 'oneTwo', 'switch']
export const reviewTags = { good: '유지할 점', adjust: '바꿀 점', watch: '다시 볼 장면' }
export function checkCoaching(ed, settings) {
  function check(list, limit, valid, notes = false) {
    if (list == null) return
    const keys = new Set()
    if (!Array.isArray(list) || list.length > limit) throw Error('전술 기록 개수를 확인하세요.')
    for (const v of list) {
      const key = [v?.side, v?.at, notes ? (v?.track ?? 'team') : 'plan'].join('/')
      if (
        !v ||
        !['H', 'A'].includes(v.side) ||
        !Number.isFinite(v.at) ||
        v.at < settings.start ||
        v.at > settings.end ||
        keys.has(key) ||
        !valid(v)
      )
        throw Error('전술 계획과 리뷰 시각·팀·위치를 확인하세요.')
      keys.add(key)
    }
  }
  const validId = (n) => Number.isSafeInteger(n) && n >= 0
  check(
    ed.periodDirections,
    300,
    (p) =>
      p.side === 'H' &&
      [-1, 0, 1].includes(p.direction) &&
      typeof p.period === 'string' &&
      p.period.trim().length > 0 &&
      p.period.length <= 60
  )
  for (const [rows, limit, id, valid] of [
    [
      ed.controlReviews,
      4000,
      (v) => v.id,
      (v) =>
        typeof v.id === 'string' &&
        v.id.length <= 120 &&
        v.id.length > 0 &&
        validId(v.from) &&
        validId(v.to) &&
        v.from !== v.to &&
        ['include', 'exclude'].includes(v.review) &&
        Number.isFinite(v.start) &&
        Number.isFinite(v.end) &&
        v.start >= settings.start &&
        v.start < v.end &&
        v.end <= v.at
    ],
    [
      ed.directions,
      1200,
      (d) => JSON.stringify([d.side, d.scene, d.period]),
      (d) => [1, -1].includes(d.direction) && typeof d.period === 'string' && d.period.length <= 60
    ],
    ...[ed.tacticalReviews, ed.wingReviews].map((list) => [
      list,
      4000,
      (v) => v.id,
      (v) =>
        typeof v.id === 'string' &&
        v.id.length > 0 &&
        v.id.length <= 120 &&
        ['hold', 'keep'].includes(v.review) &&
        typeof v.note === 'string' &&
        v.note.length <= 240 &&
        validId(v.from) &&
        validId(v.to) &&
        v.from !== v.to &&
        Number.isFinite(v.start) &&
        v.start >= settings.start &&
        v.start <= v.at
    ])
  ]) {
    if (rows == null) continue
    const keys = new Set()
    if (!Array.isArray(rows) || rows.length > limit) throw Error('전술 검토의 개수를 확인하세요.')
    for (const v of rows) {
      if (
        !v ||
        !['H', 'A'].includes(v.side) ||
        !validId(v.scene) ||
        !Number.isFinite(v.at) ||
        v.at < settings.start ||
        v.at > settings.end ||
        !valid(v) ||
        keys.has(id(v))
      )
        throw Error('검토할 전개와 공격 방향을 확인하세요.')
      keys.add(id(v))
    }
  }
  check(
    ed.transitionGoals,
    300,
    (p) =>
      Number.isFinite(p.press) &&
      p.press >= 0.5 &&
      p.press <= 3 &&
      Number.isFinite(p.win) &&
      p.win >= 3 &&
      p.win <= 8 &&
      Number.isFinite(p.metres) &&
      p.metres >= 5 &&
      p.metres <= 25 &&
      p.press <= p.win
  )
  check(ed.plans, 300, (p) => {
    if (p.kind === 'stop') return p.targets == null && p.note == null && p.route == null
    if (typeof p.kind !== 'string' || !Object.hasOwn(planKinds, p.kind)) return false
    if (p.kind === 'formation' && (!formations.includes(p.formation) || ![1, -1].includes(p.direction)))
      return false
    if (
      p.route != null &&
      (!passPlans.includes(p.kind) ||
        !validId(p.route.scene) ||
        !validId(p.route.from) ||
        !validId(p.route.to) ||
        p.route.from === p.route.to)
    )
      return false
    const spec = planKinds[p.kind]
    return (
      Number.isInteger(p.limit) &&
      p.limit >= spec.min &&
      p.limit <= spec.max &&
      Number.isInteger(p.radius) &&
      p.radius >= 1 &&
      p.radius <= 15 &&
      typeof p.note === 'string' &&
      p.note.length <= 240 &&
      Array.isArray(p.targets) &&
      p.targets.length <= 11 &&
      new Set(p.targets.map((q) => q?.id)).size === p.targets.length &&
      p.targets.every(
        (q) =>
          validId(q?.id) &&
          validId(q.scene) &&
          Number.isFinite(q.x) &&
          q.x >= 0 &&
          q.x <= 105 &&
          Number.isFinite(q.y) &&
          q.y >= 0 &&
          q.y <= 68
      )
    )
  })
  check(
    ed.reviews,
    600,
    (n) =>
      typeof n.tag === 'string' &&
      Object.hasOwn(reviewTags, n.tag) &&
      typeof n.text === 'string' &&
      n.text.trim().length &&
      n.text.length <= 360 &&
      (n.track == null || (validId(n.track) && validId(n.scene))),
    true
  )
}
export function planAt(ed, side, t) {
  let active
  for (const p of ed.plans || []) {
    if (p.side === side && p.at <= t && (!active || p.at > active.at)) active = p
  }
  return active?.kind === 'stop' ? null : (active ?? null)
}
export function planLabel(plan) {
  if (plan.kind === 'stop') return '계획 종료'
  const spec = planKinds[plan.kind]
  return (
    (plan.kind === 'formation' ? plan.formation + (plan.direction === 1 ? ' →' : ' ←') : spec.name) +
    ' · ' +
    spec.metric +
    ' ' +
    plan.limit +
    spec.unit +
    (plan.route ? ' · T' + plan.route.from + ' → T' + plan.route.to : '')
  )
}
export function coachingLog(r, ed, until = Infinity) {
  const plans = (ed.plans || [])
    .filter((p) => p.at <= until)
    .map((p) => ({
      ...p,
      title: planLabel(p),
      detail: [p.note, ...(p.targets || []).map((q) => `T${q.id} → (${q.x}, ${q.y})m ±${p.radius}m`)]
        .filter(Boolean)
        .join(' · ')
    }))
  const notes = (ed.reviews || [])
    .filter((n) => n.at <= until)
    .map((n) => ({
      ...n,
      title: reviewTags[n.tag] + (n.track != null ? ' · T' + n.track : ''),
      detail: n.text
    }))
  return [...plans, ...notes].sort((a, b) => a.at - b.at).map((n) => ({ ...n, team: teamName(r, n.side) }))
}
export function skipped(ed, t) {
  return ed.skip.some(([a, b]) => a <= t && t < b)
}
export const opposite = (side) => (side === 'A' ? 'H' : side === 'H' ? 'A' : '?')
export const teamName = (r, side) =>
  side === 'H' ? r.settings.home : side === 'A' ? r.settings.away : '팀 미확인'
export const playerOf = (ed, track) => ed.players[track] || {}
// A reviewed action can move later than its original detection time.
const visibleFrom = (e) => Math.max(e.t, e.known ?? e.t)
// The last play in media order need not be the last thing we learned.
export function latestCollected(list, includeScore = true) {
  let result
  for (const row of list) {
    if (row.hidden || row.skipped || (!includeScore && ['score', 'check'].includes(row.type))) continue
    if (!result || visibleFrom(row) >= visibleFrom(result)) result = row
  }
  return result
}

// During playback refresh as soon as new evidence arrives, even when
// aggregates such as observed seconds would normally update less often.
export function nextEvidence(record, edits, t, { includeShirts = true } = {}) {
  let next = Infinity
  function check(n) {
    if (n > t + 0.0001 && n < next) next = n
  }
  for (const rows of [record.events, edits.patches]) {
    for (const e of rows) {
      check(visibleFrom(e))
      check(e.namedAt)
      check(e.numberAt)
    }
  }
  for (const p of Object.values(edits.players)) check(p.numberAt)
  if (includeShirts) for (const hint of record.shirts || []) check(hint.times.at(-1))
  check(record.finish?.t)
  check(record.endHint?.t)
  check(record.settings.end)
  return next
}
export function squad(r, ed) {
  return directory(ed.lineup, ed.reference && sameClubs(r, ed.reference) ? ed.reference : null)
}
// Do not replace a provisional call until its correction is available.
// Keep the original IDs and array references when everything is visible.
export function atPlayhead(ed, until) {
  if (!Number.isFinite(until)) return ed
  const players = Object.entries(ed.players)
  const latePlayer = players.some(([, p]) => p.numberAt > until)
  const visible = (e) => visibleFrom(e) <= until + 0.0001
  const latePatch = ed.patches?.some((e) => !visible(e))
  if (!latePlayer && !latePatch) return ed
  return {
    ...ed,
    ...(latePlayer ? { players: Object.fromEntries(players.filter(([, p]) => !(p.numberAt > until))) } : {}),
    ...(latePatch ? { patches: ed.patches.filter(visible) } : {})
  }
}

export function shirtSuggestions(r, ed, until = Infinity) {
  const suggestions = []
  for (const hint of r.shirts || []) {
    if (hint.times.at(-1) > until) continue
    const times = hint.times.filter((t) => {
      if (skipped(ed, t)) return false
      const f = r.frames[frameIndex(r.frames, t)]
      return (
        f &&
        Math.abs(f.t - t) < 0.001 &&
        f.state === 'play' &&
        f.scene === hint.scene &&
        f.p.some((p) => p[0] === hint.track && p[2] === 'player')
      )
    })
    if (times.length < 3) continue
    const linked = playerOf(ed, hint.track)
    suggestions.push({
      ...hint,
      times,
      linked: !!linked.no,
      dismissed: !!ed.dismissedShirts?.includes(hint.track)
    })
  }
  return suggestions
}
export function sideOf(ed, side, track) {
  return playerOf(ed, track).side || (ed.swap ? opposite(side) : side)
}
function pairOfKits(colors) {
  return Array.isArray(colors) && colors.length===2 && colors.every(color) &&
    colors[0].toLowerCase()!==colors[1].toLowerCase()
}

// Store the colours in detector order so a later correction only reverses
// the display. Keep learning the live centres independently of these chips.
export function confirmTeamColors(r,ed,reverse,t=Infinity) {
  const colors=measuredKits(r,t)
  if(!ed.kitPalette && pairOfKits(colors))ed.kitPalette=[...colors]
  if(reverse)ed.swap=!ed.swap
  ed.kitConfirmed=true
}

export function measuredKits(r,t) {
  if(!r.kitHistory)return r.colors
  return r.kitHistory[frameIndex(r.kitHistory,t)]?.colors
}

export function kitColors(r, ed, t=Infinity) {
  const colors = ed.kitPalette || measuredKits(r,t) || ['#766bff', '#ffd050']
  return ed.swap ? [colors[1], colors[0]] : colors
}
// The swatch comes from the unmarked video. Median channels tolerate a
// small patch of glare, an outline or part of a shirt number.
export function kitSwatch(canvas, x, y) {
  const { width, height } = canvas
  const size = Math.min(width, height, width >= 1000 ? 5 : 3)
  const start = (coord, edge) =>
    Math.max(0, Math.min(edge - size, Math.floor(coord * edge) - Math.floor(size / 2)))
  const pixels = canvas.getContext('2d').getImageData(start(x, width), start(y, height), size, size).data
  const channels = [[], [], []]
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    channels.forEach((a, k) => a.push(pixels[i + k]))
  }
  if (!channels[0].length) return null
  return (
    '#' +
    channels
      .map((a) =>
        a
          .sort((a, b) => a - b)
          [Math.floor(a.length / 2)].toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}
export const sideColor = (colors, side) => (side === 'H' ? colors[0] : side === 'A' ? colors[1] : '#b4beca')
export function displayPlayer(name, no) {
  return [no ? '#' + no : '', name].filter(Boolean).join(' ')
}
export function matchClock(e) {
  return [e.period, e.minute].filter(Boolean).join(' ')
}
// A clock can count down, pause or reset between halves. Only the frame
// where it was read is evidence. Later frames may repeat it in the HUD.
export function clockReadings(r, ed, until = Infinity) {
  const rows = []
  let last = null
  for (const f of r.frames) {
    if (f.t > until) break
    if (f.state !== 'play' || skipped(ed, f.t)) {
      last = null
      continue
    }
    if (f.clockAt !== f.t || !/^\d{1,3}:[0-5]\d$/.test(f.clock)) continue
    const period = f.period || ''
    if (
      last &&
      last.scene === f.scene &&
      last.period === period &&
      last.clock === f.clock &&
      f.t - last.end <= 5 &&
      !ed.skip.some(([a, b]) => a <= f.t && b > last.end)
    ) {
      last.end = f.t
      continue
    }
    last = { t: f.t, end: f.t, clock: f.clock, scene: f.scene, period }
    rows.push(last)
  }
  return rows
}
export function findClock(rows, value, period = '') {
  const input = String(value).trim()
  if (!/^\d{1,3}:[0-5]\d$/.test(input)) throw Error('경기 시계를 26:48처럼 분과 초로 입력하세요.')
  const target = seconds(input)
  return rows
    .filter((r) => !period || r.period === period)
    .map((r) => ({ ...r, difference: Math.abs(seconds(r.clock) - target) }))
    .filter((r) => r.difference <= 4)
    .sort((a, b) => a.difference - b.difference || a.t - b.t)
}
const fold = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
export function findEvents(r, rows, query) {
  const terms = fold(query).trim().split(/\s+/)
  if (!terms[0]) return rows
  return rows.filter((e) => {
    const values = fold(
      [
        teamName(r, e.side),
        types[e.type],
        e.type,
        e.player,
        e.no,
        time(e.t, true),
        matchClock(e),
        sources[e.source],
        e.score?.join('-'),
        e.source === 'manual' ? e.note : ''
      ].join(' ')
    )
    return terms.every((term) => {
      if (/^#\d+$/.test(term)) return e.no === term.slice(1)
      if (/^t\d+$/.test(term)) return [e.track, e.other].includes(Number(term.slice(1)))
      return values.includes(term)
    })
  })
}
export function frameIndex(frames, t) {
  let a = 0,
    b = frames.length
  while (a < b) {
    const mid = (a + b) >> 1
    if (frames[mid].t <= t + 1e-5) a = mid + 1
    else b = mid
  }
  return a - 1
}
export function sample(r, ed, t) {
  const f = r.frames[frameIndex(r.frames, t)]
  if (!f || t >= r.settings.end + 0.05 || t - f.t > 1.2 / r.fps) return null
  return skipped(ed, t) ? { t, state: 'skip', p: [], b: [], owner: null, scene: f.scene } : reviewedFrame(f, ed)
}
// Automatic suppression only affects uninterrupted breaks long enough to seek
// past. The original media and all event timestamps remain unchanged.
export function playbackBreaks(r, ed) {
  const upper = Math.min(r.settings.end, (r.frames.at(-1)?.t ?? r.settings.start) + 1 / r.fps)
  const ranges = [...(r.settings.skip || []), ...ed.skip]
  let start = null
  function finish(t) {
    if (start !== null && t - start >= 1.5 - 0.0001) ranges.push([start, t])
    start = null
  }
  for (const f of r.frames) {
    if (f.state === 'play') finish(f.t)
    else start ??= f.t
  }
  finish(upper)
  const out = []
  for (const [from, to] of ranges.sort((a, b) => a[0] - b[0])) {
    const a = Math.max(r.settings.start, from),
      b = Math.min(upper, to)
    if (b <= a) continue
    if (out.length && out.at(-1)[1] >= a) out.at(-1)[1] = Math.max(out.at(-1)[1], b)
    else out.push([a, b])
  }
  return out
}
export function skipToPlay(ranges, t) {
  let lo = 0,
    hi = ranges.length
  while (lo < hi) {
    const m = (lo + hi) >> 1
    if (ranges[m][1] <= t + 0.0001) lo = m + 1
    else hi = m
  }
  return ranges[lo]?.[0] <= t + 0.0001 ? ranges[lo][1] : t
}
export function captionStep(goal, rows) {
  if (goal.source !== 'caption' || !goal.score || !['H', 'A'].includes(goal.side)) return
  const prior = rows.findLast(
    (e) =>
      e.source === 'caption' &&
      ['goal', 'score'].includes(e.type) &&
      !e.hidden &&
      !e.skipped &&
      e.t < goal.t &&
      (e.known ?? e.t) <= goal.t &&
      e.score?.length === 2 &&
      e.score.every((v) => Number.isInteger(v) && v >= 0)
  )
  if (!prior) return
  const before = prior.score,
    after = goal.score,
    i = goal.side === 'H' ? 0 : 1
  if (after[i] !== before[i] + 1 || after[1 - i] !== before[1 - i]) return { conflict: true }
  return { before, after, i }
}

// A later stretch of control breaks the link even when no second action
// made it into the event list. A single overlap with the ball is insufficient.
function interveningControl(r, ed, shot, start, end) {
  let owner,
    since,
    count = 0
  for (let i = start; i <= end; i++) {
    const f = reviewedFrame(r.frames[i], ed)
    if (f.t <= (shot.known ?? shot.t)) continue
    const b = f.b
    const p =
      f.state === 'play' &&
      f.owner != null &&
      f.owner !== shot.track &&
      b?.length >= 6 &&
      b[2] >= 0.2 &&
      !['air', 'flow', 'manual'].includes(b[3]) &&
      f.p?.find(
        (q) =>
          q[0] === f.owner && ['player', 'keeper'].includes(q[2]) && Math.hypot(q[7] - b[4], q[8] - b[5]) <= 2.7
      )
    if (!p) {
      count = 0
      continue
    }
    if (!count || owner !== f.owner) {
      owner = f.owner
      since = f.t
      count = 0
    }
    if (++count >= 3 && f.t - since >= 0.34) return true
  }
  return false
}

// A review cue only. Never create a goal, credit a shooter or change a score
// from proximity alone. Stop at breaks, other goals or a change of camera.
export function previousShot(r, ed, goal, rows) {
  const goalAt = frameIndex(r.frames, goal.t)
  if (goalAt < 0 || (!goal.reviewed && captionStep(goal, rows)?.conflict)) return null
  const earlier = rows.filter((e) => !e.hidden && !e.skipped && e.t < goal.t && goal.t - e.t <= 12)
  const lastGoal = earlier.findLast((e) => e.type === 'goal')?.t ?? -1
  const shots = earlier.filter(
    (e) => e.type === 'shot' && e.source === 'motion' && e.t > lastGoal && (e.known ?? e.t) <= goal.t
  )
  if (shots.length !== 1) return null
  const shot = shots[0]
  if (shot.correctedBall || shot.transferIssue || (shot.side !== '?' && shot.side !== goal.side)) return null
  const breaks = ['pass', 'turnover', 'save', 'miss', 'block', 'disallowed', 'offside']
  if (earlier.some(e => e.t > shot.t && breaks.includes(e.type))) return null
  const start = frameIndex(r.frames, shot.t)
  if (start < 0 || [...(r.settings.skip || []), ...ed.skip].some(([a, b]) => a <= goal.t && b > shot.t))
    return null
  let closeSeconds = 0
  for (let i = start; i <= goalAt; i++) {
    const f = r.frames[i]
    if (f.state === 'close' && f.t > (shot.known ?? shot.t)) closeSeconds += 1 / r.fps
    if (
      (f.state !== 'play' && !(f.state === 'close' && f.t > (shot.known ?? shot.t) && closeSeconds <= 0.72)) ||
      f.scene !== r.frames[goalAt].scene ||
      (f.state === 'play' && f.period !== r.frames[goalAt].period) ||
      (i > start && f.t - r.frames[i - 1].t > 1.5 / r.fps)
    )
      return null
  }
  return interveningControl(r, ed, shot, start, goalAt) ? null : shot
}
// This is a navigation cue, not an assist. Only a reviewed pass to this
// specific track may extend the shot sequence. Never join across an edit,
// another possession, a break, a change of camera or a missing sample.
function delivery(r, ed, rows, shot) {
  if (!Number.isInteger(shot?.track) || !['H', 'A'].includes(shot.side)) return null
  const prior = rows
    .filter(
      (e) =>
        !e.hidden &&
        !e.skipped &&
        e.t < shot.t &&
        shot.t - e.t <= 6 &&
        ['goal', 'pass', 'shot', 'turnover', 'save', 'miss', 'block', 'disallowed', 'offside'].includes(e.type)
    )
    .sort((a, b) => b.t - a.t)
  const pass = prior[0]
  if (
    !pass?.reviewed ||
    pass.type !== 'pass' ||
    pass.other !== shot.track ||
    pass.track === shot.track ||
    pass.scene !== shot.scene ||
    pass.side !== shot.side ||
    (pass.known ?? pass.t) > shot.t
  )
    return null
  const from = pass.contactAt ?? pass.from ?? pass.t
  if ([...(r.settings.skip || []), ...ed.skip].some(([a, b]) => a <= shot.t && b > from)) return null
  const first = frameIndex(r.frames, from)
  if (first < 0 || from - r.frames[first].t > 1.5 / r.fps) return null
  const end = frameIndex(r.frames, shot.t)
  for (let i = first; i <= end; i++) {
    const f = r.frames[i]
    if (f.scene !== shot.scene || f.state !== 'play' || f.period !== r.frames[end].period ||
        (i > first && f.t - r.frames[i - 1].t > 1.5 / r.fps))
      return null
  }
  return pass
}
export function goalTrace(r, ed, list = events(r, ed)) {
  return list
    .filter((e) => e.type === 'goal' && !e.hidden && !e.skipped)
    .map((goal) => {
      const shot = previousShot(r, ed, goal, list)
      // Adding a shirt number by hand does not change the score graphic.
      const original = goal.reviewed && r.events.find((e) => e.id === goal.id)
      const caption =
        goal.source === 'caption' &&
        (!goal.reviewed ||
          (original?.type === 'goal' &&
            original.source === 'caption' &&
            original.t === goal.t &&
            original.known === goal.known &&
            original.side === goal.side &&
            original.score?.join() === goal.score?.join()))
      const steps = []
      if (shot) {
        const pass = delivery(r, ed, list, shot)
        if (pass) {
          if (pass.contactAt != null) steps.push({ t: pass.contactAt, label: '패스 전 발·공 근접' })
          steps.push({ t: pass.from ?? pass.t, label: '확인한 패스' })
        }
        if (shot.contactAt != null) steps.push({ t: shot.contactAt, label: '슈팅 발·공 근접' })
        steps.push({ t: shot.t, label: shot.reviewed ? '확인한 슈팅' : '슈팅 후보' })
        if (shot.known > shot.t) steps.push({ t: shot.known, label: '동작 수집' })
      }
      steps.push({ t: goal.t, label: caption ? '첫 점수 자막' : '득점 기록' })
      if ((goal.known ?? goal.t) > goal.t)
        steps.push({ t: goal.known, label: caption ? '점수 반영' : '기록 반영' })
      if (
        caption &&
        goal.player &&
        goal.namedAt > goal.known &&
        (!goal.reviewed || original.player === goal.player)
      )
        steps.push({ t: goal.namedAt, label: '이름 판독' })
      if (
        caption &&
        goal.no &&
        goal.numberAt > goal.known &&
        goal.numberSource !== 'reference' &&
        (!goal.reviewed || original.no === goal.no)
      )
        steps.push({ t: goal.numberAt, label: '등번호 판독' })
      return { goal, shot, steps: steps.sort((a, b) => a.t - b.t) }
    })
}
export function clipBounds(r, event, rows, limit = r.settings.end, ed = empty()) {
  const goal = event.type === 'goal'
  const score = goal || event.type === 'score' || event.type === 'check'
  let start = event.t - (score ? 8 : 3)
  if (goal) {
    const shot = previousShot(r, ed, event, rows)
    if (shot) start = Math.min(start, shot.t - 3)
    else if (event.source === 'caption') start = event.t - 18
  }
  const end = Math.min(
    limit,
    Math.max(event.t + 2, Math.max(event.known ?? event.t, event.namedAt ?? 0, event.numberAt ?? 0) + 0.7)
  )
  return { start: Math.max(r.settings.start, start), end }
}

// User decisions are overlays. The source record is never mutated by filtering.
export function events(r, ed, { includeHidden = false, until = Infinity } = {}) {
  ed = atPlayhead(ed, until)
  const map = new Map(r.events.map((e) => [e.id, e]))
  for (const p of ed.patches) map.set(p.id, p)
  const hidden = new Set(ed.hidden)
  const list = []
  const corrections = Object.keys(ed.balls || {})
    .map(Number)
    .filter((t) => t <= until && !skipped(ed, t))
  const lookup = squad(r, ed)
  for (const event of map.values()) {
    if (visibleFrom(event) > until + 0.0001) continue
    const e = { ...event }
    if (e.contactAt != null) {
      const frame = r.frames[frameIndex(r.frames, e.contactAt)]
      const contact = usableContact(frame, ed)
      const anchor = e.type === 'pass' ? (e.from ?? e.t) : e.t
      if (
        frame?.t !== e.contactAt ||
        contact?.state !== 'touch' ||
        contact.track !== e.track ||
        frame.scene !== e.scene ||
        e.contactAt < anchor - 0.6 ||
        e.contactAt > anchor + 0.25 ||
        skipped(ed, e.contactAt)
      ) {
        delete e.contactAt
        e.note = (e.note || '').replace(' · 발목과 공 근접 반복 관측', '')
      }
    }
    if (!e.reviewed && e.source === 'motion' && ed.transferChecks && Object.hasOwn(ed.transferChecks, e.id)) {
      e.transferIssue = ed.transferChecks[e.id]
      e.note = [e.note, '재검사 · ' + e.transferIssue].filter(Boolean).join(' · ')
    }
    if (
      !e.reviewed &&
      e.source === 'motion' &&
      corrections.some((t) => t + 0.001 >= (e.from ?? e.t) && t <= (e.known ?? e.t) + 0.001)
    ) {
      e.correctedBall = true
      e.note = [e.note, '공 위치 수정 구간 · 동작 재검토'].filter(Boolean).join(' · ')
    }
    if (!e.reviewed && e.namedAt != null && (e.namedAt > until || skipped(ed, e.namedAt))) {
      e.player = ''
      e.no = ''
      e.minute = e.firstMinute || ''
      e.note = e.firstNote || ''
    }
    if (!e.reviewed && e.numberAt != null && (e.numberAt > until || skipped(ed, e.numberAt))) e.no = ''
    e.hidden = hidden.has(e.id)
    e.skipped = ed.skip.some(([a, b]) => a <= (e.known ?? e.t) && b > Math.min(e.from ?? e.t, e.t))
    if (!includeHidden && (e.hidden || e.skipped)) continue
    if (e.track && !e.reviewed) {
      const person = playerOf(ed, e.track)
      e.side = sideOf(ed, e.side, e.track)
      e.player = person.name || e.player
      e.no = person.no || e.no
      if (person.no && person.numberSource === 'jersey') e.numberSource = 'jersey'
    }
    const match = lookup(e.side, e.player, e.no)
    if (match && !e.no) {
      e.no = match.no
      e.numberSource = match.source
    } else if (match && !e.player) {
      e.player = match.name
      e.nameSource = match.source
    }
    list.push(e)
  }
  return list.sort((a, b) => a.t - b.t)
}
export function tally(rows) {
  let score = null
  for (const e of rows) {
    if (e.type === 'score' && e.score) score = [...e.score]
    else if (e.type === 'goal' && ['H', 'A'].includes(e.side)) {
      score ??= [0, 0]
      score[e.side === 'H' ? 0 : 1]++
    }
  }
  return score
}

function playerIndex(list, ed, lookup) {
  const people = new Map(),
    identifiers = new Map()
  const key = (side, name) => side + ':' + keyOf(name)
  for (const person of [...list, ...Object.values(ed.players)]) {
    const { side, no } = person
    const name = person.name || person.player
    if (!name || !no) continue
    const k = key(side, name)
    if (!identifiers.has(k)) identifiers.set(k, new Set())
    identifiers.get(k).add(no)
  }
  function ensure(side, name, no) {
    if (!name && !no) return
    const match = lookup(side, name, no)
    if (match) {
      name = name || match.name
      no = no || match.no
    }
    const numbers = identifiers.get(key(side, name))
    if (!no && numbers?.size === 1) no = [...numbers][0]
    const id = JSON.stringify([side, keyOf(name), no || ''])
    if (!people.has(id))
      people.set(id, { side, name: name || '', no: no || '', hold: 0, visible: 0, reviewed: 0, actions: 0 })
    return people.get(id)
  }
  return { people, ensure }
}
// A running replay shouldn't rescan an hour of tracking samples every half
// second. Snapshot only observation totals, before scoring any events. Edits
// and changes to the name/number lookup invalidate all saved totals.
export function aggregate(r, ed, until = Infinity, progress = null) {
  const roster = ed.players
  ed = atPlayhead(ed, until)
  const list = events(r, ed, { until })
  const teams = Object.fromEntries(
    ['H', 'A'].map((side) => [side, { hold: 0, ...Object.fromEntries(Object.keys(types).map((k) => [k, 0])) }])
  )
  const totals = { play: 0, ball: 0, map: 0, seen: 0, ignored: 0, unknown: 0 }
  const { people, ensure } = playerIndex(list, ed, squad(r, ed))
  let first = 0
  let identity, assigned, beforeUnknown
  function snapshot() {
    return {
      totals: { ...totals },
      home: teams.H.hold,
      away: teams.A.hold,
      people: Array.from(people, ([key, p]) => [key, { ...p }])
    }
  }
  if (progress) {
    assigned = Object.keys(ed.players).join(',')
    identity = JSON.stringify([
      roster,
      ed.swap,
      ed.skip,
      ed.balls,
      ed.lineup,
      ed.reference,
      [...list, ...Object.values(ed.players)]
        .filter((e) => e.no && (e.name || e.player))
        .map((e) => [e.side, e.player || e.name, e.no])
    ])
    if (
      progress.record === r &&
      progress.identity === identity &&
      until >= progress.until &&
      r.frames[progress.totals.seen - 1] === progress.last
    ) {
      // A shirt number becoming known can reattribute earlier observations
      // of its track. Replay from before the earliest affected appearance.
      const sameRoster = progress.assigned === assigned
      const resume = sameRoster ? progress : (progress.beforeUnknown ?? progress)
      if (sameRoster) beforeUnknown = progress.beforeUnknown
      Object.assign(totals, resume.totals)
      first = totals.seen
      teams.H.hold = resume.home
      teams.A.hold = resume.away
      for (const [key, p] of resume.people) people.set(key, { ...p })
    }
  }
  for (let i = first; i < r.frames.length; i++) {
    const frame = r.frames[i]
    const f = reviewedFrame(frame, ed)
    if (f.t > until) break
    if (
      progress &&
      !beforeUnknown &&
      roster !== ed.players &&
      f.state === 'play' &&
      f.p.some((p) => roster[p[0]] && !ed.players[p[0]])
    )
      beforeUnknown = snapshot()
    totals.seen++
    if (f.state !== 'play' || skipped(ed, f.t)) {
      totals.ignored++
      continue
    }
    totals.play++
    if (f.b.length) totals.ball++
    if (f.map) totals.map++
    const dt = Math.max(0, Math.min(1 / r.fps, r.settings.end - f.t))
    let known = false,
      visible
    for (const p of f.p) {
      if (!ed.players[p[0]] && f.owner !== p[0]) continue
      const side = sideOf(ed, p[1], p[0]),
        label = playerOf(ed, p[0])
      const row = ensure(side, label.name, label.no)
      if (row) {
        visible ??= new Set()
        if (!visible.has(row)) row.visible += dt
        visible.add(row)
      }
      if (f.owner !== p[0] || !teams[side]) continue
      known = true
      teams[side].hold += dt
      if (row) row.hold += dt
    }
    if (!known) totals.unknown += dt
  }
  if (progress)
    Object.assign(progress, {
      record: r,
      identity,
      assigned,
      beforeUnknown,
      until,
      last: r.frames[totals.seen - 1],
      ...snapshot()
    })
  for (const e of list) {
    if (teams[e.side]) teams[e.side][e.type]++
    const player = ensure(e.side, e.player, e.no)
    if (player) {
      player[e.type] = (player[e.type] || 0) + 1
      player.actions++
      if (e.reviewed) player.reviewed++
    }
  }
  const players = [...people.values()].sort(
    (a, b) => (b.goal || 0) - (a.goal || 0) || b.actions - a.actions || b.hold - a.hold
  )
  return {
    list,
    teams,
    players,
    totals,
    ...scoreState(r, ed, list, until),
    unassignedShots: list.filter((e) => e.type === 'shot' && e.side === '?').length,
    pending: list.filter((e) => !e.reviewed).length,
    hold: teams.H.hold + teams.A.hold
  }
}

export function scoreState(r, ed, list, until) {
  const score = tally(list)
  const captionEnd =
    r.finish &&
    until >= r.finish.t &&
    !skipped(ed, r.finish.t) &&
    list.some((e) => e.score?.join() === r.finish.score.join() && e.type !== 'check')
      ? r.finish.score
      : null
  const final = (until >= r.settings.end && ed.final) || captionEnd
  const observed = list.filter((e) => e.source === 'caption' && e.score && e.type !== 'check').at(-1)?.score
  const winner = final
    ? final[0] === final[1]
      ? '무승부'
      : teamName(r, final[0] > final[1] ? 'H' : 'A') + ' 승리'
    : '종료 미확인'
  return { observed, score, final, winner }
}

const pair = (a) => Array.isArray(a) && a.length === 2 && a.every((n) => Number.isInteger(n) && n >= 0 && n <= 99)
const at = (n, end) => Number.isFinite(n) && n >= 0 && n <= end + 0.1
const color = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
const label = (v) => v == null || typeof v === 'string'
const teamPair = (v) =>
  Array.isArray(v) &&
  v.length === 2 &&
  v[0] !== v[1] &&
  v.every((s) => typeof s === 'string' && s.trim() && s.length <= 45)
const ranges = (items, max) =>
  Array.isArray(items) &&
  items.every((v) => Array.isArray(v) && v.length === 2 && at(v[0], v[1]) && v[0] < v[1] && at(v[1], max))
const known = (obj, field) => typeof field === 'string' && Object.hasOwn(obj, field)
const idOk = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
export function validate(r) {
  const fail = () => {
    throw Error('파일의 기록 형식을 확인하세요. 이 앱이 저장한 JSON을 선택해 주세요.')
  }
  const cfg = r?.settings
  if (
    r?.version !== 1 ||
    !cfg ||
    !r.info ||
    !Number.isFinite(r.info.duration) ||
    r.info.duration > 28800 ||
    !at(cfg.start, cfg.end) ||
    !at(cfg.end, r.info.duration) ||
    cfg.start >= cfg.end ||
    !teamPair([cfg.home, cfg.away]) ||
    !Number.isInteger(r.fps) ||
    r.fps < 1 ||
    r.fps > 30 ||
    !['sampleWidth', 'sampleHeight'].every(
      (k) => r.info[k] > 0 && r.info[k] <= 8192 && Number.isInteger(r.info[k])
    ) ||
    (cfg.skip != null && !ranges(cfg.skip, r.info.duration)) ||
    !Array.isArray(r.frames) ||
    !Array.isArray(r.events) ||
    (r.colors != null && (!Array.isArray(r.colors) || r.colors.length !== 2 || !r.colors.every(color))) ||
    (r.kitHistory != null && (!Array.isArray(r.kitHistory) || r.kitHistory.length>3 ||
      r.kitHistory.some((row,i,a)=> !row || !at(row.t,cfg.end) || !pairOfKits(row.colors) ||
        (i>0 && row.t<=a[i-1].t)))) ||
    (r.detectedTeams != null && !teamPair(r.detectedTeams)) ||
    (r.credit && !label(r.credit.url))
  )
    fail()
  for (const end of [r.finish, r.endHint]) if (end != null && (!at(end.t, cfg.end) || !pair(end.score))) fail()
  let prev = -1
  for (const f of r.frames) {
    if (
      !f ||
      !at(f.t, cfg.end) ||
      f.t <= prev ||
      f.t < cfg.start - 0.0001 ||
      !known(states, f.state) ||
      !Number.isInteger(f.scene) ||
      (f.owner != null && !Number.isInteger(f.owner)) ||
      !label(f.clock) ||
      (f.clockAt != null && !at(f.clockAt, f.t)) ||
      (f.shotCaption != null && !['miss', 'save', 'disallowed', 'hold'].includes(f.shotCaption)) ||
      (f.broadcastWipe != null && typeof f.broadcastWipe !== 'boolean') ||
      !label(f.period) ||
      (f.corner != null &&
        (!Array.isArray(f.corner) ||
          f.corner.length !== 4 ||
          !f.corner.every(Number.isFinite) ||
          f.corner[2] <= f.corner[1] ||
          ![0, 105].includes(f.corner[3]))) ||
      (f.posts != null &&
        (!Array.isArray(f.posts) ||
          f.posts.length !== 6 ||
          !f.posts.every(Number.isFinite) ||
          ![0, 105].includes(f.posts[5]))) ||
      !Array.isArray(f.p) ||
      f.p.length > 400 ||
      !Array.isArray(f.b) ||
      ![0, 4, 6].includes(f.b.length) ||
      !f.b.every((n, i) => (i === 3 ? typeof n === 'string' : Number.isFinite(n)))
    )
      fail()
    for (const p of f.p)
      if (
        !Array.isArray(p) ||
        ![7, 9].includes(p.length) ||
        !Number.isInteger(p[0]) ||
        !['H', 'A', '?'].includes(p[1]) ||
        !['player', 'ref', 'keeper'].includes(p[2]) ||
        !p.slice(3).every(Number.isFinite)
      )
        fail()
    if (f.kitDoubts != null) {
      const ids = f.kitDoubts
      if (!Array.isArray(ids) || ids.length > f.p.length || new Set(ids).size !== ids.length) fail()
      const players = new Set(f.p.filter((p) => p[2] === 'player').map((p) => p[0]))
      if (!ids.every((id) => Number.isSafeInteger(id) && players.has(id))) fail()
    }
    if (!validPose(f, r.info)) fail()
    prev = f.t
  }
  const ed = r.edits ?? empty()
  checkCoaching(ed, cfg)
  if (r.shirts != null) {
    if (!Array.isArray(r.shirts)) fail()
    const ids = new Set()
    for (const hint of r.shirts) {
      if (
        !hint ||
        !Number.isSafeInteger(hint.track) ||
        hint.track < 1 ||
        ids.has(hint.track) ||
        !['H', 'A', '?'].includes(hint.side) ||
        !Number.isInteger(hint.scene) ||
        typeof hint.no !== 'string' ||
        !/^[1-9]\d?$/.test(hint.no) ||
        !Array.isArray(hint.times) ||
        hint.times.length < 3 ||
        hint.times.length > 40 ||
        !hint.times.every((v, i) => at(v, cfg.end) && v >= cfg.start && (!i || v - hint.times[i - 1] >= 0.17))
      )
        fail()
      ids.add(hint.track)
    }
  }
  if (
    ed.dismissedShirts != null &&
    (!Array.isArray(ed.dismissedShirts) || !ed.dismissedShirts.every(Number.isSafeInteger))
  )
    fail()
  if (ed.reference != null) checkReference(ed.reference)
  if (ed.lineup != null) checkLineup(ed.lineup)
  if (
    ed.transferChecks != null &&
    (typeof ed.transferChecks !== 'object' ||
      Array.isArray(ed.transferChecks) ||
      Object.entries(ed.transferChecks).some(
        ([id, why]) => !idOk(id) || typeof why !== 'string' || why.length > 120
      ))
  )
    fail()
  if (ed.confirmedBySheet != null && typeof ed.confirmedBySheet !== 'boolean') fail()
  if (ed.confirmedBySheet && (!ed.reference || !pair(ed.final) || ed.final.join() !== ed.reference.score.join()))
    fail()
  if (
    !Array.isArray(ed.patches) ||
    !Array.isArray(ed.hidden) ||
    !ed.hidden.every(idOk) ||
    !ranges(ed.skip, cfg.end) ||
    !ed.players ||
    typeof ed.players !== 'object' ||
    Array.isArray(ed.players) ||
    (ed.teams != null && !teamPair(ed.teams)) ||
    (ed.swap != null && typeof ed.swap !== 'boolean') ||
    (ed.kitConfirmed != null && typeof ed.kitConfirmed !== 'boolean') ||
    (ed.kitPalette != null && (ed.kitConfirmed !== true || !pairOfKits(ed.kitPalette))) ||
    (ed.final != null && !pair(ed.final))
  )
    fail()
  if (ed.balls != null) {
    if (typeof ed.balls !== 'object' || Array.isArray(ed.balls)) fail()
    for (const [key, point] of Object.entries(ed.balls)) {
      const t = Number(key)
      const row = r.frames[frameIndex(r.frames, t)]
      if (
        !row ||
        String(row.t) !== key ||
        row.state !== 'play' ||
        !insideImage(point, r.info.sampleWidth, r.info.sampleHeight)
      )
        fail()
    }
  }
  for (const [k, p] of Object.entries(ed.players)) {
    if (
      !/^\d+$/.test(k) ||
      !p ||
      !label(p.name) ||
      !label(p.no) ||
      (p.numberAt != null && !at(p.numberAt, cfg.end)) ||
      !['H', 'A', null, undefined, ''].includes(p.side)
    )
      fail()
  }
  for (const e of [...r.events, ...ed.patches]) {
    if (
      !e ||
      !known(types, e.type) ||
      !known(sources, e.source) ||
      !['H', 'A', '?'].includes(e.side) ||
      !idOk(e.id) ||
      !at(e.t, cfg.end) ||
      !at(e.known ?? e.t, cfg.end) ||
      ((e.type === 'score' || e.score != null) && !pair(e.score)) ||
      (e.namedAt != null && !at(e.namedAt, cfg.end)) ||
      (e.numberAt != null && !at(e.numberAt, cfg.end)) ||
      (e.from != null && !at(e.from, e.t)) ||
      (e.contactAt != null && (!at(e.contactAt, e.known ?? e.t) || e.contactAt > (e.known ?? e.t))) ||
      (e.other != null && !Number.isInteger(e.other)) ||
      ![e.player, e.no, e.note, e.minute, e.period, e.firstNote, e.firstMinute].every(label) ||
      (e.track != null && !Number.isInteger(e.track))
    )
      fail()
  }
  return r
}

export function csv(r, ed, until = Infinity) {
  const header = [
    '영상 시각',
    '영상 초',
    '수집 시각',
    '경기 시각',
    '유형',
    '팀',
    '선수',
    '등번호',
    '번호 출처',
    '이름 출처',
    '추적 ID',
    '근거',
    '상태',
    '관측 점수',
    '설명'
  ]
  const rows = events(r, ed, { includeHidden: true, until }).map((e) => [
    time(e.t, true),
    e.t,
    time(e.known ?? e.t, true),
    matchClock(e),
    types[e.type],
    teamName(r, e.side),
    e.player,
    e.no,
    e.no
      ? e.numberSource === 'lineup'
        ? lineupName(ed)
        : e.numberSource === 'reference'
          ? '경기표'
          : e.numberSource === 'jersey'
            ? '유니폼 확인'
            : e.reviewed || e.track
              ? '직접 입력'
              : '중계 자막'
      : '',
    !e.player
      ? ''
      : e.nameSource === 'lineup'
        ? lineupName(ed)
        : e.nameSource === 'reference'
          ? '경기표'
          : e.reviewed || e.track
            ? '직접 입력'
            : '중계 자막',
    e.track,
    sources[e.source],
    e.skipped || e.hidden ? '제외' : e.reviewed ? '확인' : '후보',
    e.score?.join('-'),
    e.note
  ])
  return '\uFEFF' + [header, ...rows].map(csvLine).join('')
}

const playerHeader = [
  '팀',
  '선수',
  '골',
  '도움',
  '슈팅',
  '패스',
  '선방',
  '경고',
  '퇴장',
  '화면 관측',
  '소유 추정',
  '확인/기록'
]
function playerLines(r, players) {
  return players.map((p) => [
    teamName(r, p.side),
    displayPlayer(p.name, p.no),
    ...['goal', 'assist', 'shot', 'pass', 'save', 'yellow', 'red'].map((k) => p[k] || 0),
    p.visible.toFixed(1) + '초',
    p.hold.toFixed(1) + '초',
    p.reviewed + '/' + p.actions
  ])
}
export function playerCSV(r, ed, until = Infinity) {
  const rows = playerLines(r, aggregate(r, ed, until).players)
  return '\uFEFF' + [playerHeader, ...rows].map(csvLine).join('')
}
export function planCSV(r, ed, until = Infinity) {
  const rows = coachingLog(r, ed, until).map((n) => [
    time(n.at, true),
    n.at,
    n.team,
    n.kind ? '계획' : '리뷰',
    n.title,
    n.detail
  ])
  return (
    '\uFEFF' + [['영상 시각', '영상 초', '팀', '구분', '계획·분류', '지시와 메모'], ...rows].map(csvLine).join('')
  )
}

// Only the local dialog adds seek buttons. Standalone exports contain text cells.
function table(head, rows, times) {
  const row = (cells, tag, at) =>
    '<tr>' +
    cells
      .map((v, i) => {
        const label = esc(v ?? '–')
        const value =
          i === 0 && Number.isFinite(at)
            ? `<button class="reportJump" data-report-time="${at}" aria-label="${label} 장면으로 이동">${label}</button>`
            : label
        return `<${tag}>${value}</${tag}>`
      })
      .join('') +
    '</tr>'
  return `<div class="scroll"><table><thead>${row(head, 'th')}</thead>
  <tbody>${rows.map((c, i) => row(c, 'td', times?.[i])).join('')}</tbody></table></div>`
}
export function resultHTML(r, ed, { until = Infinity, interactive = false, goalReads } = {}) {
  const partial = until < r.settings.end
  ed = atPlayhead(ed, until)
  const {
    list,
    teams,
    players,
    totals: t,
    observed,
    score,
    final,
    winner,
    unassignedShots,
    pending,
    hold
  } = aggregate(r, ed, until)
  const versus = esc(r.settings.home) + ' vs ' + esc(r.settings.away)
  const coaching = coachingLog(r, ed, until)
  const label = (pair) => pair?.join(' – ') || '미확인'
  const metric = (name, value) => `<div class="metric"><small>${name}</small><strong>${esc(value)}</strong></div>`
  const secs = (n) => n.toFixed(1) + '초'
  const stat = (p, keys) => keys.map((k) => p[k] || 0)
  const teamRows = Object.entries(teams).map(([side, v]) => [
    teamName(r, side),
    ...stat(v, ['goal', 'shot', 'pass', 'turnover', 'corner', 'yellow', 'red']),
    secs(v.hold),
    percent(v.hold, hold)
  ])
  const playerRows = playerLines(r, players)
  const traces = goalTrace(r, ed, list)
  const attacks = goalReads ? traces.filter(({goal}) => goalReads.has(goal.id)) : []
  const attackRows = attacks.map(({goal}) => {
    const story = goalReads.get(goal.id)
    return [
      time(story.from, true), teamName(r, goal.side), story.steps.join(' → '),
      [story.buildUp, story.good].filter(Boolean).join(' '), story.opposition || story.caution || '–'
    ]
  })
  const traceRows = traces.map(({ goal, steps }) => [
    teamName(r, goal.side),
    displayPlayer(goal.player, goal.no) || '미확인',
    matchClock(goal) || '–',
    steps.map((s) => s.label + ' ' + time(s.t, true)).join(' → ')
  ])
  const eventRows = list.map((e) => [
    time(e.t, true),
    time(e.known ?? e.t, true),
    matchClock(e) || '–',
    types[e.type],
    teamName(r, e.side),
    displayPlayer(e.player, e.no) || (e.track ? '추적 T' + e.track : '–'),
    e.reviewed ? '확인' : sources[e.source],
    e.note || '–'
  ])
  const confirmation =
    !partial && ed.confirmedBySheet && ed.final
      ? '경기표로 종료 확인'
      : !partial && ed.final
        ? '직접 종료 확인'
        : final
          ? '종료 자막'
          : '종료 확인'
  const conflict = final && score && label(final) !== label(score)
  const end = partial ? '현재 시각까지' : r.complete ? '선택 구간 처리 완료' : '분석 중단 · 일부 기록'
  const credit = creditLink(r)
  // Use the same frame prefix for the heat map, time chart and pose counters.
  const sample = partial
    ? {
        ...r,
        settings: { ...r.settings, end: Math.max(r.settings.start + 0.001, until) },
        frames: r.frames.slice(0, frameIndex(r.frames, until) + 1)
      }
    : r
  const pendingShirts = shirtSuggestions(r, ed, until).filter((h) => !h.linked && !h.dismissed)
  return `<article class="result">
    <div class="sv-overview">
    <small>경기 분석 리포트 · ${time(r.settings.start)} – ${partial ? time(until, true) : time(r.settings.end)} · ${end}</small>
    <h2>${versus}</h2>
    <div class="resultScore">${label(final || score)} <span>${final ? esc(winner) : '잠정 · 경기 종료 미확인'}</span></div>
    <p>중계 자막 ${label(observed)} &nbsp;·&nbsp; 기록 집계 ${label(score)} &nbsp;·&nbsp; ${confirmation} ${label(final)}</p>
    ${conflict ? '<p><strong>종료 점수와 기록 집계가 다릅니다.</strong> 누락되거나 중복된 득점을 확인하세요.</p>' : ''}
    <div class="metrics">${metric('경기 화면', time(t.play / r.fps, true))}${metric('공 위치 기록', t.ball + ' / ' + t.play)}
    ${metric('위치 변환', percent(t.map, t.play))}${metric('검토 대기', pending + '건')}</div>
    </div>
    <h3>팀별 기록</h3>
    ${table(['팀', '골', '슈팅', '패스', '소유 전환', '코너킥', '경고', '퇴장', '소유 추정', '비율'], teamRows)}
    ${unassignedShots ? `<p>팀을 구분하지 못한 슈팅 ${unassignedShots}건은 양 팀 합계에서 뺐습니다. 시간표에서 검토할 수 있습니다.</p>` : ''}
    <p>소유 비율은 소유팀을 구분한 ${secs(hold)}만 비교합니다. 소유 미확인 ${secs(t.unknown)}, 경기 외·제외 ${secs(t.ignored / r.fps)}입니다.</p>
    <h3>선수별 기록</h3>
    ${players.length ? table(playerHeader, playerRows) : '<p>선수 이름이나 등번호를 연결한 기록이 없습니다.</p>'}
    ${ed.lineup?.length ? '<p>입력한 선수 명단 ' + ed.lineup.length + '명 중 팀과 등번호 또는 이름으로 구분되는 선수만 연결했습니다. 화면 관측은 연결된 추적 번호가 실제로 보인 시간입니다.</p>' : ''}
    ${usesKickRoster(ed) ? `<p>등번호는 영상에서 별도로 검토하며 이름은 <a href="${esc(kickRoster.url)}" target="_blank" rel="noopener">튀르키예축구협회(TFF) 출전 명단</a>의 두 선수를 대조합니다. 명단은 경기 결과에 반영되지 않습니다.</p>` : ''}
    <p>자막 또는 직접 연결한 선수만 포함합니다. 골과 슈팅은 별개로 기록하며, 검토 전 후보와 확인한 항목을 합산했습니다. 0은 해당 기록이 없다는 뜻입니다.</p>
    ${pendingShirts.length ? `<p>유니폼에서 읽은 등번호 후보 ${pendingShirts.length}건은 확인 전이라 선수 기록에서 뺐습니다.</p>` : ''}
    ${attackRows.length ? '<h3>득점 직전 전술</h3>' +
      table(['전개 시작', '팀', '시간순 전개', '골문 앞에서 생긴 기회', '수비 과제'], attackRows,
        interactive ? attacks.map(({goal})=>goalReads.get(goal.id).from) : null) +
      '<p>득점 전에 보인 움직임을 정리했습니다. 슈팅 후보는 득점자나 도움을 확정하는 근거가 아닙니다.</p>' : ''}
    ${traceRows.length ? '<h3>득점 장면의 수집 순서</h3>' + table(['팀', '선수', '경기', '영상 시각별 근거'], traceRows) + '<p>직전 12초 동안 같은 화면에서 슈팅 후보가 하나일 때만 함께 표시합니다. 해당 슈팅의 득점 여부와 선수는 영상에서 확인하세요.</p>' : ''}
    ${partial ? '' : comparisonHTML(r, ed.reference)}
    ${observationHTML(sample, ed, list, time, percent, states)}
    ${poseSummary(sample, ed)}
    ${
      coaching.length
        ? '<h3>전술 계획과 리뷰</h3>' +
          table(
            ['영상 시각', '팀', '계획·분류', '지시와 메모'],
            coaching.map((n) => [time(n.at, true), n.team, n.title, n.detail]),
            interactive ? coaching.map((n) => n.at) : null
          ) +
          '<p>사용자가 지정한 계획과 의견입니다. 목표 위치는 105 × 68m 기준이며 추적 번호는 카메라 장면에 한정됩니다.</p>'
        : ''
    }
    <h3>기록 시간표</h3>
    ${eventRows.length ? table(['영상', '수집', '경기', '유형', '팀', '선수', '상태', '근거'], eventRows, interactive ? list.map((e) => e.t) : null) : '<p>표시할 기록이 없습니다.</p>'}
    <p>영상은 사건 후보나 첫 자막의 시각이고 수집은 근거가 모인 영상 시각입니다. 자막이 나타난 시각과 실제 득점 시각은 다를 수 있습니다. 경기장 위치는 평면 추정값입니다.</p>
    ${credit ? '<p>' + credit + '</p>' : ''}
    </article>`
}

export function reportFile(r, ed, until = Infinity, goalReads) {
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.settings.home)} vs ${esc(r.settings.away)} · 경기 리포트 · Mighty Sports</title><style>body{max-width:1120px;margin:4% auto;padding:0 20px}${reportStyle}</style><body>${resultHTML(r, ed, { until, goalReads })}</body></html>`
}

function cell(v) {
  let s = String(v ?? '').replaceAll('"', '""')
  if (typeof v !== 'number' && /^[\s\u0000-\u001f]*[=+@-]/.test(s)) s = "'" + s
  return '"' + s + '"'
}
function csvLine(row) {
  return row.map(cell).join(',') + '\r\n'
}
export function contactCSV(r, ed, until = Infinity) {
  const header = [
    '영상 초',
    '이전 근거 초',
    '카메라 장면',
    '자세 모델',
    '추가 대조',
    '추적 ID',
    '경합 상대 ID',
    '발목',
    '발목 X',
    '발목 Y',
    '공 X',
    '공 Y',
    '간격 / 선수 키',
    '판독'
  ]
  const rows = poseCounts(r, ed, until).items.map((f) => {
    const c = f.contact,
      row = f.joints.find((q) => q[0] === c.track),
      k = c.foot === 'L' ? 31 : 34
    return [
      f.t,
      c.prior,
      f.scene,
      modelName(f.pose),
      modelName(c.second),
      c.track,
      c.rival,
      c.foot === 'L' ? '왼쪽' : '오른쪽',
      row[k],
      row[k + 1],
      f.b[0],
      f.b[1],
      c.gap,
      touchLabel(f)
    ]
  })
  return '\uFEFF' + [header, ...rows].map(csvLine).join('')
}

export function* positionCSV(r, ed) {
  let block =
    '\uFEFF' +
    csvLine([
      '영상 초',
      '경기 시계',
      '장면',
      '상태',
      '종류',
      '추적 ID',
      '팀',
      '이름',
      '등번호',
      '화면 X',
      '화면 Y',
      '경기장 X(m)',
      '경기장 Y(m)',
      '소유 추정',
      '공 위치 근거'
    ])
  const kinds = { keeper: '골키퍼', player: '선수', ref: '심판' }
  const lookup = squad(r, ed)
  for (const frame of r.frames) {
    const f = reviewedFrame(frame, ed)
    const state = skipped(ed, f.t) ? 'skip' : f.state
    const head = [
      f.t,
      state === 'play' ? [f.period, f.clock].filter(Boolean).join(' ') : '',
      f.scene,
      states[state]
    ]
    if (state !== 'play' || (!f.p.length && !f.b.length && !f.ballReviewed))
      block += csvLine([...head, ...Array(11)])
    else {
      for (const p of f.p) {
        const person = playerOf(ed, p[0])
        const side = sideOf(ed, p[1], p[0])
        const info = lookup(side, person.name, person.no)
        block += csvLine([
          ...head,
          kinds[p[2]],
          p[0],
          p[2] === 'ref' ? '' : teamName(r, side),
          person.name || info?.name,
          person.no || info?.no,
          (p[3] + p[5]) / 2,
          p[6],
          p[7],
          p[8],
          f.owner === p[0] ? '예' : '',
          ''
        ])
      }
      if (f.b.length) block += csvLine([...head, '공', '', '', '', '', f.b[0], f.b[1], f.b[4], f.b[5], '', f.b[3]])
      else if (f.ballReviewed) block += csvLine([...head, '공', ...Array(9), 'removed'])
    }
    if (block.length > 128 * 1024) {
      yield block
      block = ''
    }
  }
  if (block) yield block
}

export function creditLink(r) {
  const url = r.credit?.url
  if (
    url ===
    'https://commons.wikimedia.org/wiki/File:37._Haftan%C4%B1n_En_%C4%B0yi_Gol%C3%BC_(2021-22_S%C3%BCper_Lig)_-_Mario_Balotelli_(Adana_Demirspor).webm'
  )
    return `예시 © beIN SPORTS Türkiye · <a href="${url}" target="_blank" rel="noopener">37. Haftanın En İyi Golü</a> · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a> · 7.2초 발췌·무음·H.264 변환`
  if (url === 'https://commons.wikimedia.org/wiki/File:LADIES_HIGHLIGHTS-_EVERTON_4-0_OXFORD.webm')
    return `예시 © Everton Football Club · <a href="${url}" target="_blank" rel="noopener">LADIES HIGHLIGHTS</a> · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a> · 무음·축소·프레임률 변경`
  if (url === 'https://archive.org/details/snafuinfinitysoccer-boys_090924-vs-wakefield')
    return `<a href="${url}" target="_blank" rel="noopener">Belmont Media Center · Belmont vs Wakefield</a> · 공개 경기 영상 · 무음`
  return ''
}

export const reportStyle =
  '.result{color:#162521;font:14px/1.6 system-ui, sans-serif}.result small,.result p{color:#566765;font-size:13px}.result h2{font-size:25px;margin:6px 0}.result h3{font-size:17px;margin:25px 0 8px}.resultScore{font-size:36px;font-weight:780;letter-spacing:-1px}.resultScore span{font-weight:650;font-size:15px;letter-spacing:0}.result .metrics{display:flex;gap:20px;flex-wrap:wrap;margin:15px 0;padding:16px 20px;background:#eef5ee;border-radius:12px}.result strong{display:block;font-size:18px}.result table{border-collapse:collapse;width:100%;text-align:left;font-size:13px}.result th,.result td{padding:9px 12px;border-bottom:1px solid #dbe2df;white-space:nowrap}.result th{background:#f0f4f1}.result .scroll{overflow-x:auto}.result td:last-child{white-space:normal;min-width:80px;overflow-wrap:anywhere}.result a{color:inherit}.observations .zonePlot{display:flex;align-items:center;flex-wrap:wrap;gap:16px;margin:20px 0 10px;break-inside:avoid}.observations .heat{flex:1 1 240px;width:100%;max-width:360px}.observations .zonePlot>div{flex:1 1 260px}.observations .zonePlot h3{margin:0 0 12px}.result h3{break-after:avoid}.result .scroll svg{display:block;break-inside:avoid}.result .warn{color:#a56619}@media print{.result table{font-size:10px}.result th,.result td{padding:5px;white-space:normal}.result .scroll{overflow:visible}.result tr{break-inside:avoid}}'

// Comparisons always use the raw automatic record. A reference cannot influence
// image inference or introduce a missed scorer into the event list.
const keyOf = (s) => (s || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase()
const minuteOf = (s) => String(s ?? '').replace(/['’′\s]/g, '')
const referenceName = (n) => typeof n === 'string' && n.trim().length > 0 && n.length <= 80
export function checkReference(sheet) {
  const bad = () => {
    throw Error('경기표 형식을 확인하세요. examples의 경기표 JSON을 참고하세요.')
  }
  if (
    !sheet ||
    sheet.format !== 'pitchlog-reference-1' ||
    !teamPair([sheet.home, sheet.away]) ||
    !referenceName(sheet.title) ||
    !pair(sheet.score)
  )
    bad()
  const aliases = sheet.teamAliases
  if (
    aliases != null &&
    (typeof aliases !== 'object' ||
      Array.isArray(aliases) ||
      !Object.entries(aliases).every(
        ([side, names]) =>
          ['H', 'A'].includes(side) && Array.isArray(names) && names.length <= 16 && names.every(referenceName)
      ))
  )
    bad()
  const home = new Set([sheet.home, ...(aliases?.H || [])].map(keyOf))
  if ([sheet.away, ...(aliases?.A || [])].some((a) => home.has(keyOf(a)))) bad()
  if (sheet.url) {
    try {
      const url = new URL(sheet.url)
      if (
        typeof sheet.url !== 'string' ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        sheet.url.length > 500
      )
        bad()
    } catch {
      bad()
    }
  }
  for (const [category, rows] of [
    ['players', sheet.players ?? []],
    ['goals', sheet.goals ?? []]
  ]) {
    if (!Array.isArray(rows) || rows.length > 200) bad()
    for (const item of rows) {
      if (!item || !['H', 'A'].includes(item.side)) bad()
      if (category === 'players') {
        if (!referenceName(item.name) || typeof item.no !== 'string' || !/^\d{1,3}$/.test(item.no)) bad()
      } else if (
        !referenceName(item.player) ||
        typeof item.minute !== 'string' ||
        !/^\d{1,3}(\+\d{1,2})?$/.test(minuteOf(item.minute))
      )
        bad()
    }
  }
  if (sheet.goals && ['H', 'A'].some((s, i) => sheet.goals.filter((g) => g.side === s).length !== sheet.score[i]))
    bad()
  return sheet
}
export function sameClubs(r, sheet) {
  // An alternate spelling must be explicitly assigned to the same side
  // in the independent sheet. Similar-looking team names are not enough.
  return ['home', 'away'].every((name, i) => {
    const aliases = sheet.teamAliases?.[i ? 'A' : 'H'] || []
    return [sheet[name], ...aliases].some((alias) => keyOf(r.settings[name]) === keyOf(alias))
  })
}
export function rosterNumber(sheet, side, name) {
  if (!name || !sheet?.players?.length) return ''
  const rows = sheet.players.filter((p) => p.side === side && keyOf(p.name) === keyOf(name))
  return rows.length === 1 ? rows[0].no : ''
}
export function compareReference(r, sheet) {
  checkReference(sheet)
  if (!sameClubs(r, sheet))
    throw Error('경기표의 팀명과 좌우 순서가 분석 기록과 다릅니다. 팀명 수정을 먼저 확인하세요.')
  const auto = events(r, empty())
  const predicted = tally(auto)
  const remaining = auto.filter((e) => e.type === 'goal').map((e) => ({ ...e }))
  const matches = (sheet.goals || []).map((expected) => ({ expected, actual: null, status: '미관측' }))
  // Match every exact pair before attempting weaker matches. A missed first goal
  // must not steal the same scorer's second goal later in the game.
  for (const status of ['일치', '득점자 확인', '시각 확인']) {
    for (const row of matches) {
      if (row.actual) continue
      const expected = row.expected
      const i = remaining.findIndex((e) => {
        if (e.side !== expected.side) return false
        const name = keyOf(e.player) === keyOf(expected.player)
        const minute = minuteOf(e.minute) === minuteOf(expected.minute)
        return status === '일치' ? name && minute : status === '득점자 확인' ? minute : name
      })
      if (i >= 0) {
        row.actual = remaining.splice(i, 1)[0]
        row.status = status
      }
    }
  }
  return {
    predicted,
    sameScore: predicted ? predicted.join() === sheet.score.join() : null,
    matches,
    exact: matches.filter((m) => m.status === '일치').length,
    extra: sheet.goals ? remaining : []
  }
}
export function attachReference(r, ed, sheet, { confirm = false } = {}) {
  const result = compareReference(r, sheet)
  const revised = { ...ed, reference: sheet, confirmedBySheet: false }
  if (ed.confirmedBySheet) revised.final = null
  if (confirm) {
    if (!r.complete || !r.frames.length) throw Error('완료된 분석 기록만 경기표로 종료 확인할 수 있습니다.')
    if (!result.sameScore || result.extra.length || result.exact !== result.matches.length)
      throw Error('영상 분석과 경기표가 일치하지 않습니다. 누락이나 차이가 있는 항목을 확인하세요.')
    const score = tally(events(r, ed))
    if (
      score?.join() !== sheet.score.join() ||
      (r.finish && r.finish.score.join() !== sheet.score.join()) ||
      (revised.final && revised.final.join() !== sheet.score.join())
    )
      throw Error('현재 기록 또는 기존 종료 점수와 경기표가 다릅니다.')
    revised.final = [...sheet.score]
    revised.confirmedBySheet = true
  }
  return revised
}
export function comparisonHTML(r, sheet) {
  if (!sheet) return ''
  checkReference(sheet)
  const heading = sheet.url
    ? `<a href="${esc(sheet.url)}" target="_blank" rel="noopener noreferrer">${esc(sheet.title)}</a>`
    : esc(sheet.title)
  if (!sameClubs(r, sheet))
    return `<h3>경기표 대조 · 보류</h3><p>${heading} · 팀명이나 순서가 변경되어 대조를 중지했습니다.</p>`
  const v = compareReference(r, sheet)
  const headline = v.sameScore === null ? '영상 점수 미확인' : v.sameScore ? '점수 일치' : '점수 차이'
  const player = (e) => (e ? esc([matchClock(e), e.player].filter(Boolean).join(' ') || '신원 미확인') : '–')
  const expected = (e) => esc([teamName(r, e.side), minuteOf(e.minute) + '′', e.player].join(' · '))
  const body = v.matches
    .map(
      ({ actual, expected: e, status }) =>
        `<tr><td>${expected(e)}</td><td>${player(actual)}</td><td>${status}</td></tr>`
    )
    .concat(v.extra.map((e) => `<tr><td>–</td><td>${player(e)}</td><td>추가 관측</td></tr>`))
    .join('')
  return `<section class="reference"><h3>경기표 대조 · ${headline}</h3>
    <p>${heading}</p>
    <p>자동 기록 ${v.predicted?.join(' – ') ?? '미확인'} &nbsp;·&nbsp; 경기표 ${sheet.score.join(' – ')}${sheet.goals ? ' &nbsp;·&nbsp; 팀·득점자·시각 일치 ' + v.exact + '/' + v.matches.length + '건' : ' &nbsp;·&nbsp; 점수만 대조'}</p>
    ${body ? `<div class="scroll"><table><thead><tr><th>경기표</th><th>자동 기록</th><th>결과</th></tr></thead><tbody>${body}</tbody></table></div>` : ''}
    <p>직접 수정하기 전의 영상 분석값을 대조합니다. ${sheet.players?.length ? '명단에서 팀과 이름이 유일하게 일치한 선수의 등번호를 보충합니다.' : ''}</p></section>`
}
