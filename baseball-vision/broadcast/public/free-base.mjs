import { identify, occupied } from './lineup.mjs'
import { considered } from './observations.mjs'
import { range, latest } from './time-index.mjs'

// A camera following one player can leave x almost fixed. Check the
// displacement against the background AND a changing stride. The track
// does not establish which player moved or who occupied first.
function stride(e, at) {
  if (
    e.kind !== 'run' ||
    e.view !== 'running' ||
    e.related ||
    !considered(e) ||
    !e.signals.includes('legs') ||
    !e.signals.includes('bodyTravel') ||
    e.ball.length ||
    e.startMs > at + 1500 ||
    e.endMs < at - 1500
  )
    return
  const path = e.player.filter((p) => p.joints && p.foot > p.y && Math.abs(p.ms - at) <= 2600)
  if (path.length < 8 || path.some((p, i) => i && p.ms - path[i - 1].ms > 240)) return
  const a = path[0],
    b = path.at(-1)
  const height = 2 * Math.max(...path.map((p) => p.foot - p.y))
  const u = (p) => p.x - (p.pan?.[0] ?? 0)
  const travel = u(b) - u(a)
  if (b.ms - a.ms < 650 || height < 160 || Math.abs(travel) < height * 0.65) return
  const feet = []
  for (const [i, p] of path.entries()) {
    const q = p.joints
    if (q[20] >= 0 && q[22] >= 0) feet.push(Math.abs(q[20] - q[22]))
    if (i && (u(p) - u(path[i - 1])) * Math.sign(travel) < -height * 0.075) return
  }
  if (feet.length < 5 || Math.min(...feet) > height * 0.12 || Math.max(...feet) < height * 0.23) return
  return path.length
}

// A first-base light can also be corrected between pitches. Only offer
// a review when two consecutive named turns, a stable 0-0 and pitch
// tally and a separate moving athlete agree across an uninterrupted shot
// sequence. Never synthesize a delivery, a base on balls or a runner ID.
function inspect(d, idx, t, next) {
  const a = idx.at(t.start),
    b = idx.at(next.start)
  if (
    !a.pitcher ||
    !Number.isInteger(a.pitchTally) ||
    a.bases == null ||
    a.bases & 1 ||
    b.bases !== (a.bases | 1) ||
    !a.score ||
    !a.counts ||
    a.counts[0] ||
    a.counts[1]
  )
    return
  const lineup = d.analysis?.lineup ?? []
  function consistent(s, turn, bases) {
    const who = identify(lineup, s)
    return (
      s.side === t.side &&
      s.inning === t.inning &&
      s.pitcher === a.pitcher &&
      s.pitchTally === a.pitchTally &&
      s.batter === turn.batter &&
      s.bases === bases &&
      !who.ambiguous &&
      !who.pitcherAmbiguous &&
      who.slot === turn.slot &&
      who.no === turn.no &&
      s.score?.every((v, i) => v === a.score[i]) &&
      s.counts?.every((v, i) => v === a.counts[i]) &&
      !s.call &&
      !s.kmh &&
      !s.mph &&
      !s.pitchType
    )
  }
  if (!consistent(a, t, a.bases) || !consistent(b, next, b.bases)) return
  const start = t.start,
    end = next.start
  const captions = d.graphics ?? []
  const changes = range(captions, 'confirmed', start, end + 1)
  const lamps = changes.filter((g) => g.field === 'bases')
  if (
    lamps.length !== 1 ||
    lamps[0].confirmed >= t.end ||
    lamps[0].at <= start ||
    lamps[0].end <= end ||
    !consistent(idx.at(lamps[0].confirmed), t, b.bases)
  )
    return
  const at = lamps[0].confirmed
  if (
    changes.some(
      (g) =>
        ['pitchTally', 'side', 'pitcher', 'kmh', 'mph', 'pitchType', 'call', 'final'].includes(g.field) ||
        (g.field === 'batter' && g.confirmed !== end)
    ) ||
    latest(
      captions.filter((g) => g.field === 'bases'),
      'confirmed',
      start
    )?.end !== lamps[0].at ||
    range(d.spans, 'start', start, end + 1).some(
      (s) => s.kind !== 'active' || s.event !== idx.spanAt(start).event || s.countIndex == null
    ) ||
    range(d.counts, 'confirmed', start, end + 1).some((c) => c.values.some((v, i) => v !== a.counts[i])) ||
    d.analysis?.plays?.some((p) => p.ms >= start - 1500 && p.ms <= end) ||
    d.analysis?.vision?.losses?.some((p) => p.start <= end && p.ms >= start)
  )
    return
  const actions = (d.analysis?.vision?.events ?? []).filter(
    (e) =>
      e.endMs >= start - 1500 &&
      e.startMs <= end &&
      [
        'pitch',
        'repeat',
        'swing',
        'bunt',
        'finish',
        'inplay',
        'contact',
        'throw',
        'return',
        'walk',
        'run',
        'flight'
      ].includes(e.kind)
  )
  const [run] = actions
  if (actions.length !== 1 || run.startMs < start || run.confirmed > end || idx.blocked(run)) return
  const poses = stride(run, at)
  if (!poses) return
  return {
    side: t.side,
    inning: t.inning,
    batter: t.batter,
    no: t.no,
    slot: t.slot,
    turnStart: t.start,
    next: next.batter,
    pitcher: a.pitcher,
    tally: a.pitchTally,
    outs: a.counts[2],
    from: a.bases,
    to: b.bases,
    at,
    known: end,
    runId: run.id,
    ms: run.ms,
    poses
  }
}

export function freeBaseChecks(d, idx, turns) {
  const rows = []
  for (let i = 1; i < turns.length; i++) {
    const previous = turns[i - 2],
      t = turns[i - 1],
      next = turns[i]
    if (
      (previous?.batter === t.batter && previous.inning === t.inning && previous.side === t.side) ||
      t.pitchIds.length ||
      t.links?.length ||
      t.recordMs != null ||
      t.recap ||
      t.replaced ||
      next.replaced ||
      !t.no ||
      !next.no ||
      !t.batter ||
      !next.batter ||
      t.batter === next.batter ||
      t.side !== next.side ||
      t.inning !== next.inning ||
      next.slot !== (t.slot % 9) + 1 ||
      t.end > next.start ||
      next.start - t.end > 1200 ||
      next.start - t.start > 35000
    )
      continue
    const row = inspect(d, idx, t, next)
    if (row) rows.push(row)
  }
  return rows
}

export function freeBaseText(r) {
  return (
    r.inning +
    (r.side === 'home' ? '회말 ' : '회초 ') +
    r.slot +
    '번 ' +
    r.batter +
    ' #' +
    r.no +
    ' 타석 · ' +
    occupied(r.from) +
    ' → ' +
    occupied(r.to) +
    ' · 선수 이동 ' +
    r.poses +
    '프레임 · ' +
    r.pitcher +
    ' ' +
    r.tally +
    '구, 0-0 ' +
    r.outs +
    '아웃 유지 · 다음 타자 ' +
    r.next +
    ' · 이동 선수와 출루 사유 확인'
  )
}
