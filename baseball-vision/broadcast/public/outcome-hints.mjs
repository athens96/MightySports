import { nextView, viewText } from './follow.mjs'
import { upper, range } from './time-index.mjs'
import { outcomes } from './scoring.mjs'
import { occupied, parseTotals } from './lineup.mjs'
import { fromPitch, pairedApproach } from './field-plays.mjs'
import { contextHeld, contextualPitch } from './observations.mjs'

// A third strike is only a possibility. Distinguish the batter still at
// the plate from a separate runner going to second in the next shot.
function jointPlay(p, field, f, idx, h, runs, breaks) {
  const a = p.prior
  if (
    !f.box ||
    breaks.length ||
    h.end ||
    h.late ||
    h.outs !== 1 ||
    runs ||
    h.at - p.ms > 45000 ||
    a.bases !== 1 ||
    h.to !== 2 ||
    a.counts[1] !== 2 ||
    a.pitchTally == null ||
    !a.pitcher ||
    p.actions[0].ball.length < 7 ||
    !p.actions[0].platePlayers?.catcher?.length ||
    !p.actions.some(
      (e) => e.kind === 'swing' && e.signals.includes('swingArc') && e.player.length >= 6 && e.ms < f.cut
    )
  )
    return
  const next = idx.at(h.at)
  if (
    next.pitcher !== a.pitcher ||
    next.pitchTally !== a.pitchTally + 1 ||
    !next.batter ||
    next.batter === a.batter ||
    !next.counts ||
    next.counts[0] ||
    next.counts[1]
  )
    return
  const route = pairedApproach(p, field)
  if (!route || route.ms < f.cut || route.known >= h.at) return
  const mid = range(idx.graphics, 'confirmed', p.ms, h.at + 1)
  if (
    mid.some(
      (g) =>
        (g.field === 'bases' && ![a.bases, h.to].includes(g.value)) ||
        (g.field === 'pitcher' && g.value !== a.pitcher) ||
        (g.field === 'batter' && ![a.batter, next.batter].includes(g.value)) ||
        (g.field === 'pitchTally' && ![a.pitchTally, next.pitchTally].includes(g.value))
    )
  )
    return
  return route
}

const bases = (n) => (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1)
const forced = (n) => (n | (n + 1)) & 7

// Independent post-play observations. Never connect tracking or assign a
// source time through an ad. Short black edits after play are disclosed and require
// a new named 0-0 or a separately confirmed change of inning.
function opening(idx, t, next, before, limit) {
  if (next?.beforeRelief) next = { ...next, start: next.beforeRelief.at, end: next.beforeRelief.end }
  if (
    !next ||
    next.slot !== (t.slot % 9) + 1 ||
    next.batter === t.batter ||
    next.side !== t.side ||
    next.inning !== t.inning ||
    next.start >= limit
  )
    return
  const last = Math.min(limit, next.end, next.start + 6000)
  const times = [
    next.start,
    ...range(idx.timeline, 'start', next.start, last).map((s) => s.start),
    ...range(idx.graphics, 'confirmed', next.start, last)
      .filter((g) => g.field === 'bases')
      .map((g) => g.confirmed)
  ].sort((a, b) => a - b)
  for (const at of times) {
    const s = idx.at(at)
    if (
      s.inning !== t.inning ||
      s.side !== t.side ||
      s.batter !== next.batter ||
      (s.slot && s.slot !== next.slot) ||
      !s.counts
    )
      continue
    if (s.counts[0] || s.counts[1]) return
    const outs = s.counts[2] - before.counts[2]
    // With an empty diamond and one more out there is no surviving runner.
    if (s.bases == null && !(before.bases === 0 && outs === 1)) continue
    return {
      at,
      known: at,
      score: s.score,
      to: s.bases ?? 0,
      outs,
      source: '다음 타자 ' + next.batter + ' 0-0'
    }
  }
}

// A cutaway can show a fielder running sideways between two short wipes.
// Recheck the actual track, then require independent evidence on both sides.
// This only allows an advisory out. The motion candidate stays in the log
// and remains a boundary for all pitch and play accounting.
function fieldCutaway(idx, t, next, p, f, anchors, i) {
  const e = anchors[i]
  if (
    !next ||
    !e ||
    !contextHeld(e) ||
    !e.signals.includes('lateral') ||
    e.hold ||
    e.ball.length ||
    e.platePlayers?.batter?.length ||
    !contextualPitch(e, idx.timeline, idx.graphics).signals.includes('lateral') ||
    !p.prior.pitcher ||
    p.prior.pitchTally == null ||
    p.prior.bases !== 0 ||
    !p.actions.some((a) => a.kind === 'swing')
  )
    return
  const limit = Math.min(p.ms + 45000, anchors[i + 1]?.ms ?? Infinity)
  const h = opening(idx, t, next, p.prior, limit)
  if (!h || h.to !== 0 || h.outs !== 1 || h.score.some((c, i) => c !== p.prior.score[i])) return
  const after = idx.at(h.at)
  if (after.pitcher !== p.prior.pitcher || after.pitchTally !== p.prior.pitchTally) return
  const cuts = range(idx.stops, 'start', p.ms, h.at + 1)
  if (
    cuts.length !== 2 ||
    cuts.some((s) => s.kind !== 'black' || s.end - s.start > 250) ||
    cuts[0].start <= f.known ||
    e.startMs < cuts[0].end ||
    e.endMs >= cuts[1].start ||
    e.confirmed >= cuts[1].start ||
    cuts[1].end >= h.at ||
    range(idx.timeline, 'start', cuts[0].start, cuts[1].start).some((s) => s.kind === 'active') ||
    range(idx.graphics, 'confirmed', p.ms, h.at + 1).some(
      (g) => g.field === 'pitchTally' && g.value !== p.prior.pitchTally
    )
  )
    return
  h.source += ' · 두 전환 사이 공·타자 없이 옆으로 이동한 동작은 보류 · 같은 투수와 투구 수 재확인'
  return { h, limit }
}

// A replay can include a lateral movement without a batter or ball.
// The changed bases must be seen *before* that cut and separately with
// the next named hitter, the same tally, and precisely one extra out.
function baseChangeBeforeCut(idx, t, next, p, f, anchors, i) {
  const held = anchors[i],
    before = p.prior
  if (
    !held ||
    !next ||
    !contextHeld(held) ||
    held.hold ||
    held.ball.length ||
    held.view !== 'plate' ||
    held.platePlayers?.batter ||
    !held.signals.includes('isolated') ||
    !contextualPitch(held, idx.timeline, idx.graphics).signals.includes('isolated') ||
    !before.bases ||
    !before.pitcher ||
    before.pitchTally == null ||
    held.ms < t.end ||
    !p.actions.some((a) => a.kind === 'swing') ||
    !p.actions.some((a) => a.kind === 'flight' && a.view === 'field' && a.ball.length >= 5)
  )
    return
  const limit = Math.min(p.ms + 60000, anchors[i + 1]?.ms ?? Infinity)
  const h = opening(idx, t, next, before, limit)
  if (
    !h ||
    h.outs !== 1 ||
    !h.to ||
    h.to === before.bases ||
    h.at <= held.confirmed ||
    h.score.some((v, i) => v !== before.score[i]) ||
    range(idx.stops, 'start', p.ms, h.at + 1).length
  )
    return
  const same = (s) =>
    s.side === before.side &&
    s.inning === before.inning &&
    s.pitcher === before.pitcher &&
    s.pitchTally === before.pitchTally &&
    s.bases === h.to
  const changes = range(idx.bases, 'confirmed', f.known, t.end + 1)
  const label = changes[0]
  if (
    !same(idx.at(h.at)) ||
    !label ||
    label.at < f.known ||
    label.confirmed + 800 > label.end ||
    changes.some((g) => g.value !== h.to) ||
    !same(idx.at(label.confirmed)) ||
    idx.at(label.confirmed).batter !== t.batter ||
    range(idx.graphics, 'confirmed', p.ms, h.at + 1).some(
      (g) => g.field === 'pitchTally' && g.value !== before.pitchTally
    ) ||
    range(idx.timeline, 'start', t.end, held.confirmed + 1).some((s) => s.kind === 'active')
  )
    return
  h.source += ' · 화면 전환 전후 같은 주자 배치와 투구 수 확인 · 공과 타자가 없는 중간 동작은 보류'
  return { h, limit }
}

// An overlay can return after the next delivery. Only the new hitter's
// own confirmed first count can identify that pitch. A 0-0 in isolation
// or a score change across a gap cannot establish the previous result.
function lateScoring(d, idx, t, next, p, f, anchors, limit, follow) {
  const jFirst = upper(anchors, 'ms', p.ms)
  const first = anchors[jFirst]
  if (
    !first ||
    first.kind !== 'pitch' ||
    first.hold ||
    first.review === 'reject' ||
    !next ||
    first.ms <= t.end ||
    first.ms >= next.start ||
    p.prior.bases !== 0 ||
    f.fieldMs < 900 ||
    p.actions[0].ball.length < 6
  )
    return
  const link = next.links?.find(
    (a) => a.pitchId === first.id && a.firstCount && (!a.secondCount || a.resyncTally)
  )
  const pair = link?.resyncTally
  if (pair) {
    // A score change first seen in the middle of the next pitch is
    // ambiguous. The two consecutive count and counter steps must be
    // validated before crediting even a hint to the previous hitter.
    if (
      !p.actions.some((a) => a.kind === 'swing') ||
      pair[0] !== p.prior.pitchTally + 1 ||
      first.ms - p.ms > 65000 ||
      !next.links.some((a) => a.pitchId === anchors[jFirst + 1]?.id)
    )
      return
    limit = Math.min(p.ms + 90000, anchors[jFirst + 2]?.ms ?? Infinity)
  } else if (nextView(follow.get(first.id)) !== 'plate') return
  if (
    !link ||
    link.known >= limit ||
    link.readAt < first.ms ||
    link.known <= link.readAt ||
    !link.missing.includes('batter') ||
    link.firstCount[2] !== p.prior.counts[2] ||
    link.firstCount[0] + link.firstCount[1] !== 1 ||
    !link.pitcher ||
    link.pitcher !== p.prior.pitcher ||
    !first.platePlayers?.batter?.length ||
    !first.player.length
  )
    return
  const h = opening(idx, t, next, p.prior, link.known)
  if (!h || h.to !== 0 || h.outs !== 0 || h.at <= first.ms) return
  const j = t.side === 'home' ? 1 : 0
  if (h.score[j] !== p.prior.score[j] + 1 || h.score[1 - j] !== p.prior.score[1 - j]) return
  const counts = range(d.counts, 'confirmed', first.ms, link.known + 1)
  if (
    counts.length !== (pair ? 3 : 2) ||
    counts[0].confirmed > h.at ||
    counts[0].at < first.ms ||
    counts[0].values[0] ||
    counts[0].values[1] ||
    (pair ? counts[2].confirmed > link.known : counts[1].confirmed !== link.known)
  )
    return
  const changes = range(d.events, 'confirmed', p.ms, link.known + 1)
  if (
    changes.length !== 1 ||
    changes[0].type !== 'resync' ||
    changes[0].inning !== t.inning ||
    changes[0].at < first.ms ||
    changes[0].confirmed > link.readAt
  )
    return
  h.known = Math.max(link.known, follow.get(first.id).known)
  h.source += pair
    ? ' · 다음 타자의 두 투구와 투구 수 ' + pair.join(' → ') + ' 확인 · 점수판 재등장 후 1득점'
    : ' · 이름 자막보다 앞선 다음 투구와 첫 카운트 확인 · 점수판 재등장 후 1득점'
  if (pair) h.limit = limit
  h.late = true
  return h
}

// The first pitch to the next hitter can precede the name caption. Require
// the actual change in outs or runner occupancy BEFORE that pitch. The next
// name, one lamp and two distinct deliveries on the same pitcher's tally
// corroborate the change later. A scoring play uses lateScoring separately.
function lateOpening(d, idx, t, next, p, f, first, limit, follow) {
  const a = p.prior
  const link = next?.links?.find((l) => l.pitchId === first?.id && l.missing.includes('batter'))
  const after = follow.get(first?.id)
  if (
    !link ||
    !after ||
    a.bases == null ||
    a.pitchTally == null ||
    !a.pitcher ||
    a.pitcher !== link.pitcher ||
    t.side !== next.side ||
    t.inning !== next.inning ||
    (t.slot % 9) + 1 !== next.slot ||
    t.batter === next.batter ||
    first.ms < t.end ||
    first.ms >= next.start ||
    next.start > first.ms + 15000 ||
    first.kind !== 'pitch' ||
    first.hold ||
    first.review === 'reject' ||
    first.ball.length < 6 ||
    !first.platePlayers?.batter?.length ||
    !first.player.length ||
    after.fieldMs ||
    after.cut != null ||
    after.plateMs < 500 ||
    after.samples < 25 ||
    f.fieldMs < 750 ||
    !p.actions.some((a) => a.kind === 'swing') ||
    !p.actions.some(
      (a) => (a.kind === 'run' && a.player.length >= 5) || (a.kind === 'flight' && a.ball.length >= 5)
    ) ||
    p.actions[0].ball.length < 6 ||
    p.identity.pitcherAmbiguous ||
    p.identity.pitcherFromNumber
  )
    return
  const until = Math.min(next.end, limit, first.ms + 16000)
  const names = range(idx.graphics, 'confirmed', p.ms, until)
  const counts = range(d.counts, 'confirmed', p.ms, until)
  const step = counts.find((c) => c.confirmed >= first.ms && c.values[0] + c.values[1] === 1)
  if (!step || step.at < first.ms + 900 || step.confirmed < first.confirmed) return
  const outs = step.values[2] - a.counts[2]
  const earlier = counts.filter(
    (c) =>
      c.confirmed < first.ms &&
      !(c.confirmed >= first.ms - 500 && !c.values[0] && !c.values[1] && c.values[2] === step.values[2])
  )
  // Re-reading a single named count after the next pitch is insufficient
  // unless the counter is also current and the pre-pitch change is visible.
  const returned = idx.at(link.readAt)
  const same = (h) =>
    h.side === t.side &&
    h.inning === t.inning &&
    h.batter === next.batter &&
    h.pitcher === a.pitcher &&
    h.bases != null &&
    h.score?.every((v, i) => v === a.score[i])
  if (!same(returned) || !returned.counts || returned.counts[2] !== step.values[2]) return
  const shown = returned.counts[0] + returned.counts[1]
  if (shown > 1 || returned.pitchTally !== a.pitchTally + 1 + shown) return
  const ready = Math.max(step.confirmed, link.known, after.known)
  const known = [ready, ...names.map((g) => g.confirmed)].find((ms) => {
    if (ms < ready || ms >= until) return false
    const h = idx.at(ms)
    return (
      same(h) &&
      h.pitchTally === a.pitchTally + 2 &&
      h.bases === returned.bases &&
      step.values.every((v, i) => h.counts?.[i] === v)
    )
  })
  if (
    !known ||
    range(d.events, 'confirmed', p.ms, known + 1).length ||
    range(idx.stops, 'start', p.ms, known + 1).length ||
    counts.some(
      (c) =>
        c.confirmed >= first.ms &&
        c.confirmed <= known &&
        c !== step &&
        (c.confirmed > step.confirmed || c.values[0] || c.values[1] || c.values[2] !== step.values[2])
    ) ||
    names.some(
      (g) =>
        g.confirmed <= known &&
        ((g.field === 'pitcher' && g.value !== a.pitcher) ||
          (g.field === 'batter' && g.value !== (g.confirmed < first.ms ? t.batter : next.batter)) ||
          (g.field === 'side' && g.value !== a.side) ||
          (g.field === 'pitchTally' &&
            (g.value < a.pitchTally || g.value > a.pitchTally + (g.confirmed < first.ms ? 1 : 2))) ||
          (g.field === 'bases' && g.confirmed >= first.ms && g.value !== returned.bases) ||
          ['final', 'call'].includes(g.field))
    )
  )
    return
  let at,
    to = returned.bases
  const before = names.filter((g) => g.field === 'bases' && g.confirmed < first.ms)
  if (outs === 1 && earlier.length === 1 && earlier[0].values[2] === step.values[2]) {
    at = earlier[0].confirmed
    if (at < f.known || (before.at(-1)?.value ?? a.bases) !== to) return
    if (before.length) at = Math.max(at, before.at(-1).confirmed)
  } else if (
    outs === 0 &&
    !earlier.length &&
    a.bases === 0 &&
    before.length === 1 &&
    before[0].value === 1 &&
    before[0].confirmed > f.known &&
    (to === 1 || to === 2) &&
    shown === 0
  ) {
    at = before[0].confirmed
    to = 1
  } else return
  const source =
    (outs ? '다음 투구 전에 아웃 증가' : '다음 투구 전에 1루 점유') +
    ' · ' +
    next.batter +
    ' 첫 투구 뒤 ' +
    step.values.slice(0, 2).join('-') +
    ' · 같은 투수의 투구 수 ' +
    a.pitchTally +
    ' → ' +
    (a.pitchTally + 2) +
    (to !== returned.bases ? ' · 다음 타자 때 2루 점유, 추가 진루 시점 미확인' : '')
  return { at, known, score: returned.score, to, outs, source, late: true }
}

function inningEnd(t, next, p, tables, final, fieldAction, relay) {
  const [, strikes, outs] = p.prior.counts
  // The third out never lights a third lamp. Only consider two outs if a
  // runner was on and the camera showed fielding and tracked players.
  // With two strikes a strikeout plus caught stealing is possible.
  // Require additional ball tracks and a separate pair at first base.
  const pair =
    outs === 1 &&
    (strikes < 2 || relay) &&
    p.prior.bases &&
    fieldAction &&
    p.actions.some((a) => a.kind === 'swing') &&
    p.actions.some(
      (a) => a.kind === 'run' && a.ms >= p.ms + 900 && a.ms <= p.ms + 6500 && a.player.length >= 5
    )
  if (outs !== 2 && !pair) return
  const card = tables.find((r) => r.side === t.side && r.inning === t.inning && !r.conflict)
  if (
    card &&
    next &&
    next.side !== t.side &&
    card.at >= t.end &&
    card.at > p.ms &&
    (!pair || card.at - p.ms <= 35000)
  )
    return {
      at: card.at,
      known: card.known,
      score: card.totals.map((team) => team[0]),
      outs: pair ? 2 : 1,
      card: true,
      end: true,
      source: pair
        ? '1아웃에서 주자·스윙·수비 이동 뒤 이닝 집계표와 공수 전환'
        : '2아웃 후 교대 표와 공수 전환'
    }
  if (!pair && !next && final.captionMs > p.ms && final.winner && final.winner !== t.side)
    return {
      at: final.captionMs,
      known: final.captionMs,
      score: final.score,
      outs: 1,
      end: true,
      source: '2아웃 후 경기 종료 자막'
    }
}

// Some recordings skip the next half entirely. A result can be flagged
// using only evidence up to the start of the break. Do not read a later
// score, recover the missing half or assign the play to the scorebook.
function endBeforeBreak(idx, t, p, field, speed, limit) {
  const before = p.prior
  if (
    !speed ||
    speed.pitcher !== before.pitcher ||
    speed.batter !== t.batter ||
    before.pitchTally == null ||
    before.counts[2] !== 1 ||
    before.counts[1] === 2 ||
    !(before.bases & 1) ||
    !p.actions.some((a) => a.kind === 'contact' && a.ball.length >= 4) ||
    !p.actions.some((a) => a.kind === 'swing') ||
    !p.actions.some((a) => a.kind === 'flight' && a.view === 'field' && a.ball.length >= 5)
  )
    return
  const first = field.find(
    (s) =>
      s.parent === p.id &&
      s.people >= 3 &&
      s.routes.length === 1 &&
      s.routes[0].nearby &&
      s.routes[0].from === 0 &&
      s.routes[0].to === 1 &&
      s.routes[0].ms >= p.ms + 3100 &&
      s.routes[0].ms <= p.ms + 7500 &&
      fromPitch(s, p).length
  )
  if (!first) return
  const stop = idx.stops[upper(idx.stops, 'start', p.ms)]
  if (stop?.kind !== 'intermission' || stop.start >= limit || stop.start > p.ms + 35000) return
  const cards = range(idx.graphics, 'confirmed', p.ms, stop.start).filter((g) => g.field === 'rhe')
  const card = cards[0],
    totals = card && parseTotals(card.value)
  if (
    !totals ||
    cards.some((g) => g.value !== card.value) ||
    card.at < t.end ||
    card.at < first.known ||
    card.at < speed.known ||
    card.end - card.confirmed < 1000 ||
    stop.start - card.end > 1000 ||
    totals.some((r, i) => r[0] !== before.score[i])
  )
    return
  const after = idx.at(t.end - 750)
  if (after.pitchTally !== before.pitchTally || after.pitcher !== before.pitcher || after.batter !== t.batter)
    return
  return {
    at: card.at,
    known: stop.start,
    score: before.score,
    outs: 2,
    card: true,
    end: true,
    source: '타구·수비 송구와 1루 접근 후 무득점 이닝표 및 이닝 휴식 확인 · 다음 공수 미확인'
  }
}

// Missing lamps are not empty bases. Re-read both sides of the same
// pitch only when the score, count and named hitter are all unchanged.
// The original snapshot is immutable and the later sample has its own time.
function bracketedEmpty(idx, t, p, anchors, limit) {
  const history = idx.bases
  const k = upper(history, 'confirmed', p.ms)
  const left = history[k - 1],
    right = history[k]
  if (
    !left ||
    !right ||
    left.value !== 0 ||
    right.value !== 0 ||
    left.end > p.ms ||
    left.end <= t.start ||
    left.end <= left.confirmed ||
    p.ms - left.end > 10000 ||
    right.at < p.ms ||
    right.confirmed - p.ms > 3500 ||
    right.confirmed >= limit ||
    right.confirmed >= t.end
  )
    return
  const start = left.end - 1
  if (
    range(idx.stops, 'start', start, right.confirmed + 1).length ||
    range(anchors, 'ms', start, right.confirmed + 1).some((q) => q.id !== p.id) ||
    range(idx.counts, 'confirmed', start, right.confirmed + 1).some((c) =>
      c.values.some((v, i) => v !== p.prior.counts[i])
    )
  )
    return
  for (const at of [start, right.confirmed]) {
    const a = idx.at(at)
    if (
      a.bases !== 0 ||
      a.inning !== t.inning ||
      a.batter !== t.batter ||
      a.side !== t.side ||
      !a.counts ||
      !a.score ||
      a.counts.some((v, i) => v !== p.prior.counts[i]) ||
      a.score.some((v, i) => v !== p.prior.score[i])
    )
      return
  }
  return { before: start, known: right.confirmed }
}

function outcome(view, p, h, runs, from) {
  const [balls, strikes] = p.prior.counts
  const { outs, to, end } = h
  const flags = new Set(p.actions.map((e) => e.kind))
  const live = flags.has('inplay') || flags.has('contact')
  if (from == null) {
    if (end && view === 'field') return [null, '수비 화면 뒤 공수 교대 · 마지막 아웃 대상 확인']
    return
  }
  if (view === 'plate' && !live) {
    if (strikes === 2 && outs === 1 && !runs && (end || to === from)) return ['K', '2스트라이크 후 아웃']
    if (
      balls === 3 &&
      !flags.has('swing') &&
      outs === 0 &&
      to === forced(from) &&
      runs === Number(from === 7)
    )
      return ['BB', '3볼 후 밀어내기 진루 또는 1루 점유']
  }
  if (view !== 'field') return
  if (outs === 2 && from) return ['DP', '수비 장면 뒤 아웃 2개']
  // With a force in play, a third out at another base looks exactly
  // like a putout of the hitter on the next inning's empty scoreboard.
  if (end && outs === 1 && !runs && from & 1)
    return [null, '공수 교대 · 타자 아웃 또는 선행 주자 포스 아웃 확인']
  if (outs === 1 && !runs && (end || to === from)) return ['OUT', '수비 장면 뒤 아웃 1개']
  if (
    outs === 1 &&
    !end &&
    !runs &&
    (from === 1 || from === 2 || from === 3) &&
    to === from * 2 &&
    flags.has('bunt') &&
    !flags.has('swing')
  )
    return [
      null,
      '번트 자세 뒤 ' + occupied(from) + ' → ' + occupied(to) + ' · 아웃 1개 증가 · 희생번트 여부 확인'
    ]
  if (outs === 1 && !runs && from && to)
    return [null, occupied(from) + ' → ' + occupied(to) + ' · 아웃 1개 증가, 대상 확인']
  if (outs === 1 && runs === 1 && from & 4 && !end) return [null, '아웃과 3루 주자 득점 · 희생타 여부 확인']
  if (outs !== 0) return
  if (!to && runs === bases(from) + 1) return ['HR', '타자까지 득점하고 주자 없음']
  if (!to) return
  const base = to & 1 ? 1 : to & 2 ? 2 : 3
  if (!from && base > 1) return [null, base + '루 도달 · 장타 또는 추가 진루 확인']
  if (base === 1) return ['REACH', '타구 후 1루 출루 · 안타·실책 등 확인']
}

// Three consecutive reads can confirm the names just after the throw.
// Limit an advisory comparison to the same batter, a real ball in flight
// and lamps already visible at release. Never backfill the release record.
function inFlightOpening(idx, t, p, link, f) {
  const ball = p.actions[0].ball
  const until = Math.min(p.ms + 250, ball.at(-1)?.ms ?? p.ms)
  if (
    !link?.missing.includes('batter') ||
    link.ms !== p.ms ||
    link.from !== p.ms ||
    link.readAt < p.ms ||
    link.readAt > until + 500 ||
    !link.pitcher ||
    t.start >= p.ms ||
    t.end <= link.known ||
    f.cut == null ||
    link.known >= f.cut ||
    ball.length < 6 ||
    !p.actions.some((a) => a.kind === 'swing') ||
    !p.actions.some((a) => a.kind === 'inplay' || a.kind === 'contact')
  )
    return
  const h = idx.at(link.readAt)
  const lamps = idx.counts[upper(idx.counts, 'confirmed', link.readAt) - 1]
  if (
    !h.counts ||
    h.bases == null ||
    h.pitchTally == null ||
    !lamps ||
    lamps.at > p.ms ||
    lamps.values.some((v, i) => v !== h.counts[i]) ||
    h.batter !== t.batter ||
    h.pitcher !== link.pitcher ||
    h.side !== t.side ||
    h.inning !== t.inning ||
    (h.slot && h.slot !== t.slot) ||
    range(idx.stops, 'start', p.ms - 1, link.known + 1).length
  )
    return
  for (const field of ['batter', 'pitcher', 'bases', 'pitchTally']) {
    const g = idx.graphics.findLast((g) => g.field === field && g.confirmed <= link.readAt)
    if (!g || g.at > until || g.end <= link.readAt || g.value !== h[field]) return
  }
  return { ...p, prior: h, identity: link }
}

// When the cut itself hides release, wait for the names, the base lights
// and a radar reading on the same delivery. Keep the pitch's original
// snapshot and the confirmation clocks separate from this later hint.
function returningNames(idx, t, p, link, f, speed) {
  const e = p.actions[0]
  if (
    !speed ||
    speed.batter !== t.batter ||
    speed.pitcher !== link.pitcher ||
    !link.missing.includes('batter') ||
    link.ms !== p.ms ||
    link.from !== p.ms ||
    link.readAt < p.ms ||
    link.readAt > p.ms + 720 ||
    link.known > p.ms + 900 ||
    !e.signals.includes('lateArrival') ||
    !e.platePlayers?.catcher ||
    !e.platePlayers.batter ||
    !p.actions.some((a) => a.kind === 'swing') ||
    !p.actions.some((a) => a.kind === 'inplay') ||
    f.cut == null ||
    f.fieldMs < 900 ||
    f.cut > speed.known ||
    speed.known >= t.end
  )
    return
  const through = Math.min(f.cut, p.ms + 970)
  const lamp = idx.bases.findLast((g) => g.confirmed <= through)
  if (!lamp || lamp.at < p.ms - 350 || lamp.at > p.ms + 450 || lamp.end <= link.readAt) return
  const at = Math.max(link.readAt, lamp.confirmed)
  if (at >= through || range(idx.stops, 'start', p.ms - 1, speed.known + 1).length) return
  const s = idx.at(at),
    pre = idx.at(speed.at - 1)
  if (
    !s.counts ||
    s.batter !== t.batter ||
    s.pitcher !== link.pitcher ||
    s.inning !== t.inning ||
    s.side !== t.side ||
    s.pitchTally == null ||
    s.bases == null ||
    pre.batter !== t.batter ||
    pre.inning !== t.inning ||
    pre.side !== t.side ||
    !pre.counts ||
    s.counts.some((v, k) => v !== pre.counts[k]) ||
    idx.counts[upper(idx.counts, 'confirmed', at) - 1]?.at > p.ms
  )
    return
  for (const key of ['batter', 'pitcher', 'pitchTally', 'side']) {
    const g = idx.graphics.findLast((g) => g.field === key && g.confirmed <= at)
    if (!g || g.at > p.ms + 175 || g.at < p.ms - 350 || g.value !== s[key] || g.end <= at) return
  }
  // Either the same named batter was already up before the cut or the
  // dissolve catches the first delivery, before any runners are on.
  const same =
    t.start < p.ms &&
    t.first.pitchTally === s.pitchTally &&
    t.first.bases === s.bases &&
    s.counts.every((v, k) => v === t.first.counts?.[k])
  const opening =
    link.duringFlight &&
    t.start === link.readAt &&
    e.signals.includes('dissolve') &&
    e.ball.length >= 5 &&
    s.bases === 0 &&
    s.counts[2] === 0 &&
    s.pitchTally === 1
  if (!same && !opening) return
  return { ...p, prior: s, identity: link, known: Math.max(p.known, speed.known), afterCutAt: at }
}

// This is an advisory layer only. It never supplies a plate appearance,
// pitcher result, hit or RBI to either the caption or reviewed scorebook.
export function suggestOutcomes(d, index, turns, groups, anchors, tables, final, field = [], speeds = []) {
  const follow = d.analysis?.vision?.follow
  if (!follow?.length || !turns.length) return []
  const map = new Map(follow.map((f) => [f.pitchId, f]))
  const last = new Map(groups.map((g) => [g.last.id, g]))
  const idx = {
    ...index,
    timeline: d.spans,
    graphics: d.graphics ?? [],
    counts: d.counts,
    bases: (d.graphics ?? []).filter((x) => x.field === 'bases')
  }
  const suggestions = []
  for (const [i, t] of turns.entries()) {
    const next = turns[i + 1]
    const tail = t.links?.findLast((a) => a.ms > (t.lastPitchMs ?? -1))
    const group = last.get(tail?.pitchId ?? t.pitchIds.at(-1))
    let p = group?.last
    const f = map.get(p?.id)
    const speed = speeds.find((s) => s.pitchId === p?.id)
    const heldView =
      !nextView(f) &&
      f &&
      speed &&
      f.fieldMs === 0 &&
      f.plateMs >= 280 &&
      f.samples >= 40 &&
      (f.cut == null || f.cut - f.ms >= 2900) &&
      p?.prior.counts?.[1] === 2 &&
      p.actions[0].ball.length >= 8 &&
      p.actions[0].platePlayers?.catcher?.length >= 3 &&
      p.actions.some((a) => a.kind === 'swing' && a.signals.includes('swingArc') && a.player.length >= 6) &&
      p.actions.every(
        (a) =>
          a.kind === 'pitch' ||
          a.kind === 'swing' ||
          (a.kind === 'run' && a.ms >= p.ms + 1500 && a.shotStart === p.actions[0].shotStart)
      )
    const view = heldView ? 'plate' : nextView(f)
    if (tail) {
      if (view !== 'field') continue
      p = inFlightOpening(idx, t, p, tail, f) ?? returningNames(idx, t, p, tail, f, speed)
      if (!p) continue
    }
    if (
      !view ||
      group.held ||
      p.actions[0].hold ||
      p.continued ||
      p.conflicts.length ||
      p.after.call ||
      p.prior.batter !== t.batter ||
      p.prior.side !== t.side ||
      p.prior.inning !== t.inning ||
      !p.prior.counts ||
      p.actions[0].ball.length < 4 ||
      !p.actions[0].player.length ||
      !p.actions[0].platePlayers?.batter?.length ||
      (t.links ?? []).some((a) => a.ms > p.ms)
    )
      continue
    const following = upper(anchors, 'ms', p.ms)
    let limit = Math.min(p.ms + 75000, anchors[following]?.ms ?? Infinity)
    const fieldAction = view === 'field' && p.actions.some((a) => a.kind === 'inplay' || a.kind === 'contact')
    const relay =
      fieldAction &&
      p.prior.counts[1] === 2 &&
      p.prior.bases === 1 &&
      p.prior.counts[2] === 1 &&
      p.actions.some((a) => a.kind === 'swing' && a.signals.includes('swingArc')) &&
      field.find(
        (scene) =>
          scene.parent === p.id &&
          scene.known < limit &&
          scene.balls >= 2 &&
          scene.people >= 3 &&
          scene.routes.length === 1 &&
          scene.routes[0].from === 0 &&
          scene.routes[0].to === 1 &&
          scene.routes[0].nearby &&
          scene.routes[0].ms >= p.ms + 3100 &&
          scene.routes[0].ms <= p.ms + 7500 &&
          fromPitch(scene, p).length
      )
    const empty = p.prior.bases == null && fieldAction && bracketedEmpty(idx, t, p, anchors, limit)
    const before = empty ? { ...p.prior, bases: 0 } : p.prior
    let h =
      (before.bases != null && opening(idx, t, next, before, limit)) ||
      inningEnd(t, next, p, tables, final, fieldAction, relay)
    if (!h && fieldAction) {
      h = endBeforeBreak(idx, t, p, field, speed, limit)
      const cutaway =
        !h &&
        (fieldCutaway(idx, t, next, p, f, anchors, following) ??
          baseChangeBeforeCut(idx, t, next, p, f, anchors, following))
      if (cutaway) {
        h = cutaway.h
        limit = cutaway.limit
      }
    }
    if (!h && view === 'field' && f.known < limit && anchors[following]?.ms === limit) {
      limit = Math.min(p.ms + 75000, anchors[following + 1]?.ms ?? Infinity)
      h =
        lateScoring(d, idx, t, next, p, f, anchors, limit, map) ??
        (fieldAction && lateOpening(d, idx, t, next, p, f, anchors[following], limit, map))
      if (h?.limit) limit = h.limit
    }
    if (!h || h.at >= limit || (h.late && h.known >= limit) || f.known >= limit || h.at <= p.ms) continue
    if (heldView) {
      if (
        h.outs !== 1 ||
        h.at <= speed.known ||
        h.at - p.ms > 20000 ||
        speed.batter !== t.batter ||
        !p.prior.pitcher ||
        p.prior.pitcher !== speed.pitcher
      )
        continue
      const after = idx.at(h.at)
      if (
        h.end
          ? !h.card || f.cut != null
          : before.bases !== 0 ||
            h.to !== 0 ||
            before.pitchTally == null ||
            after.pitchTally !== before.pitchTally + 1 ||
            after.pitcher !== before.pitcher
      )
        continue
    }
    if (relay && h.end && relay.end > h.at) continue
    const first =
      fieldAction &&
      field.find(
        (scene) =>
          scene.parent === p.id &&
          scene.known < limit &&
          scene.end <= h.at &&
          scene.routes.length === 1 &&
          scene.routes.some((r) => r.nearby && r.ms >= p.ms + 3100 && r.ms <= p.ms + 7500) &&
          fromPitch(scene, p).length
      )
    const until = Math.max(h.late ? h.known : h.at, f.known, first?.known ?? 0) + 1
    const breaks = range(idx.stops, 'start', p.ms, until)
    if (
      h.end &&
      h.outs === 2 &&
      (breaks.length ||
        range(idx.graphics, 'confirmed', p.ms, h.at).some(
          (g) => g.field === 'pitchTally' && p.prior.pitchTally != null && g.value > p.prior.pitchTally + 1
        ))
    )
      continue
    if (
      breaks.length &&
      (h.late ||
        (h.end && (!fieldAction || !h.card || h.at <= breaks.at(-1).end)) ||
        breaks.length > (fieldAction && !h.end ? 2 : 1) ||
        breaks.some((s) => s.kind !== 'black' || s.start <= f.known) ||
        breaks.reduce((sum, s) => sum + s.end - s.start, 0) > 500)
    )
      continue
    if (
      range(d.events, 'confirmed', p.ms, until).some(
        (e) => e.type !== (h.late ? 'resync' : 'score') || e.at < p.ms || e.inning !== t.inning
      )
    )
      continue
    const [b, s, o] = p.prior.counts
    if (
      range(d.counts, 'confirmed', p.ms, h.at + 1).some(
        ({ values: [balls, strikes, outs] }) =>
          outs < o || outs > o + h.outs || ((balls || strikes) && (balls !== b || strikes !== s))
      )
    )
      continue
    const j = t.side === 'home' ? 1 : 0
    const runs = h.score[j] - p.prior.score[j]
    if (
      runs < 0 ||
      h.score[1 - j] !== p.prior.score[1 - j] ||
      h.outs < 0 ||
      h.outs > 2 ||
      (h.end ? runs !== 0 : bases(before.bases) + 1 !== bases(h.to) + h.outs + runs)
    )
      continue
    const joint = fieldAction && jointPlay(p, field, f, idx, h, runs, breaks)
    const result = joint
      ? [
          'K',
          '2스트라이크 후 스윙 · 2루 접근과 다른 선수 포착 · 1루→2루 점유 변화 · 아웃 1개 증가, 타구 여부와 도루 판정 확인'
        ]
      : outcome(view, p, h, runs, before.bases)
    if (!result) continue
    const [observed, detail] = result
    // The batter is the only possible out with the bases empty. Describe
    // the inferred play type, never the safe/out call from the feet alone.
    const code = observed === 'OUT' && first && before.bases === 0 ? 'GO' : observed
    const label =
      code === 'OUT'
        ? '범타 가능 · 종류 미확인'
        : code && code !== 'REACH'
          ? outcomes[code] + ' 가능'
          : detail
    const reason = [
      viewText(f),
      heldView && '타석 구도 일부 확인 · 스윙과 구속 자막 대조',
      relay && h.end && '2스트라이크 뒤 두 공 경로와 1루 접근 확인 · 삼진과 도루 실패 가능성도 검토',
      tail &&
        (p.afterCutAt
          ? '화면 전환 뒤 이름·주자 자막과 구속을 순서대로 확인'
          : '공이 날아갈 때 보인 자막을 투구 후 확인'),
      empty && '같은 타자·카운트에서 투구 전후 주자 없음',
      first && '홈에서 1루로 접근하는 선수와 1루 부근의 다른 선수 포착',
      detail !== label && detail,
      h.source,
      breaks.length === 2
        ? '짧은 검은 화면 2회 이후 재확인'
        : breaks.length
          ? '짧은 검은 화면 이후 재확인'
          : ''
    ]
      .filter(Boolean)
      .join(' · ')
    const known = Math.max(f.known, h.known, p.known, empty?.known ?? 0, first?.known ?? 0)
    t.estimate = {
      pitchId: p.id,
      ms: p.ms,
      known,
      code,
      label,
      reason,
      playState: {
        view,
        at: h.at,
        from: before.bases,
        to: h.to,
        outs: h.outs,
        runs,
        ...(h.end ? { end: true } : {})
      }
    }
    if (joint) t.estimate.parallel = joint
    if (empty) t.estimate.emptyBases = empty
    if (first) t.estimate.firstBase = { ms: first.routes[0].ms, known: first.known, actions: first.actions }
    if (group.record || group.automatic || t.recap || t.recordMs != null) continue
    const { slot, batter, no, inning, side } = t
    const suggestion = { ...t.estimate, slot, batter, no, inning, side }
    if (!p.identity.pitcherAmbiguous && !p.identity.pitcherFromNumber && p.identity.pitcher) {
      suggestion.pitcher = p.identity.pitcher
      suggestion.pitcherNo = p.identity.pitcherNo
    }
    group.estimate = t.estimate
    suggestions.push(suggestion)
  }
  return suggestions
}
