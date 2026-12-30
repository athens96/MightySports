import { readField } from './defense-map.mjs'
import { emptyVision } from './observations.mjs'
import { opposite } from './lineup.mjs'
import { integer, ongoing, outcomes, stealAttempt, timestamp } from './scoring.mjs'
import { baseballTactics } from './tactics.mjs'
import { hardStops, indexReport, latest } from './time-index.mjs'

export const gamePlans = {
  start: {
    name: '빠른 1루 출발',
    timed: true,
    method: '스윙·번트 자세 또는 타구 관측부터 타자 주루 시작까지 두 동작이 연결된 장면만 비교합니다.',
    hint: '홈을 떠나는 첫발과 수비의 첫 송구를 함께 보세요.'
  },
  bunt: {
    name: '번트 시도',
    method: '번트 자세 또는 스윙이 보인 플레이 중 번트 자세의 비율입니다. 희생번트 성공 여부는 따로 확인하세요.',
    hint: '배트를 내미는 시점과 선행 주자의 출발을 비교하세요.'
  },
  cover: {
    name: '2루 커버',
    defense: true,
    timed: true,
    method: '2루 접근과 커버가 함께 보인 경우 두 움직임의 시작 시차를 봅니다. 수비가 앞서면 목표 안에 듭니다.',
    hint: '유격수와 2루수 중 누가 먼저 베이스를 지키는지 확인하세요.'
  },
  reach: {
    name: '안타·사사구로 출루',
    record: true,
    method:
      '직접 기록한 완료 타석 중 안타·볼넷·고의4구·사구 비율입니다. 단타와 실책을 구분하지 못한 타석은 보류합니다.',
    hint: '다음 타자의 타구 방향과 주자가 밟은 베이스를 확인하세요.'
  },
  extra: {
    name: '장타 공략',
    record: true,
    method: '직접 기록한 완료 타석 중 2루타·3루타·홈런의 비율입니다.',
    hint: '장타가 나온 코스와 타자의 스윙 궤적을 다시 보세요.'
  },
  control: {
    name: '사사구 억제',
    record: true,
    defense: true,
    method: '상대의 완료 타석 중 볼넷·고의4구·사구를 내주지 않은 비율입니다. 직접 기록한 타석만 씁니다.',
    hint: '볼이 앞선 카운트에서 다음 투구와 포수 위치를 확인하세요.'
  },
  steal: {
    name: '도루 성공',
    record: true,
    method: '직접 기록한 도루와 도루 실패 중 성공 비율입니다. 주루 동작만으로 판정하지 않습니다.',
    hint: '투수의 첫 동작부터 포수 송구와 주자의 슬라이딩까지 비교하세요.'
  },
  stop: { name: '계획 종료', method: '이 시점부터 선택한 팀의 작전 평가를 멈춥니다.' }
}
export const planSides = ['both', 'away', 'home']

// The short clips have measured motion, with simulated scoreboard captions on
// practice only. Never put demo data or plan results into the capture ledger.
export function exampleRecord(example, sourceType) {
  const { actions, ...sample } = JSON.parse(JSON.stringify(example))
  return {
    ...sample,
    version: 1,
    example: true,
    sourceType,
    activeMs: sample.spans.reduce((n, s) => n + (s.kind === 'active' ? s.end - s.start : 0), 0),
    analysis: { plays: [], tracks: [], vision: { ...emptyVision(), events: actions } }
  }
}

// A local file may already contain plans and manual scorings before any
// frames have been analysed. Keep the review range separate from sourceMs.
export function reviewEnd(d) {
  if (d.game) return 0
  return Math.max(
    d.sourceMs,
    d.recording?.durationMs ?? 0,
    d.analysis?.revisions?.at(-1)?.known ?? 0,
    d.analysis?.plays?.at(-1)?.ms ?? 0
  )
}

export function readPlans(plans) {
  const bad = () => new Error('야구 작전의 적용 시각, 팀, 목표와 메모를 확인하세요.')
  if (!Array.isArray(plans) || plans.length > 1000) throw bad()
  const last = new Map()
  return plans
    .map((p) => {
      if (
        !timestamp(p?.ms) ||
        typeof p.kind !== 'string' ||
        !Object.hasOwn(gamePlans, p.kind) ||
        !planSides.includes(p.side) ||
        p.ms <= (last.get(p.side) ?? -1) ||
        !integer(p.target, 1, 100) ||
        !integer(p.limitMs, 50, 10000) ||
        typeof p.note !== 'string' ||
        p.note.length > 160
      )
        throw bad()
      last.set(p.side, p.ms)
      const { ms, side, kind, target, limitMs, note } = p
      const field = p.field !== undefined ? readField(p.field) : null
      return { ms, side, kind, target, limitMs, note, ...(field && kind !== 'stop' ? { field } : {}) }
    })
    .sort((a, b) => a.ms - b.ms || planSides.indexOf(a.side) - planSides.indexOf(b.side))
}

export function setPlan(analysis, plan) {
  const [row] = readPlans([plan])
  const plans = (analysis.plans ?? []).filter((p) => p.ms !== row.ms || p.side !== row.side)
  analysis.plans = readPlans([...plans, row].sort((a, b) => a.ms - b.ms))
}

export function planAt(analysis, side, ms) {
  const p = analysis.plans?.findLast((p) => p.side === side && p.ms <= ms)
  return !p || p.kind === 'stop' ? null : p
}

// Replay edits by discovery time, including multiple edits at a single tick.
// Only manually scored results belong in the plan denominator.
export function playsKnownBy(analysis, until) {
  if (!analysis.revisions || until === Infinity) return (analysis.plays ?? []).filter((p) => p.ms <= until)
  const current = new Map()
  for (const { previous, play, known } of analysis.revisions) {
    if (known > until) break
    if (previous) current.delete(JSON.stringify(previous))
    if (play && play.ms <= until) current.set(JSON.stringify(play), play)
  }
  return [...current.values()].sort((a, b) => a.ms - b.ms)
}

function observed(card, index) {
  const events = card.events
  const find = (kind) => events.find((e) => e.kind === kind)
  const withSignal = (key) => events.find((e) => e.signals.includes(key))
  const pitch = find('pitch')
  const contact = find('contact'),
    swing = find('swing'),
    bunt = find('bunt')
  const rows = []
  const pair = (kind, a, b) => {
    if (!a || !b) return
    const duration = b.ms - a.ms
    if (kind === 'start' && duration < 0) return
    const label =
      (kind === 'start'
        ? (a === bunt ? '번트 자세' : a === swing ? '스윙' : '타구 후보') + ' → 타자 출발'
        : '2루 접근 → 커버') +
      ' · ' +
      (duration < 0 ? '수비가 ' : '') +
      (Math.abs(duration) / 1000).toFixed(2) +
      '초' +
      (duration < 0 ? ' 먼저' : '')
    rows.push({ kind, label, ms: a.ms, duration, ids: [a.id, b.id] })
  }
  pair('start', contact ?? bunt ?? swing, withSignal('batterRun'))
  pair('cover', withSignal('towardSecond'), withSignal('coverSecond'))
  const bat = bunt ?? swing
  if (bat) rows.push({ kind: 'bunt', ms: bat.ms, ok: !!bunt, label: bunt ? '번트 자세' : '스윙', ids: [bat.id] })
  for (const row of rows) {
    const sources = events.filter((e) => row.ids.includes(e.id))
    const sides = new Set(
      [pitch, ...sources]
        .filter(Boolean)
        .map((e) => index.at(e.ms).side)
        .filter(Boolean)
    )
    if (sides.size > 1) continue
    row.side = sides.size ? [...sides][0] : null
    row.candidate = sources.some((e) => e.review !== 'accept')
    row.card = card
  }
  return rows.filter((r) => Object.hasOwn(r, 'side'))
}

function scored(p) {
  const { code, ms, side, batter, pitcher } = p
  const row = (kind, ok) => ({
    kind,
    ok,
    side,
    ms,
    play: p,
    label:
      (kind === 'control' ? pitcher || '투수 미확인' : kind === 'steal' ? p.runner || '주자 미확인' : batter) +
      ' · ' +
      outcomes[code]
  })
  if (stealAttempt(code)) return [row('steal', code === 'SB')]
  if (ongoing(code)) return []
  const extra = ['2B', '3B', 'HR'].includes(code)
  const walk = ['BB', 'IBB', 'HBP'].includes(code)
  const results = [row('extra', extra), row('control', !walk)]
  if (code !== 'REACH') results.push(row('reach', extra || walk || code === '1B'))
  return results
}

export function comparePlans(d, until = Infinity) {
  const analysis = d.analysis ?? {}
  const index = indexReport(d)
  const cards = baseballTactics(analysis.vision?.events ?? [], d.spans, until)
  const plays = playsKnownBy(analysis, until).filter((p) => !hardStops.has(index.spanAt(p.ms)?.kind))
  const periods = { both: [], home: [], away: [] },
    rows = []
  for (const plan of analysis.plans ?? []) {
    if (plan.ms > until) continue
    const prev = periods[plan.side].at(-1)
    if (prev) prev.end = plan.ms
    const row = { plan, ms: plan.ms, items: [], end: null }
    periods[plan.side].push(row)
    if (plan.kind !== 'stop') rows.push(row)
  }
  function add(item) {
    const team = gamePlans[item.kind].defense ? opposite(item.side) : item.side
    for (const side of team ? [team, 'both'] : ['both']) {
      const row = latest(periods[side], 'ms', item.ms)
      if (row?.plan.kind !== item.kind) continue
      row.items.push({ ...item, team, ok: item.ok ?? item.duration <= row.plan.limitMs })
    }
  }
  if (rows.length) {
    for (const card of cards) for (const item of observed(card, index)) add(item)
    for (const p of plays) for (const item of scored(p)) add(item)
  }
  for (const row of rows) {
    const { items } = row
    items.sort((a, b) => a.ms - b.ms)
    row.n = items.length
    row.ok = items.filter((i) => i.ok).length
    row.candidates = items.filter((i) => i.candidate).length
    row.rate = row.n ? Math.round((row.ok * 1000) / row.n) / 10 : null
    row.met = row.n ? row.ok * 100 >= row.n * row.plan.target : null
  }
  return { rows, cards, plays, index }
}
