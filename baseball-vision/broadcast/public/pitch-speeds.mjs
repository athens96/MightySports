import { upper, range } from './time-index.mjs'
import { opposite } from './lineup.mjs'
import { isSpeed, pitchNames, speedText } from './pitch-caption.mjs'

// Radar is a separate observation. In particular, it can return after
// a break even though no delivery was visible. It must never create a
// pitch, supply its release time or retroactively identify the pitcher.
export function pitchSpeeds(d, idx, groups, anchors) {
  const raw = d.graphics?.filter((g) => isSpeed(g.value, g.field)) ?? []
  if (!raw.length) return []
  const types = d.graphics.filter((g) => g.field === 'pitchType')
  const candidates = new Map()
  for (const g of raw) {
    const i = upper(anchors, 'ms', g.at) - 1,
      e = anchors[i]
    if (
      !e ||
      e.kind !== 'pitch' ||
      e.hold ||
      !e.ball ||
      (e.ball.length < 3 && e.backstopHome == null) ||
      anchors[i + 1]?.ms <= g.confirmed
    )
      continue
    if (g.at - e.ms < (g.field === 'mph' ? 1200 : 150) || g.at - e.ms > (g.field === 'mph' ? 8000 : 5500))
      continue
    if (!candidates.has(e.id)) candidates.set(e.id, [])
    candidates.get(e.id).push(g)
  }
  const rows = []
  for (const group of groups)
    for (const p of group.pitches) {
      const readings = candidates.get(p.id)
      if (!readings) continue
      const g = readings[0]
      // A delivery seen from behind home has no ball samples. Require the
      // independent reverse angle and recovery before pairing a later radar.
      if (
        p.actions[0].backstopHome != null &&
        !p.actions.some(
          (a) =>
            a.kind === 'finish' &&
            a.related === p.id &&
            a.signals.includes('legRecovery') &&
            a.ms < g.at &&
            a.review !== 'reject' &&
            !idx.blocked(a)
        )
      )
        continue
      if (readings.some((v) => v.field !== g.field || v.value !== g.value)) continue
      const first = idx.at(g.confirmed)
      const id = p.linked ?? p.identity
      const side = id.side ?? p.prior.side
      const inning = p.prior.inning ?? p.linked?.inning
      if (!side || side !== first.side || !inning || inning !== first.inning) continue
      if (p.prior.side && p.prior.side !== side) continue
      if (first.batter && id.batter && first.batter !== id.batter) continue
      if (first.pitcher && id.pitcher && first.pitcher !== id.pitcher) continue
      const before = idx.at(g.at - 1)
      if (!before.score || before.side !== side || before.inning !== inning) continue
      const label =
        g.field === 'mph'
          ? range(types, 'confirmed', g.at - 1, g.end).filter(
              (t) => t.at >= g.at && t.at < g.end && t.confirmed < g.end
            )
          : []
      const type = label[0] && label.every((t) => t.value === label[0].value) ? label[0] : null
      const known = Math.max(p.actions[0].confirmed, p.linked?.known ?? 0, g.confirmed, type?.confirmed ?? 0)
      const following = anchors[upper(anchors, 'ms', p.ms)]
      if (following?.ms <= known || idx.stops[upper(idx.stops, 'start', p.ms - 1)]?.start <= known) continue
      if (
        idx.breaks.some(
          (s) =>
            s.start < g.confirmed &&
            s.end > p.ms &&
            Math.min(g.confirmed, s.end) - Math.max(p.ms, s.start) > 750
        )
      )
        continue
      const row = {
        pitchId: p.id,
        ms: p.ms,
        at: g.at,
        known,
        unit: g.field,
        value: g.value,
        ...(type ? { pitchType: type.value, typeAt: type.at } : {}),
        side: opposite(side),
        inning,
        ...(!id.pitcherAmbiguous && id.pitcher ? { pitcher: id.pitcher, pitcherNo: id.pitcherNo ?? '' } : {}),
        ...(!id.ambiguous && id.batter ? { batter: id.batter } : {})
      }
      rows.push(row)
      p.speed = row
      p.facts.push({ ms: known, at: g.at, text: pitchSpeedText(row), speed: row })
      p.facts.sort((a, b) => a.ms - b.ms)
    }
  return rows
}

export function pitchSpeedText(r) {
  return [
    r.pitcher && r.pitcher + (r.pitcherNo ? ' #' + r.pitcherNo : ''),
    speedText(r),
    pitchNames[r.pitchType],
    '중계 자막'
  ]
    .filter(Boolean)
    .join(' · ')
}

export function speedSummary(rows) {
  const buckets = new Map()
  for (const r of rows) {
    const key = JSON.stringify([r.side, r.pitcher, r.pitcherNo])
    const entry = buckets.get(key) ?? {
      side: r.side,
      name: r.pitcher,
      no: r.pitcherNo,
      pitches: [],
      types: {},
      sum: 0,
      max: 0
    }
    const kmh = r.unit === 'mph' ? r.value * 1.609344 : r.value
    if (r.pitchType) entry.types[r.pitchType] = (entry.types[r.pitchType] ?? 0) + 1
    entry.pitches.push(r)
    entry.sum += kmh
    entry.max = Math.max(kmh, entry.max)
    buckets.set(key, entry)
  }
  return [...buckets.values()].map(({ sum, max, ...r }) => ({
    ...r,
    max: Math.round(max),
    average: Math.round((sum / r.pitches.length) * 10) / 10
  }))
}
