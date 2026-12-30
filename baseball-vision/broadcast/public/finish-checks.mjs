import { upper, range } from './time-index.mjs'
import { opposite, identify } from './lineup.mjs'
import { considered } from './observations.mjs'
import { isSpeed, speedText } from './pitch-caption.mjs'

// A visible recovery is never a delivery. Even a later radar reading
// and a one-pitch increase can only flag the video for review.
export function finishChecks(d, idx, anchors, tallies) {
  const rows = []
  const speeds = d.graphics?.filter((g) => isSpeed(g.value, g.field)) ?? []
  if (!speeds.length) return rows
  const finishes = (d.analysis?.vision?.events ?? []).filter((e) => e.kind === 'finish' && !e.related)
  for (const [i, e] of finishes.entries()) {
    if (!considered(e) || idx.blocked(e)) continue
    const next = upper(anchors, 'ms', e.ms - 1)
    if (anchors[next - 1]?.ms >= e.ms - 3100 || finishes[i - 1]?.ms >= e.ms - 3100) continue
    const until = Math.min(
      anchors[next]?.ms ?? Infinity,
      finishes[i + 1]?.ms ?? Infinity,
      idx.stops[upper(idx.stops, 'start', e.ms - 1)]?.start ?? Infinity,
      e.ms + 10500
    )
    const radar = range(speeds, 'confirmed', e.ms, until).filter(
      (g) => g.at >= e.ms + 130 && g.at <= e.ms + 5350
    )
    const speed = radar[0]
    if (!speed || radar.length !== 1 || speed.confirmed >= until) continue
    const before = idx.at(speed.at - 1),
      now = idx.at(speed.confirmed)
    if (
      !before.score ||
      !before.side ||
      before.side !== now.side ||
      !before.inning ||
      before.inning !== now.inning ||
      (now.pitcher && before.pitcher && now.pitcher !== before.pitcher) ||
      (now.batter && before.batter && now.batter !== before.batter)
    )
      continue
    // The speed graphic replaces the name and tally in the same strip.
    // Use a still-readable pair immediately before that transition.
    const baseline = idx.at(Math.max(e.ms, speed.at - 650))
    const last =
      baseline.pitcher &&
      baseline.pitchTally != null &&
      baseline.inning === before.inning &&
      baseline.side === before.side &&
      (!before.pitcher || before.pitcher === baseline.pitcher) &&
      (before.pitchTally == null || before.pitchTally === baseline.pitchTally) &&
      !idx.breaks.some((s) => s.start < speed.at && s.end > Math.max(e.ms, speed.at - 650))
        ? baseline
        : before
    const label = identify(d.analysis?.lineup ?? [], last)
    const row = {
      id: e.id,
      ms: e.ms,
      confirmed: e.confirmed,
      known: Math.max(e.confirmed, speed.confirmed),
      inning: before.inning,
      side: before.side,
      at: speed.at,
      unit: speed.field,
      value: speed.value,
      batter: before.batter ?? '',
      pitcher: last.pitcher ?? ''
    }
    const plus = tallies.find(
      (t) =>
        t.known >= row.known &&
        t.known < until &&
        t.at > speed.at &&
        t.inning === before.inning &&
        t.side === opposite(before.side) &&
        last.pitcher &&
        t.pitcher === last.pitcher &&
        !label.pitcherAmbiguous &&
        label.pitcherNo === t.pitcherNo &&
        t.status === 'check' &&
        t.from === last.pitchTally &&
        t.delta === 1 &&
        !t.pitchIds.length &&
        !t.unattributed
    )
    if (plus) row.tally = { at: plus.at, known: plus.known, from: plus.from, value: plus.value }
    rows.push(row)
  }
  return rows
}

export function finishText(r) {
  return [
    r.inning + (r.side === 'home' ? '회말' : '회초'),
    r.batter && '타자 자막 ' + r.batter,
    r.pitcher && '투수 자막 ' + r.pitcher,
    '이후 구속 ' + speedText(r),
    '투구 미집계'
  ]
    .filter(Boolean)
    .join(' · ')
}
export const recoveryTally = (t) => '마무리 자세 뒤 투구 수 자막 ' + t.from + ' → ' + t.value + ' · 공 미확인'
