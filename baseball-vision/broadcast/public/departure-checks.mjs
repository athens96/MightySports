// A returning feed can show the old batter's number and a late out
// update while the next hitter is already taking the box. This is
// evidence of the change only, never a delivery, out type or player stat.
import { considered } from './observations.mjs'
import { fieldReading } from './field-number.mjs'
import { latest, range } from './time-index.mjs'
import { identify } from './lineup.mjs'

function corroborate(d, idx, events, t, next, pitch, walk) {
  const j = fieldReading(walk)
  const stop = latest(idx.stops, 'start', t.start)
  if (
    !stop ||
    stop.end > walk.startMs ||
    walk.startMs - stop.end > 2300 ||
    !['intermission', 'channelBreak', 'advert', 'frozen', 'black'].includes(stop.kind) ||
    walk.startMs > t.start + 1400 ||
    walk.endMs < t.start - 1600 ||
    walk.endMs >= t.seen ||
    j.no !== t.no ||
    pitch.walkMatch.hits < 4 ||
    pitch.walkMatch.spans.every(
      (s) => j.points.filter((q) => q.ms >= s.first && q.ms <= s.last).length < 3
    ) ||
    idx.breaks.some((b) => b.start < pitch.confirmed && b.end > stop.end) ||
    d.analysis.vision.losses?.some((b) => b.start < pitch.confirmed && b.ms >= stop.end) ||
    d.analysis.plays?.some((a) => a.ms >= stop.end && a.ms <= pitch.ms) ||
    range(events, 'ms', stop.end - 1, pitch.ms).some(
      (e) =>
        e !== walk &&
        ['walk', 'pitch', 'repeat', 'swing', 'bunt', 'finish', 'run', 'contact', 'throw'].includes(e.kind)
    )
  )
    return
  const first = idx.at(t.start),
    after = idx.at(t.seen),
    fresh = idx.at(next.start),
    now = idx.at(pitch.ms)
  const lineup = d.analysis.lineup ?? []
  const valid = (who) => lineup.filter((p) => p.side === who.side && p.no === who.no)
  const names = valid(t)
  if (
    names.length !== 1 ||
    names[0].name !== t.batter ||
    names[0].slot !== t.slot ||
    !first.pitcher ||
    !Number.isInteger(first.pitchTally) ||
    !first.counts ||
    first.counts[2] > 1 ||
    first.counts[0] + first.counts[1] === 0 ||
    !first.score ||
    first.bases !== 0
  )
    return
  const outs = first.counts[2]
  function consistent(s, turn, count) {
    const who = identify(lineup, s)
    return (
      s.side === t.side &&
      s.inning === t.inning &&
      s.batter === turn.batter &&
      who.slot === turn.slot &&
      who.no === turn.no &&
      !who.ambiguous &&
      !who.pitcherAmbiguous &&
      s.pitcher === first.pitcher &&
      s.pitchTally === first.pitchTally &&
      s.bases === 0 &&
      s.score?.every((v, i) => v === first.score[i]) &&
      s.counts?.every((v, i) => v === count[i])
    )
  }
  if (
    !consistent(first, t, first.counts) ||
    !consistent(after, t, [first.counts[0], first.counts[1], outs + 1]) ||
    !consistent(fresh, next, [0, 0, outs + 1]) ||
    !consistent(now, next, [0, 0, outs + 1])
  )
    return
  for (const g of range(d.graphics ?? [], 'confirmed', stop.end - 1, pitch.ms + 1)) {
    if (g.field === 'batter' && g.value !== (g.confirmed < next.start ? t.batter : next.batter)) return
    if (['side', 'pitcher', 'bases', 'pitchTally'].includes(g.field) && g.value !== first[g.field]) return
  }
  const counts = range(d.counts, 'confirmed', stop.end - 1, pitch.ms + 1)
  if (
    counts.some((r) => {
      const want =
        r.confirmed < next.start
          ? [first.counts[0], first.counts[1], outs + Number(r.confirmed >= t.seen)]
          : [0, 0, outs + 1]
      return r.values.some((v, i) => v !== want[i])
    })
  )
    return
  return {
    side: t.side,
    inning: t.inning,
    batter: t.batter,
    no: t.no,
    slot: t.slot,
    turnStart: t.start,
    next: next.batter,
    outAt: t.seen,
    from: outs,
    to: outs + 1,
    at: next.start,
    known: pitch.confirmed,
    jersey: j,
    pitchId: pitch.id,
    ms: pitch.ms,
    uniform: pitch.walkMatch.hits
  }
}

export function departureChecks(d, idx, turns) {
  const events = d.analysis?.vision?.events ?? []
  const result = []
  const byId = new Map(events.map((e) => [e.id, e]))
  for (let i = 1; i < turns.length; i++) {
    const t = turns[i - 1],
      next = turns[i]
    if (
      t.pitchIds.length ||
      t.links?.length ||
      t.replaced ||
      t.recap ||
      !t.no ||
      !t.batter ||
      !next.batter ||
      t.batter === next.batter ||
      !next.no ||
      t.side !== next.side ||
      t.inning !== next.inning ||
      next.slot !== (t.slot % 9) + 1 ||
      next.start - t.start > 16000 ||
      next.start <= t.seen ||
      t.end > next.start
    )
      continue
    const pitch = byId.get(next.pitchIds[0])
    if (
      !pitch ||
      pitch.walkMatch?.role !== 'attack' ||
      pitch.view !== 'plate' ||
      pitch.kind !== 'pitch' ||
      pitch.ms <= next.start ||
      pitch.ball.length < 4 ||
      !considered(pitch) ||
      idx.blocked(pitch) ||
      pitch.hold
    )
      continue
    const walk = byId.get(pitch.walkMatch.id)
    if (walk?.kind !== 'walk' || !walk.fieldNumber || !considered(walk) || idx.blocked(walk)) continue
    const row = corroborate(d, idx, events, t, next, pitch, walk)
    if (row) result.push(row)
  }
  return result
}

export function departureText(r) {
  return (
    r.inning +
    (r.side === 'home' ? '회말 ' : '회초 ') +
    r.slot +
    '번 ' +
    r.batter +
    ' #' +
    r.no +
    ' 이동 후보 · 등번호 ' +
    r.jersey.frames +
    '회 · 다음 투구의 타자 유니폼과 ' +
    r.uniform +
    '회 일치 · ' +
    r.from +
    '→' +
    r.to +
    '아웃 · 다음 타자 ' +
    r.next +
    ' 0-0 · 직전 투구와 아웃 종류 미확인'
  )
}
