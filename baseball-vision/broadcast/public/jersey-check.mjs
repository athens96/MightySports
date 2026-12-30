import { opposite } from './lineup.mjs'

// A fold may hide one digit at a time. At each instant take the strongest
// reading per digit and position, including alternatives outside the roster.
// Both digits must win independently, and the *pair* must have been read
// together on at least two separate frames. Never synthesize a new number.
function supportedPair(readings) {
  if (!readings.length) return
  const leader = (index) => {
    const frames = new Map()
    for (const { no, points } of readings) {
      for (const { ms, weight } of points) {
        if (weight < 150) continue
        if (!frames.has(ms)) frames.set(ms, new Map())
        const frame = frames.get(ms)
        frame.set(no[index], Math.max(frame.get(no[index]) ?? 0, weight))
      }
    }
    const tallies = new Map()
    for (const frame of frames.values()) {
      const top = Math.max(...frame.values())
      for (const [digit, weight] of frame) {
        const vote = tallies.get(digit) ?? { digit, score: 0, wins: 0 }
        vote.score += weight
        if (weight === top) vote.wins++
        tallies.set(digit, vote)
      }
    }
    const [best, second] = [...tallies.values()].sort((a, b) => b.score - a.score)
    if (best?.wins >= 2 && best.score >= 1240 && best.score * 3 >= (second?.score ?? 0) * 4) return best.digit
  }
  const left = leader(0),
    right = leader(1)
  if (left == null || right == null) return
  const read = readings.find((r) => r.no === left + right)
  if (!read) return
  const strong = read.points.filter((p) => p.weight >= 150)
  if (strong.at(-1)?.ms - strong[0]?.ms >= 70 && strong.reduce((s, p) => s + p.weight, 0) >= 620) return read
}

// The roster is a vocabulary, never evidence that a number was visible.
// Compare the name only after selecting an independently supported number.
// No result of this check is an input to scoring or participant attribution.
export function checkJersey(pitch, lineup, idx, gap) {
  const e = pitch.actions[0]
  const side = opposite(pitch.prior.side ?? gap?.side)
  if (!side || e.hold) return
  const earlier = gap ? undefined : compare(pitch, lineup, idx, side, e.jerseys, false)
  if (!e.tailJerseys?.length || idx.blocked({ startMs: e.endMs, endMs: e.pitcherTail.at(-1).ms }))
    return earlier
  const joined = new Map()
  for (const r of [...(e.jerseys ?? []), ...e.tailJerseys]) {
    const times = joined.get(r.no) ?? []
    times.push(...r.points)
    joined.set(r.no, times)
  }
  const all = [...joined].map(([no, points]) => ({ no, points }))
  const after = compare(pitch, lineup, idx, side, all, true)
  if (!after) return earlier
  if (earlier) return earlier.no === after.no ? earlier : undefined
  if (!after.points.some((p) => p.ms > e.endMs)) return
  after.followThrough = true
  after.known = Math.max(after.known, e.pitcherTail.at(-1).ms)
  if (gap) {
    if (after.frames < 3 || after.status !== 'candidate') return
    after.known = Math.max(gap.known, after.known)
    after.atChange = true
  }
  return after
}
function compare(pitch, lineup, idx, side, candidates, late) {
  if (!candidates?.length) return
  const e = pitch.actions[0]
  const arms = (lineup ?? []).filter((p) => p.side === side && p.slot === 'P' && p.no)
  const readings = []
  for (const candidate of candidates) {
    const players = arms.filter((p) => p.no === candidate.no)
    const points = candidate.points.filter((p) => !idx.blocked({ startMs: p.ms, endMs: p.ms, ms: p.ms }))
    readings.push({ no: candidate.no, players, points, score: points.reduce((s, p) => s + p.weight, 0) })
  }
  const pair = supportedPair(readings)
  if (late && (!pair || !pair.points.some((p) => p.weight >= 850))) return
  const hits = readings.filter((r) => r.players.length)
  hits.sort((a, b) => b.score - a.score)
  const first = pair ?? hits[0]
  if (
    !first ||
    first.players.length !== 1 ||
    (!pair && (first.score < 1240 || first.score < 1.8 * (hits[1]?.score ?? 0)))
  )
    return
  const visible = first.points.filter((p) => p.weight >= 150)
  if (visible.length < 2 || visible.at(-1).ms - visible[0].ms < 70) return
  const point = visible.reduce((a, b) => (a.weight >= b.weight ? a : b))
  const { no, name } = first.players[0]
  const id = pitch.identity
  const named = id.pitcher && !id.pitcherAmbiguous && !id.pitcherFromNumber
  return {
    side,
    name,
    no,
    pitchId: e.id,
    ms: e.ms,
    known: e.confirmed,
    frames: visible.length,
    best: point.ms,
    points: visible.map(({ ms, x, y }) => ({ ms, x, y })),
    status: named ? (id.pitcher === name && id.pitcherNo === no ? 'agree' : 'conflict') : 'candidate',
    ...(named ? { caption: id.pitcher, captionNo: id.pitcherNo } : {})
  }
}

export function jerseyLabel(row) {
  if (row.role === 'field')
    return '이동 선수 등번호 #' + row.no + ' · ' + row.frames + '프레임 · 소속·이름 미확정'
  const label =
    (row.role === 'batter' ? '타자' : '투수') + ' 등번호 #' + row.no + ' · ' + row.frames + '프레임'
  return (
    label +
    (row.followThrough ? ' · 투구 뒤 자세 포함' : '') +
    (row.atChange ? ' · 공수 교대 후 대조' : '') +
    ' · ' +
    (row.status === 'agree'
      ? row.name + ' 이름 자막과 일치'
      : row.status === 'conflict'
        ? '명단 ' + row.name + ' / 자막 ' + row.caption + ' 불일치'
        : row.role === 'batter'
          ? row.slot + '번 ' + row.name + ' 후보 · 앞선 타순과 공수 교대 확인'
          : '명단 후보 ' + row.name + ' · 이름 미확인')
  )
}
