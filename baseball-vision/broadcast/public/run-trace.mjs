import { range } from './time-index.mjs'
import { outcomes } from './scoring.mjs'
import { closingRunner } from './closing-runner.mjs'

const same = (a, b) => a?.length === b?.length && a?.every((x, i) => x === b[i])
const bags = (mask) => [3, 2, 1].filter((b) => mask & (1 << (b - 1)))
const who = (t) => ({ side: t.side, slot: t.slot, batter: t.batter, no: t.no })
const active = (a, t) =>
  a &&
  a.batter === t.batter &&
  a.side === t.side &&
  a.inning === t.inning &&
  (a.slot == null || a.slot === t.slot) &&
  (!a.batterNo || !t.no || a.batterNo === t.no)
const complete = (s) => s?.counts && s.bases != null && s.score
function observed(s, at) {
  return { at, score: s.score, bases: s.bases, outs: s.counts[2] }
}
function sameBoard(a, b) {
  return a && b && a.outs === b.outs && a.bases === b.bases && same(a.score, b.score)
}

// Use the first stable base lamps and the pitcher-facing delivery before
// the result. A later graphic may show a runner from the completed play.
function observations(d, idx, t, map) {
  const ids = new Set([...t.pitchIds, ...(t.links ?? []).map((l) => l.pitchId)])
  const pitches = [...ids]
    .map((id) => map.get(id))
    .filter(Boolean)
    .sort((a, b) => a.ms - b.ms)
  const p = pitches.at(-1)
  const limit = p?.ms ?? t.start + 8000
  const end = Math.min(limit + 1, t.end)
  const ticks = new Set([t.start])
  for (const k of range(d.graphics ?? [], 'confirmed', t.start, end))
    if (['bases', 'pitcher', 'batter', 'side'].includes(k.field)) ticks.add(k.confirmed)
  for (const s of range(d.spans, 'start', t.start, end)) if (s.kind === 'active') ticks.add(s.start)
  for (const pitch of pitches) if (pitch.ms >= t.start && pitch.ms < end) ticks.add(pitch.ms)
  const samples = []
  for (const at of [...ticks].sort((a, b) => a - b)) {
    const s = idx.at(at)
    if (active(s, t) && complete(s)) samples.push(observed(s, at))
  }
  const opening = samples[0]
  const pre = p ? samples.at(-1) : opening
  const known = Math.max(p?.actions[0].confirmed ?? 0, p?.linked?.known ?? 0)
  const earlier = t.beforeRelief && idx.at(t.beforeRelief.at)
  const intro = complete(earlier) && active(earlier, t) && observed(earlier, t.beforeRelief.at)
  return { opening, pre, p, known, intro }
}

// A candidate follows the order of the runners, not an assertion that the
// camera has kept the same person in view. Only visited, illuminated bases
// are listed. A hole in this sequence is never a measured running path.
function visit(person, to, at, known) {
  if (!person) return null
  const last = person.bases.at(-1)
  if (last?.to > to) return null
  return {
    ...person,
    known: Math.max(person.known, known),
    bases: last?.to === to ? person.bases : [...person.bases, { to, at }]
  }
}
function blanks(snapshot) {
  return { snapshot, runners: snapshot ? bags(snapshot.bases).map(() => null) : [] }
}
function stopReason(idx, start, end) {
  const breaks = range(idx.stops, 'start', start - 1, end + 1)
  if (
    breaks.some((s) =>
      ['advert', 'panel', 'intermission', 'channelBreak', 'manual', 'gap', 'review'].includes(s.kind)
    )
  )
    return 'excluded'
  if (breaks.length) return 'cut'
}

function completed(t, read, automatic) {
  if (t.recap?.conflict) return
  const { p } = read
  if (p && (p.conflicts.length || p.continued || p.actions[0].hold || p.actions[0].view !== 'plate')) return
  const a = automatic.get(p?.id)
  if (a) return { code: a.code, known: Math.max(read.known, t.recap?.known ?? p.known), source: 'caption' }
  if (t.recap && (!p || p.actions[0].ball.length >= 3))
    return { code: t.recap.code, known: Math.max(t.recap.known, read.known), source: 'recap' }
  const est = t.estimate
  if (p && est && est.pitchId === p.id) return { code: est.code, known: est.known, source: 'video' }
}

function append(rows, d, t, p, from, after, proof, scored, cut, mid = false) {
  const j = Number(t.side === 'home')
  const score = range(d.events, 'confirmed', from.at, after.at + 1)
  if (
    !score.length ||
    score.some(
      (e) =>
        !['score', 'resync'].includes(e.type) ||
        e.inning !== t.inning ||
        e.at < (p?.ms ?? from.at) ||
        e[j ? 'away' : 'home'] !== from.score[1 - j]
    )
  )
    return
  const last = score.at(-1)
  if (last.away !== after.score[0] || last.home !== after.score[1]) return
  const ms = p?.ms ?? from.at
  const at = last.confirmed
  const known = Math.max(after.at, proof.known, at, ...scored.map((s) => s?.known ?? 0))
  rows.push({
    ...who(t),
    inning: t.inning,
    ms,
    at,
    known,
    from: from.score,
    score: after.score,
    basesBefore: from.bases,
    basesAfter: after.bases,
    outsAdded: after.outs - from.outs,
    scored,
    code: proof.code,
    source: proof.source,
    ...(p ? { pitchId: p.id } : {}),
    ...(mid ? { mid: true } : {}),
    ...(proof.leadOnly ? { leadOnly: true } : {}),
    ...(cut || score.some((x) => x.type === 'resync') || scored.some((s) => s?.cut)
      ? { interrupted: true }
      : {})
  })
}

// Link a route to a previously observed base occupant only in order
// and without assigning an identity from later manual scoring or recaps.
function candidate(change, person) {
  if (
    !change?.route ||
    !person ||
    person.cut ||
    !person.batter ||
    (person.reachedAt ?? person.known) > change.ms ||
    person.bases.at(-1)?.to !== change.from
  )
    return
  const { side, slot, batter, no, pitchId, origin } = person
  change.candidate = { side, slot, batter, no, pitchId, origin }
}

// A score increase during the count belongs to an existing runner.
// The cause (steal, error, wild pitch...) is not derived from the lamps.
function during(d, idx, t, state, change, map, rows) {
  const p = map.get(change.pitchId)
  const a = p?.prior
  if (!p || !active(a, t) || !complete(a)) return state
  const from = observed(a, p.ms)
  if (!sameBoard(from, state.snapshot)) state = blanks(from)
  const after = {
    at: change.known,
    score: [...from.score],
    bases: change.afterBases ?? (change.to === 4 ? 0 : 1 << (change.to - 1)),
    outs: from.outs + Number(!!change.runnerOut)
  }
  after.score[Number(t.side === 'home')] += change.runs
  const gap = stopReason(idx, state.snapshot.at, after.at)
  if (change.route) {
    const i = bags(from.bases).indexOf(change.from)
    if (gap || i < 0 || change.beforeBases !== from.bases || state.runners.length !== bags(from.bases).length)
      return blanks(after)
    const runners = state.runners.slice()
    candidate(change, runners[i])
    if (change.runnerOut) runners.splice(i, 1)
    else runners[i] = visit(runners[i], change.to, after.at, change.known)
    return { snapshot: after, runners }
  }
  if (gap === 'excluded' || state.runners.length !== 1 || from.bases !== 1 << (change.from - 1))
    return blanks(after)
  const person = visit(state.runners[0], change.to, after.at, change.known)
  if (person && (gap || change.delayed)) person.cut = true
  if (change.runs)
    append(
      rows,
      d,
      t,
      p,
      from,
      after,
      { known: change.known, source: 'advance', code: 'ADV' },
      [person],
      gap,
      true
    )
  return { snapshot: after, runners: change.runs ? [] : [person] }
}

// With a simultaneous run and out, only the lead runner can be
// suggested. Do not assume the batter was out or that the other names
// still occupy their old bases (e.g. a fielder's choice).
function leadRun(d, t, p, pre, after, proof) {
  const q = t.estimate?.playState
  if (
    !p ||
    !q ||
    t.estimate.pitchId !== p.id ||
    q.view !== 'field' ||
    q.from !== pre.bases ||
    q.to !== after.bases ||
    q.at !== after.at ||
    q.runs !== 1 ||
    q.outs !== 1 ||
    ![5, 6, 7].includes(q.from) ||
    pre.outs >= 2 ||
    p.actions[0].ball.length < 3
  )
    return
  const swing = p.actions.find((a) => a.kind === 'swing' && a.player.length >= 3)
  const follow = d.analysis?.vision?.follow?.find((f) => f.pitchId === p.id)
  if (
    !swing ||
    !follow ||
    follow.cut == null ||
    follow.cut < p.ms ||
    follow.fieldMs < 1000 ||
    follow.known > after.at ||
    swing.confirmed > after.at
  )
    return
  return { ...proof, leadOnly: true, known: Math.max(proof.known, swing.confirmed, follow.known) }
}

function endOfTurn(d, idx, t, state, read, after, proof, rows, joint) {
  const { pre, p } = read
  if (!proof || !pre || !after || after.at <= (p?.ms ?? pre.at) || t.start > pre.at) return blanks(after)
  if (!sameBoard(pre, state.snapshot)) state = blanks(pre)
  const cut = stopReason(idx, Math.min(pre.at, state.snapshot.at, t.start), after.at)
  if (cut === 'excluded' || after.at - pre.at > 160000) return blanks(after)
  const j = Number(t.side === 'home')
  const runs = after.score[j] - pre.score[j],
    outs = after.outs - pre.outs
  const to = bags(after.bases)
  if (
    ![0, 1].includes(outs) ||
    runs < 0 ||
    pre.score[1 - j] !== after.score[1 - j] ||
    state.runners.length + 1 !== to.length + outs + runs
  )
    return blanks(after)
  const entrant = {
    ...who(t),
    origin: p?.ms ?? t.start,
    ...(p ? { pitchId: p.id } : {}),
    known: proof.known,
    ...(t.estimate?.code === 'REACH' &&
    t.estimate.pitchId === p?.id &&
    t.estimate.known <= after.at &&
    t.estimate.known < proof.known
      ? { reachedAt: t.estimate.known }
      : {}),
    bases: []
  }
  const { code } = proof
  let moving = state.runners.slice()
  if (!outs) {
    if (!['1B', '2B', '3B', 'HR', 'BB', 'HBP', 'IBB', 'E', 'REACH', null].includes(code)) return blanks(after)
    if ((code === 'HR' && to.length) || (!to.length && code !== 'HR')) return blanks(after)
    if (['BB', 'IBB', 'HBP'].includes(code) && after.bases !== ((pre.bases | (pre.bases + 1)) & 7))
      return blanks(after)
    moving.push(entrant)
  } else {
    if (!['K', 'FO', 'PO', 'LO', 'GO', 'OUT', 'SF', 'SH', null].includes(code)) return blanks(after)
    if (
      code === 'K' &&
      joint?.joint &&
      !cut &&
      !runs &&
      pre.bases === joint.beforeBases &&
      after.bases === joint.afterBases &&
      moving.length === 1
    ) {
      candidate(joint, moving[0])
    } else if (code === 'K' && (runs || pre.bases !== after.bases)) return blanks(after)
    if (!code && moving.length > 1 && runs === 1) {
      const lead = leadRun(d, t, p, pre, after, proof)
      if (lead) append(rows, d, t, p, pre, after, lead, [visit(moving[0], 4, after.at, lead.known)], cut)
      return blanks(after)
    }
    if (
      !code &&
      (!p?.actions.some((a) => a.kind === 'contact' || a.kind === 'inplay') ||
        !pre.bases ||
        moving.length !== 1 ||
        (runs === 1 ? pre.bases !== 4 : to[0] <= bags(pre.bases)[0]))
    )
      return blanks(after)
  }
  const occupied = moving.map((v, i) => visit(v, i < runs ? 4 : to[i - runs], after.at, proof.known))
  if (cut) for (const o of occupied) if (o) o.cut = true
  if (runs) append(rows, d, t, p, pre, after, proof, occupied.slice(0, runs), cut)
  return { snapshot: after, runners: occupied.slice(runs) }
}

export function traceScoring(d, idx, turns, groups, advances, final) {
  const rows = []
  if (!turns.length || d.events.some((e) => e.type === 'corrected')) return rows
  const map = new Map(),
    automatic = new Map()
  for (const g of groups) {
    if (g.automatic) automatic.set(g.last.id, g.automatic)
    for (const p of g.pitches) map.set(p.id, p)
  }
  const readings = turns.map((t) => observations(d, idx, t, map))
  const changes = new Map(advances.map((x) => [x.pitchId, x]))
  let state = blanks()
  for (const [i, t] of turns.entries()) {
    const r = readings[i],
      n = turns[i + 1]
    if (!sameBoard(state.snapshot, r.opening)) state = blanks(r.opening)
    if (r.intro) {
      // A pre-relief introduction and a fresh 0-0 graphic are two reads.
      // Re-check the order only after the second. Never bridge a known
      // ad, source interruption or operator stop with a runner's name.
      const stops = range(idx.stops, 'start', r.intro.at, r.opening?.at ?? r.intro.at)
      if (
        !sameBoard(r.intro, r.opening) ||
        stops.some((s) => !['black', 'frozen', 'channelBreak'].includes(s.kind))
      )
        state = blanks(r.opening)
      else
        state = {
          snapshot: r.opening,
          runners: state.runners.map(
            (person) =>
              person && {
                ...person,
                cut: true,
                afterRelief: r.opening.at,
                known: Math.max(person.known, r.opening.at)
              }
          )
        }
    }
    for (const id of t.pitchIds) {
      const change = changes.get(id)
      if (change && !change.joint) state = during(d, idx, t, state, change, map, rows)
    }
    if (
      !n ||
      n.side !== t.side ||
      n.inning !== t.inning ||
      n.slot !== (t.slot % 9) + 1 ||
      n.batter === t.batter
    ) {
      state = blanks()
      continue
    }
    state = endOfTurn(
      d,
      idx,
      t,
      state,
      r,
      readings[i + 1].intro || readings[i + 1].opening,
      completed(t, r, automatic),
      rows,
      changes.get(r.p?.id)
    )
  }
  const late = closingRunner(d, idx, turns, map, final)
  if (late) rows.push(late)
  return rows
}

export const runnerName = (r) => (r ? r.batter + (r.no ? ' #' + r.no : '') : '신원 미확인')
export const runnerRoute = (r) =>
  r ? r.bases.map((b) => (b.to === 4 ? '홈' : b.to + '루')).join(' → ') : '홈'
export function traceCause(r) {
  if (r.source === 'walkOff') return '끝내기 추정 · 이동 선수 #' + r.jersey.no + ' 일치 · 홈 통과 미확인'
  if (r.mid) return '타석 도중 주자 득점 · 원인 미확인'
  if (r.leadOnly) return '수비 전환 후 득점과 아웃 각 1개 · 선행 주자만 추정'
  if (r.scored.some((o) => o?.afterRelief))
    return (outcomes[r.code] ?? '득점') + ' · 투수 교체 전후 주자 배치 재확인 · 대주자 여부 검토'
  if (!r.code) return '아웃과 득점 · 희생타 여부 확인'
  return outcomes[r.code] + (r.source === 'video' ? ' 추정' : ' 자막')
}
export function traceText(r) {
  return [
    '득점 후보 ' + r.scored.map((o) => runnerName(o) + ' (' + runnerRoute(o) + ')').join(' / '),
    r.batter + ' 타석',
    traceCause(r),
    r.from.join('–') + ' → ' + r.score.join('–')
  ].join(' · ')
}
