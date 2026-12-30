import { identify, opposite } from './lineup.mjs'
import { range, upper } from './time-index.mjs'

// A count on the broadcast is not the count of this recording's detections.
// Align the first stable reading with the simultaneously visible arm and
// keep advances, reversals and pauses at their own source times.
function namedReadings(d, idx) {
  const captions = d.graphics ?? []
  const counts = captions.filter((g) => g.field === 'pitchTally')
  if (!counts.length) return []
  const names = captions.filter((g) => ['pitcher', 'pitcherNo', 'side'].includes(g.field))
  const out = []
  for (const c of counts) {
    const stamps = new Set([
      c.confirmed,
      ...range(names, 'confirmed', c.confirmed, c.end).map((g) => g.confirmed)
    ])
    for (const time of stamps) {
      const s = idx.at(time)
      if (!s.inning || !s.side || s.pitchTally !== c.value || !s.pitcher) continue
      const arm = identify(d.analysis?.lineup ?? [], s)
      if (arm.pitcherAmbiguous) continue
      const { pitcher, pitcherNo } = arm
      out.push({
        at: c.at,
        known: time,
        inning: s.inning,
        side: opposite(s.side),
        pitcher,
        pitcherNo,
        value: c.value
      })
      break
    }
  }
  return out
}
function samePitcher(a, b) {
  return (
    a && a.inning === b.inning && a.side === b.side && a.pitcher === b.pitcher && a.pitcherNo === b.pitcherNo
  )
}
export function pitchTallies(d, idx, groups) {
  const readings = namedReadings(d, idx)
  if (!readings.length) return []
  const pitches = groups.flatMap((g) => g.pitches).filter((p) => !p.actions[0].hold)
  const rows = []
  let last
  for (const current of readings) {
    const row = { ...current, status: 'start' }
    if (samePitcher(last, row)) {
      const gap = idx.stops[upper(idx.stops, 'start', last.at - 1)]
      const interval = row.at - last.at
      const interrupted = interval > 120000 || gap?.start <= row.known
      if (!interrupted && last.value === row.value) continue
      const prev = last
      row.from = prev.value
      row.since = prev.at
      row.delta = row.value - row.from
      if (interrupted) row.status = 'gap'
      else if (row.delta < 0) row.status = 'revised'
      else if (!d.analysis?.vision) row.status = 'caption'
      else {
        const sequence = range(pitches, 'ms', prev.at - 1, row.at)
        const matches = []
        for (const p of sequence) {
          const arm = p.linked ?? p.identity
          row.known = Math.max(row.known, p.linked?.known ?? 0, p.actions[0].confirmed)
          if (
            !samePitcher(row, {
              inning: p.prior.inning ?? arm.inning,
              side: opposite(arm.side),
              pitcher: arm.pitcher,
              pitcherNo: arm.pitcherNo
            }) ||
            !arm.side ||
            arm.pitcherAmbiguous ||
            arm.pitcherFromNumber
          )
            continue
          matches.push(p.id)
        }
        row.pitchIds = matches
        row.unattributed = sequence.length - matches.length
        row.status = row.unattributed ? 'uncertain' : matches.length === row.delta ? 'match' : 'check'
      }
    }
    rows.push(row)
    last = current
  }
  return rows
}
export const tallyStatus = {
  start: '첫 판독',
  gap: '공백 뒤 재확인',
  revised: '표시 감소 · 정정 확인',
  caption: '자막만 확인',
  match: '증가량 일치',
  uncertain: '투수 연결 확인',
  check: '시차·누락·중복 확인'
}
export function tallyText(r) {
  return [
    r.pitcher + (r.pitcherNo ? ' #' + r.pitcherNo : ''),
    '누적 ' + (r.from == null ? '' : r.from + ' → ') + r.value + '구',
    r.pitchIds && '투수와 연결한 투구 ' + r.pitchIds.length + '구',
    r.unattributed && '투수 미확인 ' + r.unattributed + '구',
    tallyStatus[r.status]
  ]
    .filter(Boolean)
    .join(' · ')
}
export function tallySummary(rows) {
  const groups = new Map()
  for (const r of rows) {
    const key = JSON.stringify([r.side, r.pitcher, r.pitcherNo])
    if (!groups.has(key))
      groups.set(key, {
        pitcher: r.pitcher,
        pitcherNo: r.pitcherNo,
        side: r.side,
        intervals: [],
        matched: 0,
        observed: 0,
        agreed: 0,
        checks: 0
      })
    const entry = groups.get(key)
    entry.intervals.push(r)
    entry.latest = r.value
    if (r.status === 'match') {
      entry.matched++
      entry.agreed += r.pitchIds.length
    }
    if (['check', 'uncertain', 'revised'].includes(r.status)) entry.checks++
    entry.observed += r.pitchIds?.length ?? 0
  }
  return [...groups.values()]
}

// Two separate count increases with only the second throw visible.
// Compare the whole interval. A one-pitch difference by itself cannot
// distinguish a clock penalty, a late graphic, or an unobserved throw.
export function compareCountSteps(d, idx, steps, byId, anchors, tallies) {
  const sameCount = (x, y) => x?.every((v, i) => v === y?.[i])
  for (const [i, c] of steps.entries()) {
    const next = steps[i + 1]
    if (
      c.pitchId != null ||
      !c.batter ||
      next?.pitchId == null ||
      next.batter !== c.batter ||
      !sameCount(c.after, next.before) ||
      next.ms < c.known + 1000 ||
      next.ms > c.at + 30000
    )
      continue
    const p = byId.get(next.pitchId)
    if (
      p.conflicts.length ||
      p.actions[0].ball.length < 3 ||
      p.actions[0].hold ||
      p.identity.ambiguous ||
      p.identity.pitcherAmbiguous ||
      p.countEvidence?.reverted
    )
      continue
    const j = upper(tallies, 'at', c.at)
    const prior = tallies[j - 1],
      row = tallies[j]
    if (
      !prior ||
      !row ||
      prior.known >= c.at ||
      c.at - prior.at > 45000 ||
      !['match', 'check'].includes(row.status) ||
      ![1, 2].includes(row.delta) ||
      row.pitchIds?.length !== 1 ||
      row.pitchIds[0] !== p.id ||
      row.at <= p.ms ||
      row.at - p.ms > 12000 ||
      row.known < c.known
    )
      continue
    const known = Math.max(row.known, next.known, p.actions[0].confirmed)
    if (d.analysis?.vision?.losses?.some((loss) => loss.ms >= prior.at && loss.start <= known)) continue
    const seen = range(anchors, 'ms', prior.at - 1, known + 1)
    if (seen.length !== 1 || seen[0].id !== p.id) continue
    const counts = range(d.counts, 'confirmed', prior.known, known + 1)
    if (counts.length !== 2 || counts[0].at !== c.at || counts[1].at !== next.at) continue
    const spans = range(d.spans, 'start', prior.known, known + 1)
    if (spans.some((s) => s.kind !== 'active')) continue
    const s = idx.at(c.at - 1)
    const fields = ['inning', 'side', 'pitcher', 'batter', 'bases']
    if (fields.some((k) => s[k] == null) || s.pitchTally !== prior.value || s.pitcher !== p.prior.pitcher)
      continue
    if (
      [prior.known, c.known, p.ms, known].some((time) => {
        const a = idx.at(time)
        return (
          fields.some((k) => a[k] !== s[k]) ||
          !sameCount(a.score, s.score) ||
          a.pitchTally !== (time === known ? row.value : prior.value)
        )
      })
    )
      continue
    const graphics = range(d.graphics ?? [], 'confirmed', prior.known, known + 1)
    if (
      graphics.some(
        (g) =>
          (fields.includes(g.field) && g.value !== s[g.field]) ||
          (['slot', 'pitcherNo', 'batterNo'].includes(g.field) &&
            s[g.field] != null &&
            g.value !== s[g.field]) ||
          (g.field === 'pitchTally' && g.value !== (g.at < row.at ? prior.value : row.value))
      )
    )
      continue
    c.followTally = { known, pitchId: p.id, ms: p.ms, from: prior.value, value: row.value }
  }
}

export function followTallyText(r) {
  return (
    '다음 투구까지 누적 ' +
    r.from +
    ' → ' +
    r.value +
    '구 · 관찰 1구 · ' +
    (r.value - r.from === 2 ? '투구 누락·표시 지연 검토' : '추가 투구 근거 없음')
  )
}
