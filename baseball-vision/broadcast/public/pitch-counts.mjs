import { range, upper } from './time-index.mjs'

// A follow-up may reveal an unchanged two-strike count or the lamp that
// was hidden during a cutaway. These observations do not end a turn,
// add a delivery or credit an outcome to a player.
const same = (a, b) => a?.length > 0 && a.length === b?.length && a.every((x, i) => b[i] === x)
function step(a, b) {
  if (!a || !b || a[2] !== b[2]) return
  if (b[0] === a[0] + 1 && b[1] === a[1]) return 'ball'
  if (b[1] === a[1] + 1 && b[0] === a[0]) return 'strike'
  if (a[1] === 2 && same(a, b)) return 'held'
}
// Names sometimes settle just as a pitch leaves the hand. Read a start
// count only if those exact lamps are on an active board for this pair.
// If the first legible numbers come after the flight, require an additional
// distinct update in the same shot sequence. Never synthesize a 0-0.
function opening(d, idx, p, nextAnchor) {
  const l = p.linked,
    a = p.actions[0]
  if (
    p.prior.counts ||
    !l?.batter ||
    !l.pitcher ||
    !l.side ||
    !l.inning ||
    l.armReturn ||
    a.ball.length < 5 ||
    a.view !== 'plate' ||
    a.hold ||
    l.readAt - p.ms > 3300
  )
    return p
  const end = Math.min(p.ms + 12500, nextAnchor?.ms ?? Infinity)
  const c = d.counts[upper(d.counts, 'confirmed', l.readAt - 1)]
  const atRead = idx.at(l.readAt)
  const read = atRead.counts ? l.readAt : c?.confirmed
  if (!read || read >= end || read - l.readAt > 500) return p
  const snap = idx.at(read),
    x = snap.counts
  if (
    !x ||
    !snap.score ||
    snap.inning !== l.inning ||
    l.batter !== snap.batter ||
    l.pitcher !== snap.pitcher ||
    l.side !== snap.side ||
    (l.slot && snap.slot && l.slot !== snap.slot) ||
    range(idx.stops, 'start', p.ms - 1, read + 1).length
  )
    return p
  const initial = d.counts[upper(d.counts, 'confirmed', read) - 1]
  if (!initial || !same(x, initial.values)) return p
  const early =
    read - p.ms <= 650 && initial.at <= Math.max(p.ms, Math.min(p.ms + 150, a.ball.at(-1).ms - 60))
  const next = d.counts[upper(d.counts, 'confirmed', read)]
  // A previous readable count can be re-displayed after a short gap.
  // Otherwise the returning board must show two steps for the same pair.
  const repeated =
    initial.confirmed <= p.ms &&
    p.ms - initial.confirmed <= 6000 &&
    !range(idx.stops, 'start', initial.confirmed, p.ms + 1).length
  const delayed =
    next &&
    next.confirmed < end &&
    next.at >= read + 1100 &&
    next.at >= p.ms + 2500 &&
    ['ball', 'strike'].includes(step(x, next.values)) &&
    ((read <= p.ms + 1500 && initial.at <= p.ms + 1000) ||
      (l.firstCount && same(next.values, l.firstCount) && x[0] + x[1] === 0))
  if (!early && !repeated && !delayed) return p
  // All reconstructions are advisory. The original release snapshot stays
  // untouched for grouping, outcomes and the collection clock.
  return {
    ...p,
    prior: snap,
    restored: {
      read,
      at: initial.at,
      known: Math.max(read, l.known, !early && !repeated ? next.confirmed : 0)
    }
  }
}
function knownAt(p) {
  return Math.max(p.actions[0].confirmed, p.linked?.known ?? 0, p.restored?.known ?? 0)
}
// Broadcasters sometimes add a lamp, then take it back after the normal
// pitch window. Keep both clocks and never carry this across another
// delivery, a new hitter, a score change or a lost scoreboard.
function reverted(d, idx, p, c, next) {
  const prior = p.prior
  const r = d.counts[upper(d.counts, 'confirmed', c.confirmed)]
  if (
    !r ||
    r.at <= c.confirmed ||
    r.confirmed >= Math.min(p.ms + 45000, next?.ms ?? Infinity) ||
    c.event !== r.event ||
    !same(r.values, prior.counts) ||
    range(idx.breaks, 'start', c.confirmed, r.confirmed + 1).length
  )
    return
  const board = idx.at(r.confirmed)
  if (
    !prior.batter ||
    !prior.side ||
    ['inning', 'side', 'batter', 'slot', 'pitcher'].some((k) => prior[k] != null && prior[k] !== board[k])
  )
    return
  if (
    range(d.graphics ?? [], 'confirmed', p.ms, r.confirmed + 1).some(
      (g) =>
        ['call', 'final'].includes(g.field) ||
        (['side', 'pitcher', 'batter', 'slot'].includes(g.field) && g.value !== prior[g.field])
    )
  )
    return
  return { at: r.at, known: r.confirmed, values: r.values }
}
function continuation(d, idx, p, q) {
  const a = p.prior,
    b = q.prior
  const start = p.ms,
    end = Math.max(q.ms, q.restored?.read ?? 0) + 1
  if (
    q.ms - start < 2400 ||
    q.ms - start > 45000 ||
    q.actions[0].ball.length < 3 ||
    !same(a.score, b.score) ||
    !a.inning ||
    a.inning !== b.inning ||
    p.boundary ||
    p.conflicts.length ||
    p.actions[0].hold ||
    q.actions[0].hold
  )
    return
  const who = p.linked ?? p.identity,
    next = q.linked ?? q.identity
  if (
    !who.side ||
    who.side !== next.side ||
    !who.batter ||
    who.batter !== next.batter ||
    !who.pitcher ||
    who.pitcher !== next.pitcher ||
    [who, next].some(
      (r) => r.ambiguous || r.pitcherAmbiguous || r.fromSlot || r.fromNumber || r.pitcherFromNumber
    )
  )
    return
  for (const k of ['slot', 'no', 'pitcherNo']) if (who[k] && next[k] && who[k] !== next[k]) return
  const delta = step(a.counts, b.counts)
  if (!delta) return
  // The first inning header can become legible during the flight.
  // It must be the only one in the sequence, before the initial count.
  const headers = range(d.events, 'confirmed', start, end)
  const heading = headers[0]
  if (
    range(idx.stops, 'start', start, end).length ||
    (heading &&
      (!p.restored ||
        headers.length !== 1 ||
        heading.confirmed > p.restored.read ||
        !['initial', 'inning', 'resync'].includes(heading.type) ||
        heading.inning !== a.inning ||
        !same(a.score, [heading.away, heading.home])))
  )
    return
  const gaps = range(idx.breaks, 'start', start, end)
  if (
    gaps.some((s) => !['absent', 'unreadable'].includes(s.kind)) ||
    gaps.reduce((sum, s) => sum + s.end - s.start, 0) > 13000
  )
    return
  const ids = {
    side: who.side,
    slot: who.slot,
    batter: who.batter,
    batterNo: who.no,
    pitcher: who.pitcher,
    pitcherNo: who.pitcherNo
  }
  for (const g of range(d.graphics ?? [], 'confirmed', start, end)) {
    if (g.field === 'call' || g.field === 'final' || (ids[g.field] && ids[g.field] !== g.value)) return
  }
  let seen, initial
  for (const c of range(d.counts, 'confirmed', start, end)) {
    if (d.events[c.event]?.inning !== a.inning) return
    if (!seen && !initial && same(a.counts, c.values)) continue
    if (
      !seen &&
      !initial &&
      delta !== 'held' &&
      p.change !== delta &&
      ['ball', 'strike'].includes(p.change) &&
      same(p.after.counts, c.values) &&
      c.at >= start + 180
    ) {
      initial = c
      continue
    }
    if (!same(b.counts, c.values) || c.at < start + 180) return
    seen ??= c
  }
  if (delta !== 'held' && !seen) return
  if (initial && (seen.at <= initial.confirmed || seen.at > q.ms + 150)) return
  const bases = new Set(
    [
      a.bases,
      b.bases,
      ...range(d.graphics ?? [], 'confirmed', start, end)
        .filter((g) => g.field === 'bases')
        .map((g) => g.value)
    ].filter((x) => x != null)
  )
  if (delta === 'held' && bases.size !== 1) return
  return {
    initial,
    change: delta,
    after: b.counts,
    known: Math.max(knownAt(p), knownAt(q)),
    at: seen?.at ?? q.ms,
    nextId: q.id,
    hidden: gaps.length > 0
  }
}

export function observePitchCounts(d, idx, groups, anchors) {
  const list = [],
    ps = groups.flatMap((g) => g.pitches).map((p) => opening(d, idx, p, anchors[upper(anchors, 'ms', p.ms)]))
  for (const [i, p] of ps.entries()) {
    const a = p.actions[0]
    if (!p.prior.counts || a.ball.length < 3 || a.hold || p.conflicts.length) continue
    const next = ps[i + 1]
    const j = upper(anchors, 'ms', p.ms)
    const follow =
      next && anchors[j - 1]?.id === p.id && anchors[j]?.id === next.id && anchors[j + 1]?.ms !== next.ms
        ? continuation(d, idx, p, next)
        : undefined
    const contact = p.actions.find((e) => e.kind === 'contact' && e.ball.length >= 3)
    // A lone swing label can include a check swing or be supplied without
    // a track. Only use a movement observed over several frames.
    const swing = p.actions.find(
      (e) => e.kind === 'swing' && e.player.length >= 3 && e.player.at(-1).ms - e.player[0].ms >= 60
    )
    const field = p.actions.find((e) => e.kind === 'inplay')
    const c =
      (p.change === 'ball' || p.change === 'strike') &&
      range(d.counts, 'confirmed', p.ms, p.until).find(
        (r) =>
          r.at >= p.ms + 180 &&
          same(r.values, p.after.counts) &&
          p.facts.some((f) => f.at === r.at && f.ms === r.confirmed)
      )
    const replaced = !!(c && follow?.initial === c)
    const visible = !!c && !replaced
    if (!visible && !follow) continue
    const reversal = visible && reverted(d, idx, p, c, anchors[j])
    const after = visible ? p.after.counts : follow.after,
      change = visible ? p.change : follow.change
    if (change === 'held' && !contact && !swing) continue
    const evidence = contact ? 'contact' : swing ? 'swing' : 'pitch'
    const foul = !!(
      follow &&
      follow.change === change &&
      (change === 'held' || (change === 'strike' && (contact || (swing && field))))
    )
    const needNext = !visible || foul
    const known = Math.max(
      a.confirmed,
      contact?.confirmed ?? swing?.confirmed ?? 0,
      visible ? c.confirmed : 0,
      needNext ? follow.known : 0,
      foul && field ? field.confirmed : 0
    )
    if (reversal && reversal.known <= known) continue
    const result = {
      pitchId: p.id,
      ms: p.ms,
      at: visible ? c.at : follow.at,
      known,
      before: p.prior.counts,
      after,
      change,
      evidence,
      ...(p.restored ? { startCount: p.restored } : {}),
      ...(replaced
        ? {
            original: {
              at: c.at,
              known: Math.max(a.confirmed, c.confirmed, contact?.confirmed ?? swing?.confirmed ?? 0),
              after: p.after.counts,
              change: p.change
            }
          }
        : {}),
      ...(reversal ? { reverted: reversal } : {}),
      ...(needNext ? { nextId: follow.nextId, ...(follow.hidden ? { hidden: true } : {}) } : {}),
      ...(!visible ? { later: true } : {}),
      ...(foul ? { foul: true } : {})
    }
    list.push(result)
  }
  return list
}

export const countLabel = (c) =>
  c.change === 'ball' ? '볼 증가' : c.change === 'strike' ? '스트라이크 증가' : '2스트라이크 유지'
export const reversalDescription = (r) =>
  '자막 복귀 · ' +
  r.after.slice(0, 2).join('–') +
  ' → ' +
  r.reverted.values.slice(0, 2).join('–') +
  ' · ' +
  countLabel(r) +
  ' 보류'
export function countDescription(r) {
  return [
    r.before.slice(0, 2).join('–') + ' → ' + r.after.slice(0, 2).join('–'),
    countLabel(r),
    r.evidence === 'contact' ? '타구 후보' : r.evidence === 'swing' ? '스윙' : '투구',
    r.foul ? '파울 후보' : '',
    r.startCount ? '자막 복귀 뒤 시작 카운트 대조' : '',
    r.original ? '앞선 ' + r.original.after.slice(0, 2).join('–') + ' 표시 정정' : '',
    r.nextId ? (r.hidden ? '자막 복귀 뒤 같은 타자 확인' : '다음 투구로 확인') : ''
  ]
    .filter(Boolean)
    .join(' · ')
}
