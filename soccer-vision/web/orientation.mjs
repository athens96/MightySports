// The positive direction is always expressed in home-team field coordinates.
// A centre setup is a review cue only. The coach must check the shirt colours,
// coordinate orientation and the camera feed before applying it to a period.
import { checkCoaching, sideOf, frameIndex } from './match.mjs'
import { reviewedFrame } from './ball.mjs'

const sign = (side) => (side === 'H' ? 1 : side === 'A' ? -1 : 0)
export function setPeriodDirection(ed, settings, frame, side, direction) {
  if (!sign(side) || ![-1, 0, 1].includes(direction) || !frame?.period?.trim())
    throw Error('전후반, 팀과 방향을 확인하세요.')
  const list = (ed.periodDirections || []).filter((p) => p.at !== frame.t)
  list.push({ at: frame.t, side: 'H', period: frame.period, direction: direction ? direction * sign(side) : 0 })
  list.sort((a, b) => a.at - b.at)
  checkCoaching({ ...ed, periodDirections: list }, settings)
  ed.periodDirections = list
}
export function periodDirection(ed, side, frame) {
  if (!frame?.period || !sign(side) || !ed?.periodDirections?.length) return 0
  let last
  for (const p of ed.periodDirections) {
    if (p.period === frame.period && p.at <= frame.t && (!last || p.at > last.at)) last = p
  }
  return last?.direction ? last.direction * sign(side) : 0
}

const center = (x, y) => Math.hypot(x - 52.5, y - 34)
function sample(f, ed) {
  if (!f.period || !f.map || f.state !== 'play' || f.p.length < 8) return null
  const sides = { H: [], A: [] }
  const seen = new Set()
  const keepers = []
  for (const [id, raw, role, , , , , x, y] of f.p) {
    const side = sideOf(ed, raw, id)
    if (
      !sign(side) ||
      seen.has(id) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      x > 105 ||
      y < 0 ||
      y > 68
    )
      continue
    seen.add(id)
    if (role === 'keeper') {
      if (Math.abs(y - 34) < 21 && (x < 24 || x > 81)) keepers.push((x < 24 ? 1 : -1) * sign(side))
      continue
    }
    if (role !== 'player') continue
    if (!sides[side].some((p) => Math.hypot(p.x - x, p.y - y) < 0.6)) sides[side].push({ id, x, y })
  }
  const { H, A } = sides
  if (Math.min(H.length, A.length) < 4) return null
  const near = (side) => side.some((p) => center(p.x, p.y) < 3.1)
  const mid = (side) => side.map((p) => p.x).sort((a, b) => a - b)[Math.floor(side.length / 2)]
  const separation = mid(A) - mid(H)
  if (Math.abs(separation) < 12) return null
  const direction = Math.sign(separation)
  if (keepers.some((v) => v !== direction)) return null
  const own = (side, dir) => side.filter((p) => (p.x - 52.5) * dir <= 1.8).length / side.length
  if (Math.min(own(H, direction), own(A, -direction)) < 0.83) return null
  const rawBall = f.b?.length === 6 && !['flow', 'manual', 'air'].includes(f.b[3])
  const ball = rawBall && center(f.b[4], f.b[5]) <= 2.5
  if ((rawBall && !ball) || (!ball && !near(H) && !near(A)) || (near(H) && near(A))) return null
  return { direction, ball: !!ball, scene: f.scene, period: f.period, t: f.t, H, A }
}
function follows(a, b) {
  if (
    !a ||
    a.scene !== b.scene ||
    a.period !== b.period ||
    a.direction !== b.direction ||
    b.t - a.t > 0.38 ||
    b.t <= a.t
  )
    return false
  return ['H', 'A'].every(
    (side) =>
      b[side].filter((p) =>
        a[side].some((q) => p.id === q.id && Math.hypot(q.x - p.x, q.y - p.y) <= 1 + 4 * (b.t - a.t))
      ).length >= 3
  )
}
export function restartGuide(r, ed) {
  let key,
    first,
    prev,
    samples,
    balls,
    done,
    index = 0
  const cues = []
  function reset() {
    first = prev = null
    samples = balls = 0
    done = false
  }
  function add(f) {
    if (
      prev &&
      f.t - prev.t < 0.12 &&
      prev.scene === f.scene &&
      prev.period === f.period &&
      f.state === 'play' &&
      f.map
    )
      return
    const hidden = [r.settings.skip, ed.skip].some((ranges) =>
      ranges?.some(([a, b]) => a <= f.t && b > (prev?.t ?? f.t))
    )
    const row = hidden ? null : sample(reviewedFrame(f, ed), ed)
    if (!row) {
      if (
        !prev ||
        f.t - prev.t > 0.34 ||
        !f.map ||
        f.state !== 'play' ||
        f.scene !== prev.scene ||
        (f.period && prev.period !== f.period) ||
        hidden
      )
        reset()
      return
    }
    if (!follows(prev, row)) {
      reset()
      first = row
    }
    prev = row
    samples++
    if (row.ball) balls++
    if (done || row.t - first.t < 0.55 || samples < 4) return
    done = true
    const last = cues.at(-1)
    if (
      last &&
      last.scene === row.scene &&
      row.period === last.period &&
      row.direction === last.direction &&
      row.t - last.known < 12
    )
      return
    const { period, scene, direction, H, A } = row
    cues.push({
      period,
      scene,
      direction,
      at: first.t,
      known: row.t,
      samples,
      home: H.length,
      away: A.length,
      ball: balls >= 2
    })
  }
  return function inspect(t = Infinity) {
    const stamp = JSON.stringify([r.settings.skip, ed.skip, ed.players, ed.swap, ed.balls])
    if (key !== stamp || index > r.frames.length) {
      reset()
      key = stamp
      index = cues.length = 0
    }
    while (index < r.frames.length && r.frames[index].t <= t) add(r.frames[index++])
    return cues.filter((p) => p.known <= t)
  }
}

// Provisional left/right for the spectator only. The direction is never
// committed to a coach's plan or period settings. Use only field players,
// independently of the ball, event log, score, colours and keeper labels.
const sectionSeconds = 4
const sections = 30
const historySections = 3 * sections
function fieldSample(f, ed) {
  if (!f.map || f.state !== 'play' || f.p.length < 8) return
  const xs = { H: [], A: [] }
  const ids = new Set()
  for (const [id, kit, role, , , , , x, y] of f.p) {
    if (role !== 'player' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 105 || y < 0 || y > 68)
      continue
    const team = sideOf(ed, kit, id)
    if (!sign(team)) continue
    if (ids.has(id)) return
    ids.add(id)
    xs[team].push(x)
  }
  const { H, A } = xs
  if (Math.min(H.length, A.length) < 4 || Math.max(H.length, A.length) > 10) return
  for (const group of [H, A]) group.sort((a, b) => a - b)
  function quartile(values, k) {
    const at = ((values.length - 1) * k) / 4
    const i = Math.floor(at)
    return values[i] + (at - i) * (values[i + 1] - values[i])
  }
  const home = quartile(H, 2),
    away = quartile(A, 2),
    gap = away - home
  if (Math.abs(gap) < 4) return
  const direction = Math.sign(gap)
  if ([1, 3].every((k) => direction * (quartile(A, k) - quartile(H, k)) <= 1)) return
  // A single deep runner or a wrongly assigned shirt must not determine
  // the ordering. Pairs within a body length contribute no sign.
  let balance = 0
  for (const x of H) for (const y of A) balance += y - x > 1.5 ? 1 : x - y > 1.5 ? -1 : 0
  if (balance * direction <= 0.24 * H.length * A.length) return
  return { direction, centre: (home + away) / 2, t: f.t }
}

function fieldSection(record, ed, period, index) {
  const from = index * sectionSeconds,
    end = from + sectionSeconds
  const frames = record.frames
  let vote = 0,
    count = 0,
    latest,
    slot = -1
  for (let j = frameIndex(frames, from - 0.0001) + 1; j < frames.length; ++j) {
    const f = frames[j]
    if (f.t >= end) break
    if (f.period && f.period !== period) return
    const sample = Math.floor(f.t * 2 + 0.000001)
    if (sample === slot) continue
    slot = sample
    if (f.period !== period) continue
    const row = fieldSample(f, ed)
    if (!row) continue
    vote += row.direction
    ++count
    latest = row
  }
  if (!count || Math.abs(vote) < 0.6 * count) return
  return { ...latest, index, direction: Math.sign(vote) }
}

function orientationOf(evidence, index) {
  if (evidence.length < 4) return null
  const home = Math.sign(evidence.reduce((sum, r) => sum + r.direction, 0))
  const aligned = evidence.filter((r) => r.direction === home)
  if (
    aligned.length < 4 ||
    aligned.length < evidence.length * 0.8 ||
    index - aligned.at(-1).index > 9 ||
    aligned.at(-1).index - aligned[0].index < 4 ||
    evidence.slice(-2).every((r) => r.direction !== home)
  )
    return null
  const centres = aligned.map((r) => r.centre)
  if (Math.max(...centres) - Math.min(...centres) < 10 || !centres.some((x) => Math.abs(x - 52.5) < 22))
    return null
  return {
    home,
    agree: aligned.length,
    total: evidence.length,
    last: aligned.at(-1).t,
    from: aligned[0].index * sectionSeconds,
    until: index * sectionSeconds
  }
}

export function fieldOrder(record) {
  // The last two minutes can provide a sign. Older evidence from the
  // same half can only veto a contradiction, never create a new sign.
  // For continuous playback only the newly completed 4 s section is new.
  const cache = new Map()
  let tag,
    previous = -1,
    result = null
  return (frame, ed) => {
    if (
      !frame?.period ||
      !frame.map ||
      frame.state !== 'play' ||
      !['tripod', 'coordinates'].includes(record.projection?.method)
    )
      return null
    const index = Math.floor(frame.t / sectionSeconds)
    const excluded = [...(ed.skip || []), ...(record.settings.skip || [])]
    let from = 0
    for (const [a, b] of excluded) {
      if (a > frame.t) continue
      if (b > frame.t) return null
      from = Math.max(from, b)
    }
    const first = Math.max(index - historySections, Math.ceil(from / sectionSeconds))
    const signature = JSON.stringify([frame.period, ed.swap, ed.players, from])
    if (tag !== signature || index < previous) {
      previous = -1
      tag = signature
      cache.clear()
    }
    if (index === previous) return result
    previous = index
    for (const k of cache.keys()) if (k < first) cache.delete(k)
    const evidence = []
    for (let k = first; k < index; ++k) {
      if (!cache.has(k)) cache.set(k, fieldSection(record, ed, frame.period, k))
      const vote = cache.get(k)
      if (vote) evidence.push(vote)
    }
    const recent = evidence.filter((row) => row.index >= index - sections)
    result = orientationOf(recent, index)
    if (result) {
      const prior = evidence.slice(0, evidence.length - recent.length)
      const opposite = prior.filter((row) => row.direction !== result.home)
      if (
        opposite.length >= 6 &&
        opposite.length >= 0.75 * prior.length &&
        opposite.at(-1).index - opposite[0].index >= 6
      )
        result = null
    }
    return result
  }
}
