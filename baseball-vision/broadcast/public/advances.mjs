import { pairedApproach } from './field-plays.mjs'
import { range, upper } from './time-index.mjs'
import { ongoing } from './scoring.mjs'

// Only one runner is visible before and after. Without a uniform ID and a
// continuous approach to the bag, neither identity nor cause is established.
const single = new Map([
  [1, 1],
  [2, 2],
  [4, 3]
])
const same = (c, b) => c && b && c.every((n, i) => n === b[i])

function between(d, idx, p, end) {
  const a = p.prior,
    [b, s, o] = a.counts,
    offense = Number(a.side === 'home')
  const counts = p.after.counts,
    from = single.get(a.bases)
  const steps = range(d.counts, 'confirmed', p.ms, end)
  const marks = range(d.graphics ?? [], 'confirmed', p.ms, end)
  const until = Math.min(
    end,
    steps.find((c) => !same(c.values, counts) && !same(c.values, a.counts))?.confirmed ?? Infinity,
    marks.find(
      (g) =>
        ['batter', 'pitcher', 'slot', 'side'].includes(g.field) &&
        a[g.field] != null &&
        g.value !== a[g.field]
    )?.confirmed ?? Infinity
  )
  const times = [
    ...new Set([
      ...range(d.spans, 'start', p.ms, until).map((x) => x.start),
      ...marks
        .filter((g) => g.confirmed < until && ['bases', 'batter', 'pitcher'].includes(g.field))
        .map((g) => g.confirmed)
    ])
  ].sort((x, y) => x - y)
  for (const known of times) {
    const z = idx.at(known)
    if (
      z.bases == null ||
      z.bases === a.bases ||
      z.inning !== a.inning ||
      z.side !== a.side ||
      z.batter !== a.batter ||
      z.pitcher !== a.pitcher ||
      !same(z.counts, counts)
    )
      continue
    const runs = z.score[offense] - a.score[offense]
    const to = runs === 1 && z.bases === 0 ? 4 : !runs ? single.get(z.bases) : null
    if (!to || to <= from || a.score[1 - offense] !== z.score[1 - offense]) return
    if (
      marks.some(
        (g) => g.field === 'bases' && g.confirmed <= known && g.value !== a.bases && g.value !== z.bases
      )
    )
      return
    const events = range(d.events, 'confirmed', p.ms, known + 1)
    if (
      events.length !== runs ||
      events.some((e) => e.type !== 'score' || e.inning !== a.inning || e.at < p.ms)
    )
      return
    if (steps.some((c) => c.confirmed <= known && (!same(c.values, counts) || c.at < p.ms))) return
    const breaks = range(idx.stops, 'start', p.ms, known + 1)
    if (
      breaks.length > 2 ||
      breaks.some((x) => x.kind !== 'black' || x.end - x.start > 500 || x.start <= p.known)
    )
      return
    const delayed = !!breaks.length || known - p.ms > 30000
    // A distant reappearance of the same count describes the interval only.
    // Require separate movement in the initial shot. Never label a specific
    // pitch with a steal, a passed ball or a wild pitch across that interval.
    const movement = p.actions.find((e) => e.kind === 'run' && e.player.length >= 4)
    if (delayed && (!movement || breaks.some((x) => movement.confirmed >= x.start))) return
    const field = p.actions.find((e) => e.kind === 'inplay')
    if (!field && !movement) return
    return {
      from,
      to,
      runs,
      delayed,
      at: known,
      known: Math.max(known, p.known, field?.confirmed ?? 0, movement?.confirmed ?? 0),
      count: [b, s, o],
      after: counts,
      motion: movement ? '선수 이동 포착' : '투구 뒤 수비 화면',
      ...(movement ? { movementId: movement.id } : {})
    }
  }
}

const bit = (b) => 1 << (b - 1)
const routeText = (r) =>
  r.posture === 'head'
    ? '헤드퍼스트 슬라이딩 추정'
    : r.posture === 'feet'
      ? '발부터 슬라이딩 추정'
      : '베이스 접근 추정'
function routeChange(p, route, after, at, options = {}) {
  const { from, to } = route
  return {
    from,
    to,
    runs: 0,
    delayed: false,
    at,
    known: Math.max(at, p.known, route.known),
    count: p.prior.counts,
    after,
    motion: routeText(route) + ' · 주변 선수도 포착',
    movementId: route.movementId,
    route,
    ...options
  }
}
// A newly empty base and an extra out can occur while the same hitter
// remains up. Bind exactly one change to one route. Other occupied bases
// must be unchanged, including when another runner already occupies third.
function alongRoute(d, idx, p, route, end) {
  if (!route) return
  const a = p.prior
  if (!p.after.counts || ![a.counts[2], a.counts[2] + 1].includes(p.after.counts[2])) return
  const later = [p.after.counts[0], p.after.counts[1], a.counts[2]]
  const until = Math.min(end, p.ms + 23700)
  const marks = range(d.graphics ?? [], 'confirmed', p.ms, until)
  const steps = range(d.counts, 'confirmed', p.ms, until)
  const rest = a.bases ^ bit(route.from),
    advanced = rest | bit(route.to)
  const ticks = new Set([...marks, ...steps].map((g) => g.confirmed))
  for (const at of [...ticks].sort((a, b) => a - b)) {
    if (at < route.known) continue
    const z = idx.at(at)
    if (z.bases == null || z.bases === a.bases || !z.counts || !z.pitcher || !z.batter) continue
    if (
      !same(a.score, z.score) ||
      z.batter !== a.batter ||
      z.pitcher !== a.pitcher ||
      z.inning !== a.inning ||
      z.side !== a.side ||
      (z.slot != null && z.slot !== p.identity.slot) ||
      range(idx.stops, 'start', p.ms, at + 1).length ||
      range(d.events, 'confirmed', p.ms, at + 1).length
    )
      return
    const out = z.bases === rest && z.counts[2] === a.counts[2] + 1
    if (!out && (z.bases !== advanced || z.counts[2] !== a.counts[2])) continue
    if (z.counts[0] !== later[0] || z.counts[1] !== later[1]) continue
    const gap = a.pitchTally != null && z.pitchTally != null && z.pitchTally !== a.pitchTally + 1
    if (out && (a.pitchTally == null || z.pitchTally !== a.pitchTally + 1)) continue
    if (!out && p.after.counts[2] !== a.counts[2]) return
    if (
      marks.some(
        (g) =>
          g.confirmed <= at &&
          ((g.field === 'bases' &&
            (![a.bases, z.bases].includes(g.value) || (g.value === z.bases && g.at < route.ms))) ||
            (['pitcher', 'side', 'batter', 'slot'].includes(g.field) &&
              a[g.field] != null &&
              a[g.field] !== g.value))
      )
    )
      return
    let changed = false
    for (const c of steps) {
      if (c.confirmed > at) break
      if (
        c.at < p.ms ||
        (!same(c.values, later) && !same(c.values, z.counts)) ||
        (changed && !same(c.values, z.counts))
      )
        return
      if (same(c.values, z.counts)) changed = true
    }
    if (!changed) return
    return routeChange(p, route, z.counts, at, {
      beforeBases: a.bases,
      afterBases: z.bases,
      ...(gap ? { tallyGap: true } : {}),
      ...(out ? { runnerOut: true } : {})
    })
  }
}

// Outs may change with B-S or several seconds later. A matching route
// and one extra delivery are required before relaxing the count conflict.
export function trackedOut(d, idx, p, end, field, counts) {
  const a = p.prior
  if (
    !a.counts ||
    !a.bases ||
    !a.pitcher ||
    !a.batter ||
    a.pitchTally == null ||
    counts[2] !== a.counts[2] + 1 ||
    p.actions[0].hold ||
    p.actions[0].view !== 'plate' ||
    p.actions[0].ball.length < 4 ||
    !p.actions[0].player.length
  )
    return
  const [b, s] = counts
  if (!((b === a.counts[0] + 1 && s === a.counts[1]) || (s === a.counts[1] + 1 && b === a.counts[0]))) return
  const delivery = [b, s, a.counts[2]]
  const r = alongRoute(d, idx, { ...p, after: { counts: delivery } }, pairedApproach(p, field), end)
  if (r?.runnerOut && same(r.after, counts)) return delivery
}

export function observeAdvances(d, idx, groups, anchors, plays, field = [], turns = []) {
  const list = []
  const parallel = new Map(
    turns.filter((t) => t.estimate?.parallel).map((t) => [t.estimate.pitchId, t.estimate])
  )
  for (const g of groups)
    for (const p of g.pitches) {
      const {
        prior: a,
        identity: id,
        actions: [pitch]
      } = p
      const joint = parallel.get(p.id)
      if (
        (!joint && (!p.continued || !['strike', 'ball'].includes(p.change) || !p.after.counts)) ||
        p.conflicts.length ||
        !a.counts ||
        !a.bases ||
        !a.batter ||
        !a.pitcher ||
        !a.side ||
        !a.inning ||
        !id.slot ||
        id.ambiguous ||
        id.pitcherAmbiguous ||
        id.fromSlot ||
        id.fromNumber ||
        id.pitcherFromNumber ||
        pitch.hold ||
        pitch.view !== 'plate' ||
        pitch.ball.length < 4 ||
        !pitch.player.length ||
        p.actions.some((e) => e.kind === 'contact')
      )
        continue
      const end = Math.min(anchors[upper(anchors, 'ms', p.ms)]?.ms ?? Infinity, p.ms + 150000)
      const change = joint
        ? routeChange(p, joint.parallel, idx.at(joint.playState.at).counts, joint.known, {
            joint: true,
            beforeBases: a.bases,
            afterBases: joint.playState.to
          })
        : (alongRoute(d, idx, p, pairedApproach(p, field), end) ??
          (single.has(a.bases) && between(d, idx, p, end)))
      if (!change || change.known >= end) continue
      const record = range(plays, 'ms', p.ms - 501, change.known + 1).find(
        (x) => ongoing(x.code) && x.inning === a.inning && x.side === a.side && x.batter === a.batter
      )
      const { no, slot, pitcherNo } = id
      list.push({
        ...change,
        pitchId: p.id,
        ms: p.ms,
        side: a.side,
        inning: a.inning,
        slot,
        no,
        batter: a.batter,
        pitcher: a.pitcher,
        pitcherNo,
        ...(record ? { recordMs: record.ms, code: record.code } : {})
      })
    }
  return list
}
export const advanceText = (x) =>
  x.from +
  '루 → ' +
  (x.to === 4 ? '홈 · 득점' : x.to + (x.runnerOut ? '루 방향' : '루')) +
  ' · ' +
  x.motion +
  ' · ' +
  x.count.slice(0, 2).join('-') +
  ' → ' +
  x.after.slice(0, 2).join('-') +
  (x.candidate ? ' · 주자 후보 ' + x.candidate.batter + (x.candidate.no ? ' #' + x.candidate.no : '') : '') +
  (x.tallyGap ? ' · 투구 수 차이 확인 필요' : '') +
  (x.joint
    ? ' · 타석 종료와 동시 진루 가능 · 도루 여부 확인'
    : x.runnerOut
      ? ' · 아웃 ' + x.count[2] + ' → ' + x.after[2] + ' · 타석 계속, 주자 아웃 가능'
      : x.delayed
        ? ' · 화면 공백 후 비교, 진루 시점 미확인'
        : ' · 타석 계속, 원인 미확인')
