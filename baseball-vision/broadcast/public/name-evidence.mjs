import { upper, range } from './time-index.mjs'
import { nextView } from './follow.mjs'
import { identify } from './lineup.mjs'
import { isSpeed } from './pitch-caption.mjs'

const plate = (p, required = 6) =>
  p &&
  !p.actions[0].hold &&
  !p.conflicts.length &&
  p.actions[0].view === 'plate' &&
  p.actions[0].ball.length >= required &&
  p.actions[0].player.length >= 5 &&
  p.actions[0].platePlayers?.batter?.length >= 4
const missing = (p) => plate(p) && !p.linked && !p.prior.batter && !p.prior.pitcher && !p.prior.score
const uninterrupted = (idx, start, end) => !range(idx.stops, 'start', start - 1, end + 1).length
const twoCounts = ([b, s, o], [bb, ss, oo]) => !o && !oo && b + s === 1 && bb + ss === 2 && bb >= b && ss >= s
function sameNames(t, shown, pitcher) {
  return (
    shown.side === t.side &&
    shown.inning === t.inning &&
    shown.batter === t.batter &&
    (!shown.slot || t.slot === shown.slot) &&
    shown.pitcher === pitcher &&
    (!shown.batterNo || !t.no || shown.batterNo === t.no)
  )
}

// When an inning opens with the score graphic off-screen, the first
// score can be for a delivery preceding the one now in flight. Wait for
// the second consecutive count, not just the first appearance of a name.
function openingPair(d, idx, anchors, pitches, t) {
  const second = t.links?.find((a) => a.ms < t.start && t.start - a.ms <= 750 && !a.firstCount)
  if (!second) return
  const j = upper(anchors, 'ms', second.ms) - 1
  const a = pitches.get(anchors[j - 1]?.id),
    b = pitches.get(second.pitchId)
  if (
    !missing(a) ||
    !plate(b) ||
    b.ms - a.ms < 5000 ||
    b.ms - a.ms > 20000 ||
    [a, b].some((p) => p.actions.some((e) => !['pitch', 'swing'].includes(e.kind)))
  )
    return
  const [first, last] = range(d.counts, 'confirmed', a.ms, b.ms + 11000)
  if (
    !last ||
    first.at < b.ms - 750 ||
    first.at > b.ms + 500 ||
    last.at < b.ms + 1000 ||
    first.event !== last.event ||
    !twoCounts(first.values, last.values)
  )
    return
  const event = d.events[first.event]
  if (
    !event ||
    !['initial', 'inning'].includes(event.type) ||
    event.at < b.ms - 1250 ||
    event.at > b.ms + 500 ||
    event.inning !== t.inning
  )
    return
  const readAt = Math.max(t.start, first.confirmed, second.known)
  let known = Math.max(last.confirmed, readAt, a.actions[0].confirmed)
  // The pitch count can cover the pitcher caption temporarily. Wait for
  // the name to return rather than carrying it across an intervening pitch.
  if (!idx.at(known).pitcher) {
    const returns = range(d.graphics, 'confirmed', known, known + 2001).find((g) => g.field === 'pitcher')
    if (!returns) return
    known = returns.confirmed
  }
  if (
    known >= t.end ||
    first.confirmed > last.at ||
    range(d.graphics, 'confirmed', readAt, known + 1).some(
      (g) =>
        (g.field === 'pitcher' && g.value !== second.pitcher) ||
        (g.field === 'batter' && g.value !== t.batter) ||
        (g.field === 'bases' && g.value !== 0)
    ) ||
    !uninterrupted(idx, a.ms, known) ||
    anchors[j + 1]?.ms <= known ||
    range(d.events, 'confirmed', a.ms, known + 1).length !== 1
  )
    return
  const before = idx.at(readAt),
    after = idx.at(known)
  if (
    !sameNames(t, before, second.pitcher) ||
    !sameNames(t, after, second.pitcher) ||
    before.bases > 0 ||
    (after.bases ?? idx.at(last.confirmed).bases) !== 0 ||
    !first.values.every((v, i) => before.counts?.[i] === v) ||
    !last.values.every((v, i) => after.counts?.[i] === v)
  )
    return
  return {
    pitch: a,
    from: a.ms,
    known,
    readAt,
    firstCount: first.values,
    secondCount: last.values,
    pitcher: second.pitcher,
    pitcherNo: second.pitcherNo
  }
}

// A new batter may be identified clearly at 0-0 and disappear under
// a graphic before the first pitch. Only reconsider a single complete
// sequence if that batter's own later recap independently lists a hit.
function hiddenAtContact(d, idx, anchors, pitches, follow, t, previous, next) {
  if (
    !t.recap ||
    t.recap.conflict ||
    !['1B', '2B', '3B', 'HR'].includes(t.recap.code) ||
    t.pitchIds.length ||
    t.links?.length ||
    !previous ||
    !next ||
    t.end - t.start < 1000 ||
    t.start - previous.end > 3000 ||
    t.side !== previous.side ||
    t.inning !== previous.inning ||
    t.slot !== (previous.slot % 9) + 1 ||
    t.batter === previous.batter ||
    t.side !== next.side ||
    t.inning !== next.inning ||
    next.slot !== (t.slot % 9) + 1 ||
    t.last.counts?.[0] !== 0 ||
    t.last.counts[1] !== 0 ||
    !t.last.pitcher ||
    t.pitchers.length !== 1 ||
    !sameNames(t, t.last, t.last.pitcher)
  )
    return
  const who = identify(d.analysis?.lineup ?? [], t.last)
  if (
    !who.slot ||
    who.ambiguous ||
    who.pitcherAmbiguous ||
    who.pitcherFromNumber ||
    !who.pitcher ||
    who.fromSlot ||
    who.fromNumber ||
    who.no !== t.no ||
    who.batter !== t.batter
  )
    return
  const j = upper(anchors, 'ms', t.start - 1)
  const p = pitches.get(anchors[j]?.id)
  if (!missing(p) || p.ms < t.end || p.ms > t.end + 15000 || p.ms >= next.start) return
  const f = follow.get(p.id)
  const field = p.actions.find((e) => e.kind === 'flight' && e.view === 'field' && e.ball.length >= 6)
  if (!field || !p.actions.some((e) => e.kind === 'inplay') || nextView(f) !== 'field') return
  const last = Math.max(field.confirmed, p.known, f.known)
  const interruption = idx.stops[upper(idx.stops, 'start', t.start)]?.start ?? Infinity
  if (
    last >= next.start ||
    last >= t.recap.known ||
    last >= interruption ||
    anchors[j + 1]?.ms < Math.min(interruption, next.start) ||
    range(d.events, 'confirmed', t.end - 1, last + 1).length ||
    range(d.counts, 'confirmed', t.end - 1, last + 1).length ||
    range(d.graphics, 'confirmed', t.end - 1, last + 1).some((g) =>
      ['batter', 'pitcher', 'slot', 'side'].includes(g.field)
    )
  )
    return
  return {
    pitch: p,
    from: t.end - 1,
    known: t.recap.known,
    readAt: t.seen,
    afterCaption: true,
    pitcher: who.pitcher,
    pitcherNo: who.pitcherNo
  }
}

// The hitter remains identified but a pitch-count graphic temporarily
// covers the pitcher's name. Require either the same pitcher on both
// sides within one turn, or a visible 0-0 becoming a first ball/strike
// as the name returns. Never infer a name from the lineup order alone.
function returningArm(d, idx, anchors, t, p, post, arms) {
  const a = p?.prior
  if (
    !plate(p) ||
    p.linked ||
    !a?.counts ||
    a.pitcher ||
    a.pitcherNo ||
    !a.batter ||
    !a.score ||
    !sameNames(t, a, undefined) ||
    nextView(post) !== 'plate' ||
    p.actions.some((e) => !['pitch', 'swing'].includes(e.kind))
  )
    return
  const n = upper(arms, 'confirmed', p.ms)
  const before = arms[n - 1],
    after = arms[n]
  if (!after || after.at <= p.ms || after.confirmed > p.ms + 15000 || after.confirmed >= t.end) return
  const shown = idx.at(after.confirmed)
  if (!sameNames(t, shown, after.value) || !shown.score || !shown.score.every((v, k) => a.score[k] === v))
    return
  const id = identify(d.analysis.lineup ?? [], shown)
  if (id.pitcherAmbiguous || id.ambiguous || !id.pitcher || !id.slot || id.slot !== t.slot) return
  const [balls, strikes, outs] = a.counts
  let from = p.ms,
    known = Math.max(after.confirmed, post.known)
  let firstCount
  if (balls + strikes === 0) {
    if (
      t.pitchIds[0] !== p.id ||
      p.ms - t.start > 8000 ||
      (before && before.end >= t.start && before.value !== after.value)
    )
      return
    const first = d.counts[upper(d.counts, 'confirmed', p.ms)]
    if (
      !first ||
      first.at < p.ms ||
      first.values[2] !== outs ||
      first.values[0] + first.values[1] !== 1 ||
      Math.abs(first.confirmed - after.confirmed) > 1500
    )
      return
    firstCount = first.values
    known = Math.max(known, first.confirmed)
  } else {
    if (
      !before ||
      before.end <= t.start ||
      before.value !== after.value ||
      after.confirmed - before.end > 30000 ||
      !sameNames(t, idx.at(before.end - 1), after.value)
    )
      return
    from = before.end - 1
  }
  if (
    known >= t.end ||
    known >= after.end ||
    !uninterrupted(idx, from, known) ||
    range(anchors, 'ms', from - 1, known + 1).some((e) => e.id !== p.id) ||
    range(d.events, 'confirmed', from, known + 1).length ||
    range(d.graphics, 'confirmed', from, known + 1).some(
      (g) =>
        (g.field === 'batter' && g.value !== t.batter) ||
        (g.field === 'pitcher' && g.value !== id.pitcher) ||
        g.field === 'call' ||
        g.field === 'final'
    ) ||
    range(d.counts, 'confirmed', p.ms, known + 1).some(
      (c) => !firstCount || c.values.some((v, k) => v !== firstCount[k])
    )
  )
    return
  const end = idx.at(known)
  if (
    !sameNames(t, end, id.pitcher) ||
    !end.counts ||
    (firstCount ?? a.counts).some((v, k) => end.counts[k] !== v)
  )
    return
  return {
    pitchId: p.id,
    ms: p.ms,
    from,
    known,
    readAt: after.confirmed,
    missing: ['pitcher'],
    armReturn: true,
    ...(firstCount ? { firstCount } : {}),
    inning: t.inning,
    side: t.side,
    slot: t.slot,
    no: t.no,
    batter: t.batter,
    pitcher: id.pitcher,
    pitcherNo: id.pitcherNo
  }
}

// A stuck speed graphic can cover the name until the following speed
// disappears. Require two measured deliveries with their own captions,
// a continuously visible score and the same pitcher on both sides.
function maskedArm(d, idx, anchors, pitches, t, p, arms) {
  const a = p?.prior
  if (
    !plate(p) ||
    p.linked ||
    !a?.counts ||
    !sameNames(t, a, undefined) ||
    a.pitcherNo ||
    a.pitchTally != null ||
    a.bases == null ||
    p.actions.some((e) => e.kind === 'inplay')
  )
    return
  const pos = upper(anchors, 'ms', p.ms)
  const prev = pitches.get(anchors[pos - 2]?.id)
  const before = prev?.prior
  if (
    !plate(prev) ||
    !before.pitcher ||
    before.side !== t.side ||
    before.inning !== t.inning ||
    before.pitchTally == null ||
    p.ms - prev.ms > 45000
  )
    return
  const arm = arms[upper(arms, 'confirmed', p.ms)]
  if (!arm || arm.value !== before.pitcher || arm.at <= p.ms) return
  const known = arm.confirmed
  if (
    known >= t.end ||
    known >= anchors[pos]?.ms ||
    known > p.ms + 12000 ||
    known < p.actions[0].confirmed ||
    idx.breaks.some((s) => s.start < known && s.end > prev.ms) ||
    range(d.events, 'confirmed', prev.ms, known + 1).length
  )
    return
  const h = idx.at(known)
  if (
    !sameNames(t, h, arm.value) ||
    h.pitchTally !== before.pitchTally + 2 ||
    h.bases !== a.bases ||
    h.counts?.[2] !== a.counts[2] ||
    !h.score?.every((v, i) => v === a.score[i])
  )
    return
  const id = identify(d.analysis?.lineup ?? [], h)
  if (id.ambiguous || id.pitcherAmbiguous || id.slot !== t.slot || id.pitcher !== arm.value) return
  const shown = range(d.graphics, 'confirmed', prev.ms, known + 1)
  if (shown.some((g) => (g.field === 'pitcher' && g.value !== arm.value) || g.field === 'final')) return
  const radar = shown.filter((g) => isSpeed(g.value, g.field))
  if (
    radar.length !== 2 ||
    radar[0].end >= p.ms ||
    radar[1].end > known ||
    known - radar[1].end > 1500 ||
    !radar.every((r, i) => {
      const delivery = i ? p : prev
      const snap = idx.at(r.confirmed)
      return (
        r.field === 'mph' &&
        r.at >= delivery.ms + 1200 &&
        r.at <= delivery.ms + 8000 &&
        snap.batter === delivery.prior.batter &&
        snap.side === t.side &&
        snap.inning === t.inning
      )
    })
  )
    return
  return {
    pitchId: p.id,
    ms: p.ms,
    from: prev.ms,
    readAt: known,
    known,
    missing: ['pitcher'],
    coveredBySpeed: [before.pitchTally, h.pitchTally],
    inning: t.inning,
    side: t.side,
    slot: t.slot,
    no: t.no,
    batter: t.batter,
    pitcher: id.pitcher,
    pitcherNo: id.pitcherNo
  }
}

// A long insert can hide both names mid-at-bat. Clock proximity alone
// cannot recover them. Require the same pair, score and runners, and one
// step on both the count and the pitcher's counter before the next pitch.
function continuingPair(d, idx, anchors, t, p, post, bats, arms) {
  if (
    !t ||
    !missing(p) ||
    p.ms >= t.end ||
    nextView(post) !== 'plate' ||
    p.actions.some((a) => !['pitch', 'swing'].includes(a.kind))
  )
    return
  const bat = bats[upper(bats, 'confirmed', p.ms) - 1]
  const arm = arms[upper(arms, 'confirmed', p.ms) - 1]
  if (!bat || !arm || bat.end > p.ms || arm.end > p.ms) return
  const from = Math.min(bat.end, arm.end) - 1
  if (from < t.start || p.ms - from > 30000) return
  const left = idx.at(from)
  const last = idx.at(bat.end - 1)
  if (
    !sameNames(t, left, arm.value) ||
    left.pitchTally == null ||
    !left.score ||
    left.bases == null ||
    !last.counts ||
    last.bases !== left.bases ||
    last.batter !== t.batter
  )
    return
  const end = Math.min(t.end, p.ms + 18000, anchors[upper(anchors, 'ms', p.ms)]?.ms ?? Infinity)
  if (post.known >= end || range(anchors, 'ms', from - 1, p.ms + 1).some((e) => e.id !== p.id)) return
  const times = new Set([
    ...range(d.graphics, 'confirmed', p.ms, end).map((g) => g.confirmed),
    ...range(d.counts, 'confirmed', p.ms, end).map((c) => c.confirmed)
  ])
  const [b, s, outs] = last.counts
  const countAt = ([x, y, o]) => (o !== outs || x < b || y < s ? -1 : x - b + y - s)
  let readAt,
    tally = left.pitchTally
  for (const at of [...times].sort((a, b) => a - b)) {
    const h = idx.at(at)
    if (!sameNames(t, h, arm.value) || h.pitchTally == null || !h.counts || h.bases == null) continue
    if (!h.score?.every((v, i) => v === left.score[i]) || h.bases !== left.bases) return
    readAt ??= at
    // Some graphics still show the previous pitch when the names go
    // off air. Only a second, early observation of the very same count
    // can establish a new baseline before a later one-step update.
    if (at <= p.ms + 1500 && countAt(h.counts) === 0 && h.pitchTally === left.pitchTally + 1)
      tally = h.pitchTally
    if (at < post.known || countAt(h.counts) !== 1 || h.pitchTally !== tally + 1) continue
    const id = identify(d.analysis?.lineup ?? [], h)
    if (
      id.ambiguous ||
      id.pitcherAmbiguous ||
      id.batter !== t.batter ||
      id.slot !== t.slot ||
      id.pitcher !== arm.value ||
      !uninterrupted(idx, from, at) ||
      range(d.events, 'confirmed', from, at + 1).length ||
      range(d.graphics, 'confirmed', from, at + 1).some(
        (g) =>
          (g.field === 'pitcher' && g.value !== arm.value) ||
          (g.field === 'batter' && g.value !== t.batter) ||
          (g.field === 'bases' && g.value !== left.bases) ||
          (g.field === 'pitchTally' && (g.value < left.pitchTally || g.value > h.pitchTally)) ||
          ['final', 'call'].includes(g.field)
      ) ||
      range(d.counts, 'confirmed', bat.end - 1, at + 1).some(
        (c) => countAt(c.values) !== 0 && (c.at < p.ms || c.values.some((v, i) => v !== h.counts[i]))
      )
    )
      return
    return {
      pitchId: p.id,
      ms: p.ms,
      from,
      readAt,
      known: at,
      missing: ['batter', 'pitcher'],
      tallyStep: [tally, h.pitchTally],
      countStep: [last.counts, h.counts],
      inning: t.inning,
      side: t.side,
      slot: t.slot,
      no: t.no,
      batter: t.batter,
      pitcher: id.pitcher,
      pitcherNo: id.pitcherNo
    }
  }
}

// The graphic can disappear for the second of two pitches. Require a
// measured take and a measured swing, one new ball and strike, two new
// pitches on the counter and the same participants on both sides. This
// links the names only. It cannot determine the call on either pitch.
function gapPair(d, idx, anchors, pitches, follow, t, p) {
  if (!t || !missing(p) || p.ms >= t.end || !swingOnly(p)) return
  const j = upper(anchors, 'ms', p.ms) - 1
  const a = pitches.get(anchors[j - 1]?.id)
  const fa = follow.get(a?.id),
    fb = follow.get(p.id)
  if (
    !plate(a) ||
    !t.pitchIds.includes(a.id) ||
    a.actions.length !== 1 ||
    p.ms - a.ms < 5000 ||
    p.ms - a.ms > 32000 ||
    nextView(fa) !== 'plate' ||
    !fb ||
    fb.cut != null ||
    fb.fieldMs ||
    fb.plateMs < 600 ||
    fb.samples < 40
  )
    return
  const before = a.prior
  if (
    !before.counts ||
    before.bases == null ||
    before.pitchTally == null ||
    !before.pitcher ||
    !before.score ||
    !sameNames(t, before, before.pitcher) ||
    a.identity.pitcherAmbiguous ||
    a.identity.ambiguous ||
    a.identity.pitcher !== before.pitcher ||
    a.identity.slot !== t.slot
  )
    return
  const [b, s, o] = before.counts
  if (s === 2 || b === 3) return
  const end = Math.min(t.end, p.ms + 18000, anchors[j + 1]?.ms ?? Infinity)
  const changes = range(d.counts, 'confirmed', a.ms, end)
  const lamp = changes.find((c) => c.at >= p.ms)
  if (
    !lamp ||
    lamp.at > p.ms + 6000 ||
    lamp.values[0] !== b + 1 ||
    lamp.values[1] !== s + 1 ||
    lamp.values[2] !== o
  )
    return
  const first = idx.at(lamp.confirmed)
  if (
    first.batter !== t.batter ||
    first.side !== t.side ||
    first.bases !== before.bases ||
    (first.pitcher && first.pitcher !== before.pitcher)
  )
    return
  const entries = range(d.graphics, 'confirmed', a.ms, end)
  for (const g of entries) {
    const at = g.confirmed
    if (at < Math.max(fb.known, lamp.confirmed)) continue
    const h = idx.at(at)
    if (
      !sameNames(t, h, before.pitcher) ||
      h.pitchTally !== before.pitchTally + 2 ||
      h.bases !== before.bases ||
      !lamp.values.every((v, k) => v === h.counts?.[k])
    )
      continue
    if (
      !uninterrupted(idx, a.ms, at) ||
      range(d.events, 'confirmed', a.ms, at + 1).length ||
      entries.some(
        (r) =>
          r.confirmed <= at &&
          ((r.field === 'pitcher' && r.value !== before.pitcher) ||
            (r.field === 'batter' && r.value !== t.batter) ||
            (r.field === 'bases' && r.value !== before.bases) ||
            (r.field === 'pitchTally' && (r.at < p.ms || r.value !== h.pitchTally)) ||
            ['final', 'call'].includes(r.field))
      ) ||
      changes.some((c) => c.confirmed <= at && c.values.some((v, k) => v !== lamp.values[k]))
    )
      return
    return {
      pitchId: p.id,
      ms: p.ms,
      from: a.ms,
      readAt: at,
      known: at,
      missing: ['batter', 'pitcher'],
      paired: true,
      tallyStep: [before.pitchTally, h.pitchTally],
      countStep: [before.counts, lamp.values],
      inning: t.inning,
      side: t.side,
      slot: t.slot,
      no: t.no,
      batter: t.batter,
      pitcher: a.identity.pitcher,
      pitcherNo: a.identity.pitcherNo
    }
  }
}
function swingOnly(p) {
  return p.actions.length === 2 && p.actions[1].kind === 'swing' && p.actions[1].related === p.id
}

// One view of a new batter at 0–0 during a cut cannot identify a pitch.
// Follow two deliveries through a score resync, with 0–0, 1–0, 2–0 and
// three distinct counter readings before the next delivery. Each name
// must appear with all three counts. No assumptions about the cut itself.
function resyncedPair(d, idx, anchors, pitches, follow, t, previous) {
  if (
    !previous ||
    t.inning !== previous.inning ||
    t.side !== previous.side ||
    t.batter === previous.batter ||
    t.slot !== (previous.slot % 9) + 1
  )
    return
  const j = upper(anchors, 'ms', t.start) - 1
  const a = pitches.get(anchors[j]?.id),
    b = pitches.get(anchors[j + 1]?.id)
  if (
    !missing(a) ||
    !plate(b, 4) ||
    !(b.actions[0].platePlayers?.catcher?.length >= 3) ||
    a.ms < previous.end ||
    t.start - a.ms > 1800 ||
    b.ms - a.ms < 6000 ||
    b.ms - a.ms > 22000 ||
    [a, b].some((p) => p.actions.length !== 1)
  )
    return
  const fa = follow.get(a.id),
    fb = follow.get(b.id)
  const l = t.links?.find(
    (v) => v.pitchId === b.id && !v.firstCount && v.from >= t.start && v.from < b.ms && v.readAt > b.ms
  )
  if (!l || !fa || !fa.cut || fa.plateMs < 740 || fa.cut <= t.start || nextView(fb) !== 'plate') return
  const end = Math.min(b.ms + 12000, t.end, anchors[j + 2]?.ms ?? Infinity)
  const counts = range(d.counts, 'confirmed', a.ms, end)
  if (counts.length !== 3) return
  const [zero, one, two] = counts
  if (
    zero.at < a.ms ||
    zero.confirmed > t.start ||
    one.at < b.ms ||
    one.confirmed > l.readAt ||
    two.at <= l.known ||
    counts.some(
      (c, k) => c.event !== zero.event || c.values[0] !== k || c.values[1] || c.values[2] !== zero.values[2]
    )
  )
    return
  const event = d.events[zero.event]
  if (
    !event ||
    event.type !== 'resync' ||
    event.at < a.ms ||
    event.confirmed > t.start ||
    range(d.events, 'confirmed', a.ms, end).length !== 1
  )
    return
  const first = idx.at(t.start),
    second = idx.at(l.readAt)
  const valid = (h, i) =>
    sameNames(t, h, l.pitcher) &&
    h.bases === 0 &&
    h.pitchTally === first.pitchTally + i &&
    counts[i].values.every((v, k) => v === h.counts?.[k]) &&
    h.score?.every((v, k) => v === first.score[k])
  if (first.pitchTally == null || !valid(first, 0) || !valid(second, 1)) return
  const entries = range(d.graphics, 'confirmed', a.ms, end)
  const times = [two.confirmed, fb.known, ...entries.map((g) => g.confirmed)].sort((a, b) => a - b)
  const known = times.find(
    (ms) => ms >= Math.max(two.confirmed, fb.known) && ms < end && valid(idx.at(ms), 2)
  )
  if (
    !known ||
    !uninterrupted(idx, a.ms, known) ||
    entries.some(
      (g) =>
        g.confirmed <= known &&
        ((g.field === 'pitcher' && g.value !== l.pitcher) ||
          (g.field === 'batter' && g.value !== t.batter) ||
          (g.field === 'side' && g.value !== t.side) ||
          (g.field === 'bases' && g.value !== 0) ||
          (g.field === 'pitchTally' &&
            g.value !==
              first.pitchTally + (g.confirmed >= two.confirmed ? 2 : g.confirmed >= one.confirmed ? 1 : 0)) ||
          ['final', 'call'].includes(g.field))
    )
  )
    return
  return {
    pitch: a,
    from: a.ms,
    known,
    readAt: t.start,
    firstCount: one.values,
    secondCount: two.values,
    resyncTally: [first.pitchTally, second.pitchTally, first.pitchTally + 2],
    pitcher: l.pitcher,
    pitcherNo: l.pitcherNo
  }
}

// A long cutaway can leave the old pitcher's tally on screen even after
// the next batter has arrived. Ignore that stale number. Validate the
// first two deliveries after the gap using *two new* radar captions, the
// returning names, counts and an independent step on the refreshed tally.
// This supplies a name only, never a missing pitch, call or result.
function pairedReturn(d, idx, anchors, pitches, follow, t, p, arms, bats) {
  if (!t || !missing(p) || p.ms >= t.end || p.actions.length !== 1 || nextView(follow.get(p.id)) !== 'plate')
    return
  const j = upper(anchors, 'ms', p.ms)
  const other = pitches.get(anchors[j]?.id)
  if (
    !plate(other) ||
    other.ms >= t.end ||
    other.ms - p.ms < 6000 ||
    other.ms - p.ms > 36000 ||
    other.actions.length !== 1 ||
    nextView(follow.get(other.id)) !== 'plate'
  )
    return
  const h = other.prior,
    pitcher = h.pitcher
  if (
    !pitcher ||
    !sameNames(t, h, pitcher) ||
    h.bases == null ||
    !h.score ||
    !h.counts ||
    h.pitchTally == null ||
    h.counts[0] !== 1 ||
    h.counts[1] ||
    other.identity?.pitcherAmbiguous ||
    other.identity?.ambiguous ||
    other.identity?.pitcher !== pitcher ||
    other.identity?.slot !== t.slot
  )
    return
  const arm = arms[upper(arms, 'confirmed', p.ms) - 1],
    bat = bats[upper(bats, 'confirmed', p.ms) - 1]
  if (!arm || !bat || arm.end > p.ms || bat.end > p.ms) return
  const from = Math.min(arm.end, bat.end) - 1
  if (from < t.start || p.ms - from > 75000 || anchors[j - 2]?.ms >= from) return
  const valid = (s, balls) =>
    sameNames(t, s, pitcher) &&
    s.score?.every((v, i) => v === h.score[i]) &&
    s.bases === h.bases &&
    s.counts?.[0] === balls &&
    !s.counts[1] &&
    s.counts[2] === h.counts[2]
  const prior = idx.at(from)
  if (
    !valid(prior, 0) ||
    prior.pitchTally == null ||
    h.pitchTally <= prior.pitchTally ||
    h.pitchTally - prior.pitchTally > 2
  )
    return
  const end = Math.min(t.end, other.ms + 14500, anchors[j + 1]?.ms ?? Infinity)
  const gs = range(d.graphics, 'confirmed', from, end)
  const cs = range(d.counts, 'confirmed', from, end)
  if (
    cs.length < 2 ||
    cs[0].at < p.ms ||
    cs[0].confirmed >= other.ms ||
    cs[1].at < other.ms ||
    cs.slice(0, 2).some(({ values: [b, s, o] }, i) => b !== i + 1 || s || o !== h.counts[2])
  )
    return
  const steps = []
  for (const [i, item] of [p, other].entries()) {
    const last = i ? end : other.ms
    const radar = gs.find(
      (g) => g.at >= item.ms && g.at <= item.ms + 6500 && g.confirmed < last && isSpeed(g.value, g.field)
    )
    const tally = gs.find((g) => g.at > radar?.at && g.confirmed < last && g.field === 'pitchTally')
    if (!tally || tally.value !== h.pitchTally + i) return
    const at = Math.max(cs[i].confirmed, tally.confirmed, radar.confirmed, follow.get(item.id).known)
    if (
      at >= last ||
      at > item.ms + 14500 ||
      !valid(idx.at(at), i + 1) ||
      idx.at(at).pitchTally !== tally.value
    )
      return
    steps.push(at)
  }
  const [readAt, known] = steps
  if (
    !uninterrupted(idx, from, known) ||
    range(d.events, 'confirmed', from, known + 1).length ||
    cs[2]?.confirmed <= known ||
    gs.some(
      (g) =>
        g.confirmed <= known &&
        ((g.field === 'pitcher' && g.value !== pitcher) ||
          (g.field === 'batter' && g.value !== t.batter) ||
          (g.field === 'side' && g.value !== t.side) ||
          (g.field === 'bases' && g.value !== h.bases) ||
          (g.field === 'pitchTally' &&
            g.value !== (g.at < p.ms ? prior.pitchTally : h.pitchTally + Number(g.at >= other.ms))) ||
          ['final', 'call'].includes(g.field))
    )
  )
    return
  return {
    pitchId: p.id,
    ms: p.ms,
    from,
    readAt,
    known,
    missing: ['batter', 'pitcher'],
    inning: t.inning,
    side: t.side,
    slot: t.slot,
    batter: t.batter,
    no: t.no,
    pitcher,
    pitcherNo: other.identity.pitcherNo,
    returnTally: [h.pitchTally, h.pitchTally + 1],
    countStep: [cs[0].values, cs[1].values]
  }
}

export function additionalNames(d, idx, anchors, turns, groups) {
  const pitches = new Map(groups.flatMap((g) => g.pitches.map((p) => [p.id, p])))
  const follow = new Map((d.analysis?.vision?.follow ?? []).map((f) => [f.pitchId, f]))
  const matches = []
  const arms = (d.graphics ?? []).filter((g) => g.field === 'pitcher')
  const bats = (d.graphics ?? []).filter((g) => g.field === 'batter')
  for (const pitch of pitches.values()) {
    const t = turns[upper(turns, 'start', pitch.ms) - 1]
    const link =
      continuingPair(d, idx, anchors, t, pitch, follow.get(pitch.id), bats, arms) ??
      gapPair(d, idx, anchors, pitches, follow, t, pitch) ??
      pairedReturn(d, idx, anchors, pitches, follow, t, pitch, arms, bats)
    if (link) matches.push({ pitch, turn: t, link })
  }
  for (const [i, t] of turns.entries()) {
    for (const k of t.pitchIds) {
      const pitch = pitches.get(k)
      const link =
        returningArm(d, idx, anchors, t, pitch, follow.get(k), arms) ??
        maskedArm(d, idx, anchors, pitches, t, pitch, arms)
      if (link) matches.push({ pitch, turn: t, link })
    }
    const result =
      openingPair(d, idx, anchors, pitches, t) ??
      resyncedPair(d, idx, anchors, pitches, follow, t, turns[i - 1]) ??
      hiddenAtContact(d, idx, anchors, pitches, follow, t, turns[i - 1], turns[i + 1])
    if (!result) continue
    const { pitch, ...proof } = result
    const { inning, side, slot, batter, no } = t
    matches.push({
      pitch,
      turn: t,
      link: {
        pitchId: pitch.id,
        ms: pitch.ms,
        missing: ['batter', 'pitcher'],
        inning,
        side,
        slot,
        batter,
        no,
        ...proof
      }
    })
  }
  return matches
}
