import { zoneDescription } from './zone-marks.mjs'

// A strike needs only part of the ball inside the zone. The ball (2.9 in)
// and the plate (17 in) fix its radius relative to the drawn zone's width.
// This constant comes from the rules and is never fitted to umpire calls.
const radius = 2.9 / 2 / 17
// Marked centres can be off by about two pixels on the 960 × 540 frame.
const uncertainty = 2

export const zoneLabels = { in: '존 안', edge: '존 경계', out: '존 밖' }
export const agreementLabels = { same: '일치', differs: '불일치', close: '경계라 비교 보류' }

// gap is the distance, in balls, from the edge of the ball to the zone.
// Negative values mean that the ball overlaps the zone.
export function zoneVerdict({ x, y, left, top, width, height, source }) {
  const offset = source === 'track' || source === 'plate' ? 0 : 0.5
  const dx = Math.abs(x + offset - left - width / 2) - width / 2
  const dy = Math.abs(y + offset - top - height / 2) - height / 2
  const distance = dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy)
  const r = radius * width
  const outside = distance - r
  return {
    verdict: Math.abs(outside) <= uncertainty ? 'edge' : outside < 0 ? 'in' : 'out',
    gap: Math.round((10 * outside) / (2 * r)) / 10
  }
}

export function zoneCaption(r) {
  const { verdict, gap } = zoneVerdict(r)
  return (
    zoneDescription(r) +
    ' · ' +
    zoneLabels[verdict] +
    (verdict === 'out' ? ' (공 ' + gap.toFixed(1) + '개 벗어남)' : '')
  )
}

// Compare only pitches the batter let go. A swing or a foul is a strike
// wherever the ball went, so its count says nothing about the zone.
function calledCount(p) {
  const c = p.countEvidence
  if (!c || c.reverted || c.foul || !['ball', 'strike'].includes(c.change)) return
  if (p.actions.some((e) => ['swing', 'bunt', 'contact', 'inplay'].includes(e.kind))) return
  return c
}

export function zoneCalls(byId) {
  const rows = []
  for (const p of byId.values()) {
    const zone = p.zoneMark ?? p.lastBall
    if (!zone) continue
    const row = {
      pitchId: p.id,
      ms: p.ms,
      known: zone.known,
      at: zone.at,
      zone: Object.fromEntries(
        ['source', 'x', 'y', 'left', 'top', 'width', 'height']
          .filter((k) => zone[k] !== undefined)
          .map((k) => [k, zone[k]])
      ),
      basis: zone.source === 'track' ? 'lastBall' : 'broadcast',
      ...zoneVerdict(zone)
    }
    const c = calledCount(p)
    if (c) {
      row.call = c.change
      row.callKnown = Math.max(zone.known, c.known)
      row.agreement =
        row.verdict === 'edge'
          ? 'close'
          : (row.verdict === 'in') === (c.change === 'strike')
            ? 'same'
            : 'differs'
      p.facts.push({ ms: row.callKnown, at: c.at, text: callText(row), zoneCall: row })
      p.facts.sort((a, b) => a.ms - b.ms)
    }
    p.zoneCall = row
    rows.push(row)
  }
  return rows.sort((a, b) => a.ms - b.ms)
}

export const callText = (r) =>
  '지켜본 공 · 카운트는 ' +
  (r.call === 'ball' ? '볼' : '스트라이크') +
  ', 화면 위치는 ' +
  zoneLabels[r.verdict] +
  ' · ' +
  agreementLabels[r.agreement]

export function zoneSummary(rows, pitcherOf) {
  const table = new Map()
  for (const r of rows) {
    const { side, pitcher, pitcherNo } = pitcherOf(r) ?? {}
    const key = JSON.stringify([side, pitcher, pitcherNo])
    if (!table.has(key))
      table.set(key, { side, pitcher, pitcherNo, in: 0, edge: 0, out: 0, same: 0, differs: 0, close: 0 })
    const t = table.get(key)
    t[r.verdict]++
    if (r.agreement) t[r.agreement]++
  }
  return [...table.values()]
}
