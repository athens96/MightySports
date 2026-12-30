import { currentFrame, validateDesigns } from './court-schema.mjs'
import { hoopShape } from './court-hoops.mjs'
import { tennisShape, recoveryTarget } from './court-tennis.mjs'
import { clamp, connected, dist, fraction, located, one, other, team } from './court-math.mjs'

export const planFields = {
  basketball: {
    width: ['최소 공격 폭', 5, 14, 0.5, 'm'],
    space: ['동료 최소 간격', 1, 5, 0.25, 'm'],
    open: ['수신 시 수비와 간격', 0.5, 4, 0.25, 'm'],
    standard: ['각 항목 목표 비율', 20, 95, 5, '%']
  },
  tennis: {
    offset: ['복귀 지점 허용 오차', 0.5, 4, 0.25, 'm'],
    spread: ['복식 좌우 간격', 2, 8, 0.5, 'm'],
    cross: ['대각선 교환 목표', 10, 90, 5, '%'],
    net: ['네트 근처 시간 목표', 5, 90, 5, '%'],
    standard: ['복귀·간격 목표 비율', 20, 95, 5, '%']
  }
}
export const presets = {
  basketball: {
    spread: { name: '넓은 전개', width: 10, space: 2.5, open: 1.75, standard: 65 },
    cut: { name: '컷과 연계', width: 8.5, space: 1.75, open: 1.25, standard: 60 },
    corner: { name: '외곽 공간 확보', width: 11, space: 3, open: 2.25, standard: 70 }
  },
  tennis: {
    cross: { name: '크로스 중심', offset: 1.5, spread: 4, cross: 60, net: 10, standard: 65 },
    approach: { name: '네트 전진', offset: 2, spread: 4.5, cross: 35, net: 35, standard: 60 },
    pair: { name: '복식 네트 장악', offset: 1.75, spread: 5, cross: 45, net: 55, standard: 65 }
  }
}
export function planFor(sport, option = {}) {
  const key = typeof option === 'string' ? option : option?.preset
  const catalog = presets[sport]
  const preset = Object.hasOwn(catalog, key) ? key : Object.keys(catalog)[0]
  const plan = { preset }
  for (const [k, [, min, max]] of Object.entries(planFields[sport])) {
    plan[k] = clamp(Number.isFinite(option?.[k]) ? option[k] : catalog[preset][k], min, max)
  }
  return plan
}

export function phases(record, side, until = Infinity) {
  const fallback = record.sport === 'tennis' && record.config.match === 'doubles' ? 'pair' : undefined
  const first = {
    t: record.frames[0]?.t ?? 0,
    plan: planFor(record.sport, record.plans?.[side] ?? record.plan ?? fallback)
  }
  return [first, ...(record.planChanges || []).filter((p) => p.side === side && p.t <= until)]
}

export function teamPlan(record, side, t = Infinity) {
  return planFor(record.sport, phases(record, side, t).at(-1).plan)
}

export function setTeamPlan(record, side, t, settings, newPhase = false) {
  const stages = phases(record, side, t)
  const last = stages.at(-1)
  const plan = planFor(record.sport, settings)
  if (newPhase && t > last.t) {
    if ((record.planChanges?.length ?? 0) >= 240) throw Error('계획 변경 한도에 도달했습니다.')
    record.planChanges = [...(record.planChanges || []), { side, t, plan }].sort((a, b) => a.t - b.t)
  } else if (stages.length === 1) {
    record.plans = { ...record.plans, [side]: plan }
  } else last.plan = plan
}

function measure(key, title, target, label, unit = '초', guide = '') {
  return { key, title, target, label, unit, guide, ok: 0, total: 0, skip: 0, firstMiss: null, firstHit: null }
}
function observe(r, result, t, weight = 1) {
  if (result == null) {
    r.skip += weight
    return
  }
  r.total += weight
  if (result) {
    r.ok += weight
    r.firstHit ??= t
  } else r.firstMiss ??= t
}
function result(rows) {
  for (const r of rows) {
    r.ratio = fraction(r.ok, r.total)
    r.ready = r.total + 1e-7 >= (r.unit === '초' ? 1 : 3)
    r.met = r.ready ? r.ratio + 1e-7 >= r.target : null
  }
  const ready = rows.filter((r) => r.ready)
  return { rows, score: fraction(ready.filter((r) => r.met).length, ready.length), ready: ready.length }
}
function hoops(plan, side) {
  const bar = plan.standard / 100
  const width = measure(
    'width',
    '공격 폭',
    bar,
    plan.width + 'm 이상',
    '초',
    '선수 네 명 이상이 보이고 우리 팀이 제어한 시간'
  )
  const space = measure(
    'space',
    '최소 간격',
    bar,
    plan.space + 'm 이상',
    '초',
    '관측된 동료 사이 가장 가까운 거리'
  )
  function between(a, b) {
    const dt = b.t - a.t
    const owner = one(a, a.control)
    if (!connected(a, b) || !owner || owner.side === '?') {
      width.skip += dt
      space.skip += dt
      return
    }
    if (owner.side !== side) return
    const s = hoopShape(a.players, side, a.attack)
    const enough = s.players >= 4
    observe(width, enough ? s.width >= plan.width : null, a.t, dt)
    observe(space, enough ? s.minSpace >= plan.space : null, a.t, dt)
  }
  function report(events) {
    const open = measure(
      'open',
      '수신 공간',
      bar,
      plan.open + 'm 이상',
      '회',
      '첫 수신 때 가장 가까운 수비와의 거리 · 수비 3명 이상 관측'
    )
    for (const e of events)
      if (e.kind === 'pass' && e.side === side) {
        const gap = e.pass?.arrivalSpace
        observe(open, gap != null ? gap >= plan.open : null, e.pass?.received ?? e.t)
      }
    return result([{ ...width }, { ...space }, open])
  }
  return { between, report }
}

function tennis(plan, side, match) {
  const pair = match === 'doubles'
  const net = measure(
    'net',
    '네트 근처',
    plan.net / 100,
    pair ? '두 명 전위' : '네트에서 4.5m 이내',
    '초',
    '선수 위치가 관측된 시간'
  )
  const spread = measure(
    'spread',
    '복식 좌우 간격',
    plan.standard / 100,
    plan.spread + 'm 이상',
    '초',
    '두 선수가 같이 보인 시간'
  )
  function between(a, b) {
    const dt = b.t - a.t
    const ctx = connected(a, b) ? tennisShape(a.players, side, match) : null
    const valid = ctx?.distance != null && (!pair || ctx.players === 2)
    observe(net, valid ? (pair ? ctx.up === 2 : ctx.distance <= 4.5) : null, a.t, dt)
    if (pair) observe(spread, valid ? ctx.spread >= plan.spread : null, a.t, dt)
  }
  function report(events, frameAt) {
    const cross = measure(
      'cross',
      '크로스코트',
      plan.cross / 100,
      '연속 타점 기준',
      '회',
      '서브를 제외하고 상대의 다음 타점까지 관측한 교환'
    )
    const back = pair
      ? { ...spread }
      : measure(
          'offset',
          '좌우 복귀',
          plan.standard / 100,
          '기준선 ±' + plan.offset + 'm',
          '회',
          '상대 타점 순간 양쪽 코너 각도를 나눈 위치'
        )
    for (const e of events) {
      if (e.side === side && e.exchange?.phase !== 'serve' && ['cross', 'line', 'middle'].includes(e.kind))
        observe(cross, e.exchange?.usable === false ? null : e.kind === 'cross', e.t)
      if (!pair && e.side === other(side) && e.kind === 'stroke') {
        const f = frameAt(e.t)
        const a = f && team(f.players, side)[0],
          b = one(f, e.id)
        const diff = located(a) && located(b) ? Math.abs(recoveryTarget(b, a).y - a.y) : null
        observe(back, diff != null ? diff <= plan.offset : null, e.t)
      }
    }
    return result([back, cross, { ...net }])
  }
  return { between, report }
}

export function planProgress(settings, side, sport, match) {
  const plan = planFor(sport, settings)
  return sport === 'basketball' ? hoops(plan, side) : tennis(plan, side, match)
}

export function scorePlan(frames, events, settings, side, sport, match) {
  const tracker = planProgress(settings, side, sport, match)
  for (let i = 1; i < frames.length; i++) tracker.between(frames[i - 1], frames[i])
  const lookup = new Map(frames.map((f) => [f.t, f]))
  return tracker.report(events, (t) => lookup.get(t))
}

// Targets are annotations with their own start and deadline. Keep them out of
// the event engine, phase metrics and corrected observation stream.
export function putDesign(record, design) {
  const list = (record.designs ?? []).filter((row) => row.side !== design.side || row.t !== design.t)
  list.push(design)
  list.sort((a, b) => a.t - b.t)
  validateDesigns(record, list)
  record.designs = list
}

export const placementStatus = {
  open: '관측 중',
  short: '판단 보류 · 목표 시각 전 기록 종료',
  replaced: '작전 변경',
  cut: '관측 중단',
  missing: '선수 미확인'
}
export function reviewDesigns(
  history,
  { side, from = 0, until = Infinity, latest = false, collecting = false } = {}
) {
  const { record, frames } = history
  const list = record.designs?.filter(
    (row) => (!side || row.side === side) && row.t >= from && row.t <= until + 1e-7
  )
  if (!list?.length || !frames.length) return []
  const out = [],
    next = {}
  const last = Math.min(until, frames.at(-1).t)
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i]
    if (latest && next[d.side]) continue
    const end = d.t + d.seconds
    const change = next[d.side]?.t
    const replaced = change != null && change < end - 1e-7
    const moment = Math.min(last, replaced ? change : end)
    const index = currentFrame(frames, moment)
    const start = currentFrame(frames, d.t)
    const initial = frames[start],
      sample = frames[index]
    let status = replaced ? 'replaced' : last + 1e-7 < end ? 'open' : 'ready'
    if (!initial || initial.status !== 'play' || !sample || moment - sample.t > 0.55) status = 'cut'
    for (let j = start + 1; j <= index && status !== 'cut'; j++) {
      if (!connected(frames[j - 1], frames[j])) status = 'cut'
    }
    if (status === 'open' && !collecting && until >= record.duration - 1e-7) status = 'short'
    const known = status === 'ready'
    const rows = d.targets.map((target) => {
      const p = one(sample, target.id),
        prior = one(initial, target.id)
      const seen = (q) => located(q) && q.side === d.side && !q.estimated && !q.outside
      const measure = (known || status === 'open') && seen(prior) && seen(p)
      const distance = measure ? dist(target, p) : null
      return { id: target.id, target, distance, met: known && measure ? distance <= d.radius + 1e-7 : null }
    })
    const rated = rows.filter((row) => row.met != null)
    const total = rated.length
    const hit = total ? rated.filter((row) => row.met).length : null
    if (!total && known) status = 'missing'
    out.push({ ...d, end, status, hit, total, rows, at: sample?.t ?? d.t })
    next[d.side] = d
  }
  return out.reverse()
}
