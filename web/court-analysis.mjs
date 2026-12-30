import { readCourt, revisions, correctFrame, currentFrame, validateFrame, toCsv } from './court-schema.mjs'
import { connected, located, movement, fraction, clamp, avg } from './court-math.mjs'
import { Hoops, basketContext } from './court-hoops.mjs'
import { planProgress, planFor, phases, presets, reviewDesigns, placementStatus } from './court-plan.mjs'
import { Tennis, tennisContext, phasesTennis, contactPosition } from './court-tennis.mjs'

export const eventNames = {
  gap: '공백 구간 패스 검토',
  pass: '패스',
  change: '점유 변화',
  drive: '페인트존 진입',
  kickout: '킥아웃',
  reversal: '반대편 전환',
  givego: '기브앤고',
  extra: '추가 패스',
  break: '속공',
  screen: '온볼 스크린',
  roll: '픽앤롤',
  pop: '픽앤팝',
  switch: '수비 스위치',
  shot: '슛 접근',
  stroke: '타구',
  cross: '크로스코트',
  line: '다운더라인',
  middle: '중앙 등 다른 코스',
  approach: '네트 접근',
  return: '리턴',
  serve: '서브',
  plusOne: '서브 후 첫 공',
  rally: '연속 랠리',
  recovery: '복귀',
  landing: '착지 확인',
  poach: '포치',
  wing: '좌우 이동 유도'
}
export const verdictNames = { keep: '확인', reject: '제외', pending: '후보' }
const blank = { t: 0, players: [], ball: null, status: 'empty', scene: 0, rims: [], attack: 0 }

export class CourtHistory {
  constructor(d) {
    this.record = d
    this.frames = []
    this.events = []
    this.rev = revisions(d.edits)
    this.keys = new Set()
    this.previous = null
    this.basketball = d.sport === 'basketball'
    this.engine = this.basketball
      ? new Hoops((e) => this.emit(e))
      : new Tennis((e) => this.emit(e), d.config.match, d.config.fps ?? d.fps)
    for (const sample of d.frames) this.add(sample)
  }
  emit(raw) {
    const key = [raw.kind, raw.t.toFixed(4), raw.id, raw.to ?? '', raw.known.toFixed(4)].join('/')
    const verdict = this.rev.verdict.get(key) ?? 'pending'
    if (!this.keys.has(key)) {
      this.keys.add(key)
      const title =
        raw.exchange && !raw.exchange.usable
          ? '타점 사이 관측 부족'
          : raw.exchange?.phase === 'serve'
            ? '서브 → 리턴'
            : raw.kind==='middle' && raw.path?.length===2 ? contactPosition(raw.path).title : eventNames[raw.kind]
      const promoted = raw.kind === 'gap' && verdict === 'keep'
      this.events.push({
        ...raw,
        key,
        title,
        verdict,
        scene: this.current.scene,
        q: clamp(raw.q ?? 0.5, 0, 1),
        ...(promoted ? { kind: 'pass', manual: true, title: '직접 확인한 패스 · 시각 미확인' } : {})
      })
    }
    return verdict !== 'reject'
  }
  add(sample) {
    const f = correctFrame(sample, this.rev, this.record.config.attack || 0)
    this.current = f
    if (!connected(this.previous, f)) this.engine?.reset()
    if (f.status === 'play') this.engine?.step(f)
    this.frames.push(f)
    this.previous = f
    return f
  }
  push(sample) {
    validateFrame(sample, this.previous?.t ?? -1)
    this.record.frames.push(sample)
    this.record.duration = Math.max(this.record.duration, sample.t)
    return this.add(sample)
  }
}
export const chronicle = (d) => new CourtHistory(readCourt(d))

function observePlayers(people, f, alias) {
  if (f.status !== 'play' && f.status !== 'unmapped') return
  for (const p of f.players) {
    const id = p.id
    if (!people.has(id))
      people.set(id, {
        id,
        name: alias.get(id) || id,
        side: p.side,
        first: f.t,
        count: 0,
        seconds: 0,
        travel: 0,
        sent: 0,
        received: 0,
        controls: 0,
        strokes: 0,
        pressured: 0,
        pressureChecks: 0,
        netSeconds: 0,
        nearNet: 0,
        flanks: 0,
        observed: 0,
        actions: {},
        votes: { A: 0, B: 0 }
      })
    const x = people.get(id)
    x.count++
    if (p.side !== '?') x.votes[p.side]++
    if (located(p)) {
      x.observed++
      if (Math.abs(p.x - 11.885) < 4.5) x.nearNet++
      if (Math.abs(p.y - 5.485) > 2.35) x.flanks++
      if (connected(x.frame, f) && f.t - x.frame.t <= 0.4) {
        const dt = f.t - x.frame.t
        const d = movement(x.last, p, dt)
        if (d != null) {
          x.seconds += dt
          if (Math.abs(p.x - 11.885) < 4.5) x.netSeconds += dt
          if (f.control === id && x.frame.control === id) x.controls += dt
        }
      }
      // A short stride reduces the contribution from jitter in a stationary box.
      if (!x.anchor || !connected(x.frame, f) || f.t - x.frame.t > 0.4) x.anchor = { t: f.t, p }
      else if (f.t - x.anchor.t >= 0.23) {
        const d = movement(x.anchor.p, p, f.t - x.anchor.t)
        if (d != null && d > 0.3) x.travel += d
        x.anchor = { t: f.t, p }
      }
    }
    x.last = p
    x.frame = f
    x.lastAt = f.t
  }
}

function roster(observed, events) {
  const people = new Map()
  for (const [id, p] of observed) people.set(id, { ...p, actions: {} })
  for (const e of events) {
    const x = people.get(e.id),
      dest = people.get(e.to)
    if (!x) continue
    x.actions[e.kind] = (x.actions[e.kind] || 0) + 1
    if (e.kind === 'pass') {
      x.sent++
      if (dest) dest.received++
      const gap = e.pass?.arrivalSpace
      if (gap != null && dest) {
        dest.pressureChecks++
        if (gap < 1.5) dest.pressured++
      }
    }
    if (e.kind === 'stroke' || e.kind === 'serve') x.strokes++
  }
  return Array.from(people.values(), (r) => {
    const { frame, anchor, last, votes, ...out } = r
    return {
      ...out,
      side: votes.A === votes.B ? '?' : votes.A > votes.B ? 'A' : 'B',
      last: located(last) ? { x: last.x, y: last.y } : null
    }
  }).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
}

export function screenSummary({ samples, players, ball }) {
  return `화면 추적 ${samples}장 중 선수 관측 ${players}장 · 공 관측 ${ball}장`
}

function availability() {
  const screen = { samples: 0, players: 0, ball: 0 }
  let samples = 0,
    mapped = 0,
    ball = 0,
    control = 0,
    players = 0,
    teams = 0,
    gaps = 0,
    missing = null,
    playable = 0,
    prior = null,
    observed = 0,
    start = 0
  const limits = []
  function finish(at, target = limits) {
    if (missing != null) {
      const length = at - missing
      if (length >= 0.42) {
        target.push({ t: missing, end: at, length })
        target.sort((a, b) => b.length - a.length)
        if (target.length > 5) target.pop()
      }
      if (target === limits) missing = null
    }
  }
  function add(f) {
    if (!samples) start = f.t
    samples++
    if (!connected(prior, f)) {
      if (prior && prior.status === 'play') gaps++
      if (prior) finish(prior.t)
    } else observed += f.t - prior.t
    prior = f
    if (f.status === 'unmapped') {
      playable++
      screen.samples++
      if (f.players.length) screen.players++
      if (f.ball) screen.ball++
    }
    if (f.status !== 'play') return
    mapped++
    playable++
    if (f.ball) {
      ball++
      finish(f.t)
    } else missing ??= f.t
    if (f.control || f.contact) control++
    for (const p of f.players) {
      players++
      if (p.side !== '?') teams++
    }
  }
  function report() {
    const visible = limits.slice()
    if (prior) finish(prior.t, visible)
    const duration = samples > 1 ? prior.t - start : 0
    return {
      samples,
      mapped,
      screen: { ...screen },
      playable,
      observed,
      ball,
      control,
      players,
      gaps,
      teamRate: fraction(teams, players),
      ballRate: fraction(ball, mapped),
      mapRate: fraction(mapped, samples),
      controlRate: fraction(control, mapped),
      hz: duration > 0 ? (samples - 1) / duration : null,
      longest: visible[0]?.length ?? 0,
      missing: visible
    }
  }
  return { add, report }
}

// Samples in a CourtHistory are append-only. Corrections create a new
// history. This cursor can therefore advance in place while playing a game.
const cursors = new WeakMap()
function progress(history, from, index, side, phase) {
  const { record, frames } = history
  const { config: settings, since, prior } = phase
  const key = JSON.stringify([side, record.config.match, settings, since, prior])
  let start = Math.max(0, currentFrame(frames, from))
  if (frames[start]?.t < from) start++
  let c = cursors.get(history)
  if (!c || c.start !== start || c.key !== key || c.index > index) {
    c = {
      start,
      index: start - 1,
      key,
      people: new Map(),
      coverage: availability(),
      plan: planProgress(settings, side, record.sport, record.config.match),
      previous: prior == null ? null : planProgress(settings, side, record.sport, record.config.match)
    }
    cursors.set(history, c)
  }
  for (let i = c.index + 1; i <= index; i++) {
    const f = frames[i]
    observePlayers(c.people, f, history.rev.alias)
    c.coverage.add(f)
    if (i > start) {
      const a = frames[i - 1]
      if (a.t >= since) c.plan.between(a, f)
      else if (prior != null && a.t >= prior) c.previous.between(a, f)
    }
    c.index = i
  }
  return c
}

function phaseWindow(record, stages, from) {
  const { t, plan } = stages.at(-1)
  const earlier = stages.at(-2)
  return {
    since: t,
    from: Math.max(t, from),
    config: planFor(record.sport, plan),
    prior: earlier && from < t ? Math.max(earlier.t, from) : null
  }
}

function comparison(phase, until, active, before) {
  const { since, from, prior, config } = phase
  const rows = active.rows.map((row, i) => {
    const prev = before?.rows[i]
    return { ...row, delta: row.ready && prev?.ready ? row.ratio - prev.ratio : null }
  })
  return {
    ...active,
    rows,
    config,
    since,
    from,
    until,
    previous: before ? { since: prior, until: since, rows: before.rows } : null
  }
}

function assess(history, events, tracker, phase, until, closed) {
  const at = (t) => history.frames[currentFrame(history.frames, t)]
  const current = events.filter((e) => e.t >= phase.from && (closed ? e.known < until : e.known <= until))
  // Do not assign a delayed reception or rally to the wrong instruction.
  const prev = tracker.previous?.report(
    events.filter((e) => e.t >= phase.prior && e.known < phase.since),
    at
  )
  return comparison(phase, until, tracker.plan.report(current, at), prev)
}

export function inspectCourt(history, t = Infinity, { from = 0, side = 'A', confirmed = false } = {}) {
  const index = currentFrame(history.frames, t)
  const now = history.frames[index] ?? blank
  const phase = phaseWindow(history.record, phases(history.record, side, now.t), from)
  const cursor = progress(history, from, index, side, phase)
  const reviewed = history.events.filter((e) => e.t >= from && e.known <= t + 1e-7)
  const events = reviewed.filter(
    (e) => e.kind !== 'gap' && (confirmed ? e.verdict === 'keep' : e.verdict !== 'reject')
  )
  const players = roster(cursor.people, events)
  const coverage = cursor.coverage.report()
  const notes = history.record.notes.filter((n) => n.t >= from && n.t <= t)
  const context = history.basketball
    ? basketContext(now, side)
    : tennisContext(now, side, history.record.config.match)
  const plan = assess(history, events, cursor, phase, now.t, false)
  const exchanges = events
    .filter((e) => e.exchange)
    .map((e) => ({ ...e.exchange, known: e.known, key: e.key, verdict: e.verdict }))
  return {
    now,
    from,
    until: Math.min(t, history.record.duration),
    confirmed,
    index,
    side,
    players,
    coverage,
    context,
    events,
    reviewed,
    notes,
    plan,
    exchanges
  }
}

export function rallySummary(exchanges, side, id) {
  const all = exchanges.filter((e) => e.side === side && (!id || id === e.from))
  const active = all.filter((e) => e.usable)
  const choices = active.filter((e) => e.phase !== 'serve')
  const movements = choices.map((x) => x.receiverMove).filter(Number.isFinite)
  const recoveries = choices.map((x) => x.miss).filter(Number.isFinite)
  const count = (kind) => choices.filter((e) => e.kind === kind).length
  return {
    total: all.length,
    held: all.length - active.length,
    choices: choices.length,
    serves: active.length - choices.length,
    returns: choices.filter((e) => e.phase === 'return').length,
    plusOne: choices.filter((e) => e.phase === 'plusOne').length,
    cross: count('cross'),
    line: count('line'),
    middle: count('middle'),
    compared: choices.filter((e) => e.changed != null).length,
    changed: choices.filter((e) => e.changed).length,
    movements: movements.length,
    receiverMean: avg(movements),
    recoveries: recoveries.length,
    errorMean: avg(recoveries)
  }
}

export function exchangeCSV(report) {
  const number = (v) => (Number.isFinite(v) ? v.toFixed(3) : '')
  return toCsv([
    [
      '팀',
      '장면',
      '단계',
      '보냄',
      '받음',
      '출발(초)',
      '다음 타점(초)',
      '판독(초)',
      '타점 간격(초)',
      '코스',
      '직전 코스',
      '변화',
      '상대 횡이동(m)',
      '복귀 오차(m)',
      '공 표본 비율',
      '최대 공백(초)',
      '근거',
      '검토'
    ],
    ...report.exchanges.map((q) => [
      q.side,
      q.scene,
      phasesTennis[q.phase],
      q.from,
      q.to,
      q.sent,
      q.received,
      q.known,
      number(q.seconds),
      q.usable ? eventNames[q.kind] : '보류',
      eventNames[q.previous] || '',
      q.changed == null ? '' : q.changed ? '전환' : '유지',
      number(q.receiverMove),
      number(q.miss),
      number(q.coverage),
      number(q.gap),
      q.observed ? '연속 관측' : q.bothMarked ? '직접 지정' : '공백',
      verdictNames[q.verdict]
    ])
  ])
}

export function planTable(history, side, { until = Infinity, confirmed = false } = {}) {
  const { record, frames } = history
  if (!frames.length || until < frames[0].t) return []
  const end = frames[currentFrame(frames, until)].t
  const stages = phases(record, side, end)
  const accepted = history.events.filter((e) => (confirmed ? e.verdict === 'keep' : e.verdict !== 'reject'))
  return stages.map((entry, i) => {
    const phase = phaseWindow(record, stages.slice(Math.max(0, i - 1), i + 1), frames[0].t)
    const next = stages[i + 1]
    const stop = next?.t ?? end
    const tracker = () => planProgress(phase.config, side, record.sport, record.config.match)
    const pair = { plan: tracker(), previous: i ? tracker() : null }
    for (
      let n = currentFrame(frames, phase.prior ?? phase.since) + 1;
      n < frames.length && frames[n].t <= stop;
      n++
    ) {
      const a = frames[n - 1]
      const target = a.t < entry.t ? pair.previous : pair.plan
      target.between(a, frames[n])
    }
    return assess(history, accepted, pair, phase, stop, !!next)
  })
}

export function planCsv(history, opts = {}) {
  const { record } = history
  const number = (v) => (Number.isFinite(v) ? v.toFixed(3) : '')
  const pct = (v) => (Number.isFinite(v) ? number(v * 100) : '')
  const rows = [
    [
      '팀',
      '계획 시작(초)',
      '종료(초)',
      '기본 전술',
      '항목',
      '기준',
      '단위',
      '충족',
      '관측',
      '보류',
      '목표(%)',
      '비율(%)',
      '판정',
      '이전 구간 동일 기준(%)',
      '차이(%p)',
      '첫 미달(초)',
      '첫 달성(초)'
    ]
  ]
  for (const [i, side] of ['A', 'B'].entries()) {
    for (const p of planTable(history, side, opts)) {
      p.rows.forEach((r, j) =>
        rows.push([
          record.teams[i],
          p.since,
          p.until,
          presets[record.sport][p.config.preset].name,
          r.title,
          r.label,
          r.unit,
          number(r.ok),
          number(r.total),
          number(r.skip),
          pct(r.target),
          pct(r.ratio),
          !r.ready ? '표본 부족' : r.met ? '달성' : '미달',
          pct(p.previous?.rows[j]?.ratio),
          pct(r.delta),
          r.firstMiss,
          r.firstHit
        ])
      )
    }
  }
  const designs = reviewDesigns(history, { until: opts.until, collecting: opts.collecting })
  if (designs.length) {
    const extra = [
      '선수 번호',
      '표시 이름',
      '목표 X(m)',
      '목표 Y(m)',
      '허용 반경(m)',
      '잔여 거리(m)',
      '마지막 관측(초)',
      '코치 메모'
    ]
    rows[0].push(...extra)
    for (const row of rows.slice(1)) row.push(...Array(extra.length).fill(''))
    for (const d of designs)
      for (const p of d.rows) {
        const result =
          p.met == null
            ? d.status === 'ready'
              ? placementStatus.missing
              : placementStatus[d.status]
            : p.met
              ? '도달'
              : '미달'
        rows.push([
          record.teams[d.side === 'A' ? 0 : 1],
          d.t,
          number(d.end),
          '선수 배치',
          d.seconds + '초 뒤',
          '목표 반경 ' + d.radius + 'm 이내',
          '명',
          p.met == null ? '' : Number(p.met),
          Number(p.met != null),
          Number(p.met == null),
          '',
          '',
          result,
          '',
          '',
          '',
          '',
          p.id,
          history.rev.alias.get(p.id) ?? '',
          number(p.target.x),
          number(p.target.y),
          number(d.radius),
          number(p.distance),
          p.distance == null ? '' : number(d.at),
          d.note
        ])
      }
  }
  return toCsv(rows)
}

export function eventCsv(report) {
  const withPass = report.reviewed.some((e) => e.pass)
  const fields = [
    '패스 출발(초)',
    '수신(초)',
    '패스한 선수',
    '받은 선수',
    '출발 간격(m)',
    '수신 간격(m)',
    '받은 선수 이동(m)',
    '출발 수비',
    '수신 수비'
  ]
  const fmt = (v) => (Number.isFinite(v) ? v.toFixed(2) : '')
  return toCsv([
    [
      '장면(초)',
      '수집(초)',
      '팀',
      '판정',
      '전술',
      '선수',
      '연결',
      '근거',
      '검토할 선택',
      ...(withPass ? fields : [])
    ],
    ...report.reviewed.map((e) => {
      const p = e.pass
      const extra = p
        ? [
            p.release,
            p.received,
            p.from,
            p.to,
            fmt(p.initialSpace),
            fmt(p.arrivalSpace),
            fmt(p.moved),
            p.initialMark ?? '',
            p.finalMark ?? ''
          ]
        : fields.map(() => '')
      return [
        e.t,
        e.known,
        e.side,
        verdictNames[e.verdict],
        e.title,
        e.id,
        e.to || '',
        e.evidence.join(' / '),
        e.advice,
        ...(withPass ? extra : [])
      ]
    })
  ])
}

export function rosterCsv(report, sport) {
  const basket = sport === 'basketball'
  return toCsv([
    [
      'ID',
      '표시명',
      '팀',
      '첫 관측(초)',
      '끝 관측(초)',
      '좌표 표본',
      '연결 시간(초)',
      '이동 추정(m)',
      ...(basket
        ? ['제어 관측(초)', '보낸 패스', '받은 패스', '수비 1.5m 이내', '수신 공간 비교 횟수']
        : ['타구', '네트 근처(초)', '바깥쪽 표본'])
    ],
    ...report.players.map((p) => [
      p.id,
      p.name,
      p.side,
      p.first,
      p.lastAt,
      p.observed,
      p.seconds.toFixed(2),
      p.observed ? p.travel.toFixed(2) : '',
      ...(basket
        ? [p.controls.toFixed(2), p.sent, p.received, p.pressured, p.pressureChecks]
        : [p.strokes, p.netSeconds.toFixed(2), p.flanks])
    ])
  ])
}
