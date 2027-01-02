import { visibleResult } from './court-result.mjs'
import { perspective, actorAt, inTennisView } from './court-camera.mjs'
import { basketballCoordinateHeight, basketballDisplay } from './court-poses.mjs'
import { arenaFloor, arenaPlay } from './court-arena.mjs'
import { panPositions, steadyPlayers } from './court-stabilize.mjs'
import { basketAt, distantBasketRay, rimObservation, nearHandler, sameHandler } from './court-basket-flight.mjs'
import { flightAt, sightSegment } from './court-flight.mjs'
import { memory, playerMotion, ballMotion, visibleRoster, courtOrder } from './watch-motion.mjs'
import { pointRing } from './watch-map.mjs'
import { courtShapes, currentFrame } from './court-schema.mjs'
import { clamp, connected, dist, located, one, onScreen, screenTrail } from './court-math.mjs'
import { basketOptions, decisionTime } from './court-hoops.mjs'
import { tennisDisplay } from './court-tennis-display.mjs'
import { tennisContext } from './court-tennis.mjs'

const colors = { A: '#00727c', B: '#b74618', '?': '#425165' }
const pale = { A: '#9ff6ec', B: '#ffdbb0', '?': '#e1e9ed' }
const ink = '#0b2837',
  white = '#fff'
const lerp = (a, b, p) => a + p * (b - a)
const empty = { t: 0, status: 'empty', players: [], ball: null, rims: [] }
const tau = 2 * Math.PI
export function chart(sport, width, height) {
  const [w, h] = courtShapes[sport].size
  const tennis = sport === 'tennis'
  const scale = Math.min(width / (w + (tennis ? 11.2 : 2.85)), height / (h + (tennis ? 5.65 : 2.4)))
  const ox = (width - w * scale) / 2,
    oy = (height - h * scale) / 2
  const place = (p) => ({ x: ox + p.x * scale, y: oy + p.y * scale })
  return { mode: 'flat', sport, width, height, w, h, ox, oy, scale, place }
}

export const mapClick = (board, p) =>
  board.unproject ? board.unproject(p) : { x: (p.x - board.ox) / board.scale, y: (p.y - board.oy) / board.scale }
export function nearestDot(board, p, players) {
  if (board.project) return actorAt(board, p, players)
  let pick = null
  let d0 = board.screen ? Math.max(14,board.height*.052) : Math.max(12, board.scale * 0.82)
  for (const q of players)
    if (!q.estimated && (board.screen ? onScreen(q) : located(q))) {
      const d = dist(board.place(q), p)
      if (d < d0) {
        d0 = d
        pick = q
      }
    }
  return pick
}
function position(p, screen) {
  const box = Number.isFinite(p.u) ? [p.u, p.v, p.w, p.h] : null
  const xy = screen && box ? [16 * p.u, 9 * p.v] : [p.x, p.y]
  return { ...p, xy, box }
}
function displayed({ xy, box, ...p }, screen) {
  const [x, y] = screen ? [null, null] : xy
  if (!box) return { ...p, x, y }
  const [u, v, w, h] = box
  return { ...p, x, y, u, v, w, h }
}
function allowed(p, screen, sport) {
  if (!p.estimated) return true
  if (p.box && (p.box[0] <= 0 || p.box[0] >= 1 || p.box[1] <= 0 || p.box[1] >= 1)) return false
  if (screen) return true
  const [x, y] = p.xy,
    [w, h] = courtShapes[sport].size
  const mx = sport === 'tennis' ? 6 : 0,
    my = sport === 'tennis' ? 2 : 0
  return x >= -mx && x <= w + mx && y >= -my && y <= h + my
}
function sameView(a, b) {
  return (
    b.t > a.t &&
    b.t - a.t <= 0.55 &&
    (connected(a, b) ||
      (a.status === 'unmapped' && b.status === 'unmapped' && a.scene === b.scene && a.attack === b.attack))
  )
}

function compatible(a, b, dt, sport, ball = false, direct = false) {
  // At 2–3 Hz, use only consecutive observations of this player. Never
  // stretch a bridge across an actual dropout to accommodate a slow feed.
  if (!ball && dt > 0.34 && (!direct || dt > 0.55)) return false
  const unknown = direct && (a.side === '?' || b.side === '?')
  if (a.corrected || b.corrected || a.unstable || b.unstable || (!unknown && a.side !== b.side)) return false
  const airborne = ball && a.ray && b.ray && Number.isFinite(a.u) && Number.isFinite(b.u)
  if (!airborne && located(a) !== located(b)) return false
  const speed = ball ? (sport === 'tennis' ? 70 : 33) : 11
  if (!airborne && located(a) && dist(a, b) > (ball ? 0.9 : 0.55) + speed * dt) return false
  if (Number.isFinite(a.u) && Number.isFinite(b.u)) {
    if (!ball && Math.max(a.h, b.h) > Math.min(a.h, b.h) * 1.65) return false
    if (
      Math.hypot(a.u - b.u, (a.v - b.v) * 0.5625) >
      0.031 + (ball ? 3.6 : sport === 'tennis' ? 4.35 : 1.9) * Math.min(0.34, dt)
    )
      return false
  } else if (!located(a)) return false
  return true
}

// Two opponents can occupy almost the same pixels during a screen or
// a box-out. Permit the crossing only when both IDs were independently
// visible on either side of it. A replacement ID never gets this exemption.
function markedPair(samples, start, i, stop, p, q) {
  if (p.side === '?' || q.side === '?' || p.side === q.side || !located(p) || !located(q)) return false
  function separate(step) {
    for (let k = i + step; k >= start && k <= stop; k += step) {
      const a = one(samples[k], p.id),
        b = one(samples[k], q.id)
      if (!a || !b) continue
      if (
        a.side !== p.side ||
        b.side !== q.side ||
        a.corrected ||
        b.corrected ||
        a.unstable ||
        b.unstable ||
        a.estimated ||
        b.estimated ||
        !located(a) ||
        !located(b)
      )
        return false
      const dt = Math.abs(samples[k].t - samples[i].t)
      if (dist(a, p) > 0.84 + 11 * dt || dist(b, q) > 0.84 + 11 * dt) return false
      const ground = dist(a, b)
      if (
        ground > 0.21 &&
        (ground > 0.69 ||
          Math.abs(a.u - b.u) > 0.54 * Math.min(a.w, b.w) ||
          Math.abs(a.v - b.v) > 0.27 * Math.min(a.h, b.h))
      )
        return true
    }
    return false
  }
  return separate(-1) && separate(1)
}

// Keep short bridges rejected by the roster cap private to the 3D renderer.
const singlesBridges = new WeakMap()

// During recorded play the decoder already supplies the presentation clock.
// Interpolate positions only. The contact, team, event and decision always
// belong to the picture at or before that clock, including all saved edits.
export function courtPlayback(samples, t, sport, match, pan = false) {
  const i = currentFrame(samples, t),
    now = samples[i]
  if (!now) return empty
  const screen = now.status === 'unmapped'
  if (!screen && now.status !== 'play') return now
  // Two frames per second is supported. Keep an ordinary interval at
  // that rate, but never leave a stale marker over an extended stall.
  if (t - now.t > 0.55) return { ...empty, t, contact: null }
  let start = i,
    stop = i
  while (start > 0 && now.t - samples[start - 1].t <= memory && sameView(samples[start - 1], samples[start]))
    start--
  while (
    stop + 1 < samples.length &&
    samples[stop + 1].t - now.t <= 0.55 &&
    sameView(samples[stop], samples[stop + 1])
  )
    stop++
  const previous = new Map(now.players.map((p) => [p.id, { p, k: i }])),
    coming = new Map()
  let before = null,
    after = null
  for (let k = start; k <= stop; k++) {
    const frame = samples[k]
    if (k <= i) {
      for (const p of frame.players) if (previous.get(p.id)?.k !== i) previous.set(p.id, { p, k })
      if (frame.ball) before = k
    } else {
      for (const p of frame.players) if (!coming.has(p.id)) coming.set(p.id, { p, k })
      if (frame.ball && after == null) after = k
    }
  }
  function between(a, b, u, gap) {
    const point = { ...a }
    for (const key of ['x', 'y', 'u', 'v', 'w', 'h']) {
      if (Number.isFinite(a[key]) && Number.isFinite(b[key])) point[key] = lerp(a[key], b[key], u)
    }
    if (gap) {
      point.estimated = true
      point.opacity = 0.92 - 0.15 * Math.sin(u * Math.PI)
    }
    return point
  }
  const players = [],
    gaps = [],
    bridges = []
  const steady = steadyPlayers(samples, sport, sameView)
  for (const [id, { p: raw, k }] of previous) {
    const p = steady(k, raw)
    const next = coming.get(id)
    if (next) next.p = steady(next.k, next.p)
    const dt = next && samples[next.k].t - samples[k].t
    if (!next || !compatible(p, next.p, dt, sport, false, next.k === k + 1)) {
      if (k === i) players.push(p)
      continue
    }
    const u = clamp((t - samples[k].t) / dt, 0, 1)
    const gap = next.k - k > 1 && u > 1e-6
    const player = between(p, next.p, u, gap)
    if (k === i) players.push(player)
    else {
      gaps.push(player)
      if (sport === 'tennis' && match === 'singles' && !screen && i - k <= 2 && dt <= .13)
        bridges.push(player)
    }
  }
  // A slot has to be genuinely vacant. Avoid painting a second silhouette
  // on the same person after a temporary ID change or a substitution.
  function addMissing(p) {
    if (
      players.some(
        (q) =>
          p.id === q.id ||
          (((Math.abs(p.u - q.u) < 0.49 * Math.min(p.w, q.w) && Math.abs(p.v - q.v) < 0.24 * Math.min(p.h, q.h)) ||
            (screen ? Math.hypot(p.u - q.u, p.v - q.v) < 0.017 : located(p) && located(q) && dist(p, q) < 0.62)) &&
            !(sport === 'basketball' && coming.has(p.id) && markedPair(samples, start, i, stop, p, q)))
      )
    )
      return
    players.push(p)
  }
  for (const p of gaps) addMissing(p)
  let ball = now.ball
  if (before != null && after != null) {
    const a = samples[before],
      b = samples[after]
    const dt = b.t - a.t,
      gap = after - before > 1
    const basket = sport === 'basketball'
    const rays = !!(a.ball.ray && b.ball.ray)
    const held =
      basket && gap && (sameHandler(samples, before, after) || (rays && nearHandler(samples, before, after)))
    const fitted = basket && rays && gap && basketAt(samples, i, t)
    const span = held ? 0.28 : !basket ? 0.103 : fitted ? 0.22 : 0.18
    if (
      dt <= (gap ? span : basket ? 0.34 : 0.234) &&
      (rays || a.ball.projection === b.ball.projection) &&
      (!basket || rays || !(distantBasketRay(a.ball) || distantBasketRay(b.ball))) &&
      compatible(a.ball, b.ball, dt, sport, true) &&
      (!gap || held || !samples.slice(before, after + 1).some((f) => f.contact || f.landing || f.stroke))
    ) {
      const u = clamp((t - a.t) / dt, 0, 1)
      ball = between(a.ball, b.ball, u, (gap || dt > 0.15) && u > 1e-6)
    }
  }
  // Evaluate occlusion coasting on the presentation clock. Waiting for
  // the next analysis sample makes a fast player jump on the first miss.
  const advance = stop > i && t - now.t > 0.00001 && samples[i + 1].t - now.t <= 0.34
  const losing = advance && now.players.some((p) => !coming.has(p.id))
  if (i > start && (losing || players.length < previous.size || (!ball && before != null))) {
    const rows = observations(samples, start, i, screen, steady)
    if (advance) rows.push({ time: t, players: [], ball: null, touch: false })
    if (losing || players.length < previous.size) {
      for (const p of playerMotion(rows, screen)(1)) {
        if (!p.estimated || coming.has(p.id)) continue
        const index = players.findIndex((q) => q.id === p.id)
        // Until the first missing sample the last observation is still
        // visible. Stop its coast at the sideline instead of snapping back.
        if (sport === 'basketball' && !screen && index >= 0) {
          const [w, h] = courtShapes[sport].size
          const { x, y } = players[index]
          if (x >= 0 && x <= w && y >= 0 && y <= h)
            p.xy = [clamp(p.xy[0], 0, w), clamp(p.xy[1], 0, h)]
        }
        if (!allowed(p, screen, sport)) continue
        if (index >= 0) players[index] = displayed(p, screen)
        else addMissing(displayed(p, screen))
      }
    }
    if (!ball && after == null) {
      const p = ballMotion(rows, 1, sport, screen)
      if (p?.estimated && allowed(p, screen, sport)) ball = displayed(p, screen)
    }
  }
  if (!screen && (sport === 'tennis' || ball?.ray)) {
    const flight = (sport === 'tennis' ? flightAt : basketAt)(samples, i, t)
    if (flight) ball = { ...ball, ...flight, imageEstimated: !!ball?.estimated }
    else if (ball?.ray) ball = { ...ball, x: null, y: null }
  }
  const limit = sport === 'basketball' ? 5 : match === 'doubles' ? 2 : 1
  if (pan && sport === 'tennis' && !screen) {
    for (const p of panPositions(samples, i, t, steady, limit)) {
      const k = players.findIndex((q) => p.id === q.id)
      if (k !== -1) players[k] = p
      else addMissing(p)
    }
  }
  const frame = { ...now, players: visibleRoster(players, now.players, limit), ball }
  if (bridges.length && frame.players.length < players.length)
    singlesBridges.set(frame.players, bridges.filter(p => players.includes(p) && !frame.players.includes(p)))
  return frame
}

function observations(samples, start, end, screen, steady) {
  return samples.slice(start, end + 1).map((row, k) => ({
    time: row.t,
    players: row.players.map((p) => position(steady ? steady(start + k, p, true) : p, screen)),
    ball: row.ball && position(row.ball, screen),
    touch: !!row.contact
  }))
}

export function animated(samples, t, lag = 0, sport = 'basketball') {
  const index = currentFrame(samples, t)
  if (index < 0) return empty
  const end = samples[index]
  const screen = end.status === 'unmapped'
  if (!lag || index === 0 || (!screen && end.status !== 'play')) return end
  const target = t - lag
  const j = Math.min(index - 1, Math.max(0, currentFrame(samples, target)))
  const a = samples[j],
    b = samples[j + 1]
  for (let k = j; k < index; k++) if (!sameView(samples[k], samples[k + 1])) return end
  const mix = clamp((target - a.t) / (b.t - a.t), 0, 1)
  let start = j
  while (start > 0 && b.t - samples[start - 1].t <= memory && sameView(samples[start - 1], samples[start])) start--
  const window = observations(samples, start, j + 1, screen)
  const players = playerMotion(
    window,
    screen
  )(mix)
    .filter((p) => allowed(p, screen, sport))
    .map((p) => displayed(p, screen))
  const ball = !screen && sport === 'basketball' && (distantBasketRay(a.ball) || distantBasketRay(b.ball))
    ? window.at(-1).ball
    : ballMotion(window, mix, sport, screen)
  return { ...b, players, ball: ball && allowed(ball, screen, sport) ? displayed(ball, screen) : null }
}

export function trail(samples, i, id, seconds = 1.8, sport) {
  const out = []
  const start = samples[i]
  if (!start) return out
  let prev = null
  for (let j = i; j >= 0; j--) {
    const f = samples[j]
    if (start.t - f.t > seconds || f.status !== 'play' || (j < i && !connected(f, samples[j + 1]))) break
    const p = id === 'ball' ? f.ball : one(f, id)
    if (id === 'ball' && sport === 'basketball' && distantBasketRay(p)) break
    if (!located(p) || (prev && dist(p, prev) > 0.65 + (id === 'ball' ? 56 : 11) * (samples[j + 1].t - f.t))) break
    out.push({ x: p.x, y: p.y, t: f.t })
    prev = p
  }
  return out.reverse()
}
// A moving trail ends at the same filtered position as its player. A
// bridge has its own dash pattern and cannot contribute to a heat map.
export function playerTrail(
  samples,
  index,
  t,
  head,
  seconds,
  sport,
  steady = steadyPlayers(samples, sport, sameView)
) {
  if (!located(head) || !samples[index] || samples[index].status !== 'play') return []
  const out = [{ x: head.x, y: head.y, t, estimated: !!head.estimated }]
  let last = head,
    gap = false
  for (let j = index; j >= 0; j--) {
    const sample = samples[j]
    if (t - sample.t > seconds || (j < index && !sameView(sample, samples[j + 1]))) break
    const raw = one(sample, head.id)
    const tail = out.at(-1)
    const dt = tail.t - sample.t
    if (dt > 0.55001 || (gap && dt > 0.34001)) break
    if (!raw) {
      gap = true
      continue
    }
    if (dt < 0.00001) continue
    const p = steady(j, raw)
    if (!located(p) || !compatible(p, last, dt, sport, false, !gap)) break
    if (gap) tail.estimated = true
    out.push({ x: p.x, y: p.y, t: sample.t, estimated: false })
    last = p
    gap = false
  }
  return out.reverse()
}

function paintPlayerTrail(ctx, path, place, color, width) {
  const points = path.map(place)
  let start = 0
  for (let i = 1; i < path.length; i++) {
    const dashed = path[i].estimated
    if (i + 1 < path.length && path[i + 1].estimated === dashed) continue
    line(ctx, points.slice(start, i + 1), color, width, dashed ? [width * 2.8, width * 2] : [])
    start = i
  }
}

export function heatPoints(frames, start, end, side, id) {
  const chosen = []
  const i = Math.max(0, currentFrame(frames, start))
  const j = currentFrame(frames, end)
  const step = Math.max(1, Math.ceil((j - i) / 2200))
  for (let k = i; k <= j; k += step) {
    const f = frames[k]
    if (f.t < start || f.status !== 'play') continue
    for (const p of f.players)
      if (located(p) && (id ? p.id === id : p.side === side)) chosen.push({ x: p.x, y: p.y, t: f.t })
  }
  return chosen
}
// Sample only the immediately preceding, connected part of the visible
// flight. Never join across a cut, an unsupported depth or a return.
function flightTrace(frames, t, head, sport) {
  const locate = sport === 'tennis' ? flightAt : basketAt
  const trace = [{ ...head, t }]
  for (let k = 1; k <= 18; k++) {
    const when = t - k / 30
    const p = locate(frames, currentFrame(frames, when), when)
    if (!p || dist(p, trace.at(-1)) > (sport === 'tennis' ? 2.21 : 1.01)) break
    trace.push({ ...p, t: when })
  }
  return trace.reverse()
}

// trail() has already bounded the connected, observed part of the path.
// Break at an unknown height instead of joining a floor ray to a raised hand.
function basketTrail(history, view, chart, samples, still) {
  const display = (v) => basketballDisplay(history, v, !chart.real, still)
  const head = display(view)
  if (!head) {
    const ball = view.frame.ball
    if (history.record.source === 'coordinates' && !view.decision) return []
    return ball?.source === 'synthetic' && ball.estimated ? [] : samples.map(chart.place)
  }
  const trace = [chart.project(head, head.z)]
  const start = Math.max(view.time - 0.64, head.trailStart ?? -Infinity)
  for (let offset = 0; offset < samples.length; offset++) {
    const frame = history.frames[view.index - offset]
    if (frame.t < start) break
    const point = display({ frame, time: frame.t })
    if (!point) break
    trace.push(chart.project(point, point.z))
  }
  return trace.reverse()
}

// Bound the visible tail in screen space too. Foreshortening differs across
// lenses, and a fitted flight may span a gap in the source observations.
function paintMeasuredTennisTrail(ctx, c, view, frames) {
  const ball = view.frame.ball
  if (c.ballEdge || !located(ball) || !frames[view.index]?.ball) return
  const span = 0.18
  const samples = view.track ?? trail(frames, view.index, 'ball', span)
  let start = view.index
  while (start > 0 && view.time - frames[start - 1].t <= span &&
         frames[start - 1].ball && connected(frames[start - 1], frames[start])) start--
  const project = (p) => c.project(p, ball.aerial ? Math.max(0, p.z ?? 0) : 0)
  const trace = [project(ball)]
  let remaining = c.width * 0.16
  for (let i = samples.length - 1; i >= 0; i--) {
    const p = samples[i]
    if (p.t > view.time || p.t < frames[start].t) break
    if (!ball.aerial && ball.projection === 'floor-ray' && !inTennisView(p)) break
    const at = project(p)
    if (at.x < 0 || at.x > c.width || at.y < 0 || at.y > c.height) break
    remaining -= dist(at, trace.at(-1))
    if (remaining < 0) break
    trace.push(at)
  }
  const width = Math.max(1, c.width * 0.005)
  ctx.save()
  ctx.globalAlpha = 0.8
  line(ctx, trace, '#eaff94', width, ball.estimated ? [width * 2, width * 2] : [])
  ctx.restore()
}

// A short incoming tail fades after contact. Only trace connected samples
// already behind the ball, at the same display height as the racket.
function paintTennisTrail(ctx, history, view, chart, samples, still, r) {
  const display = (v) => tennisDisplay(history, v, !chart.real, still)
  const head = display(view)
  if (!head) return
  const age = view.time - (head.trailStart ?? -Infinity)
  const fade = clamp(1 - age / 0.14, 0, 1)
  const span = still ? 0.18 : 0.31
  let last = chart.project(head, head.z)
  ctx.save()
  for (let offset = 0; offset < samples.length; offset++) {
    const frame = history.frames[view.index - offset]
    const dt = view.time - frame.t
    const incoming = frame.t < head.trailStart
    if (dt > span || (incoming && !fade)) break
    const point = display({ frame, time: frame.t })
    if (!point) break
    const at = chart.project(point, point.z)
    const strength = (1 - dt / span) * (incoming ? fade : 1)
    ctx.globalAlpha = 0.92 * strength
    line(ctx, [last, at], '#eaff94', Math.max(1.5, r * 0.22) * (0.55 + 0.45 * strength))
    last = at
  }
  ctx.restore()
}

// Copy geometry only. A snapshot used by the commentator, pins and the
// event log keeps the original observations and timestamp.
export function liveCourtMap(cue, visual) {
  const board = cue?.board
  if (!board || !visual || visual.decision) return null
  const { frame, time, track, sight } = visual
  const screen = board.screen
  if (
    screen
      ? frame.status !== 'unmapped' || cue.scene !== 'image/' + frame.scene
      : frame.status !== 'play' || cue.scene !== frame.scene
  )
    return null
  const point = (p) =>
    screen
      ? Number.isFinite(p?.u) && Number.isFinite(p?.v)
        ? [p.u * 16, p.v * 9]
        : null
      : located(p)
        ? [p.x, p.y]
        : null
  const names = new Map(board.players.map((p) => [p.id, p]))
  const players = []
  for (const p of frame.players) {
    const xy = point(p)
    if (!xy) continue
    const info = names.get(p.id)
    players.push({
      ...info,
      id: p.id,
      side: p.side,
      xy,
      estimated: p.estimated,
      opacity: p.opacity,
      ...(p.corrected ? { corrected: true } : {}),
      ...(p.unstable ? { unstable: true } : {}),
      ...(p.outside ? { outside: true } : {})
    })
  }
  const ball = point(frame.ball)
  const trail = track ? track.map(point) : ball ? [...(board.trail || []), ball] : []
  // The mini-map may render many times per observation. Keep its motion
  // history on the original sample clock, with the same freshness as sameField.
  const at = cue.captured ?? cue.t ?? time
  const size = screen ? [16, 9] : courtShapes[cue.sport]?.size
  const observed = frame.scene != null && !('observedBoard' in board) &&
    Number.isFinite(board.time) && board.time >= 0 && Number.isFinite(time) && Number.isFinite(at) &&
    board.time <= Math.min(time, at) + 0.00001 && Math.max(time, at) - board.time <= 0.4 &&
    (!visual.chart || (!!visual.chart.screen === !!screen && visual.chart.sport === cue.sport)) &&
    (!board.size || size?.every((n, i) => board.size[i] === n))
  return {
    ...board,
    observedBoard: observed ? board : undefined,
    attack: frame.attack,
    ballCorrected: !!(frame.ball?.corrected || frame.ball?.unstable),
    time,
    players,
    ball,
    trail,
    sight: !screen && sight ? sight.map(point) : undefined,
    sightOpacity: visual.sightOpacity,
    aerial: !!frame.ball?.aerial,
    ballEstimated: !!frame.ball?.estimated,
    ballOpacity: frame.ball?.opacity
  }
}

// Live arrival can revise both sides of an interpolation while the
// previous picture is already on screen. Limit only the movement on
// the virtual court. The image box stays on the actual video subject.
function followUpdate(samples, t, frame, previous, sport) {
  if (!previous?.frame || previous.decision || frame.status !== 'play') return frame
  const dt = t - previous.time
  const prior = previous.frame
  if (
    !(dt >= 0 && dt <= 0.135) ||
    prior.status !== 'play' ||
    prior.scene !== frame.scene ||
    prior.attack !== frame.attack ||
    prior.t > frame.t ||
    frame.t - prior.t > 0.55
  )
    return frame
  const index = currentFrame(samples, t)
  if (previous.index > index || samples[previous.index]?.t !== prior.t) return frame
  for (let j = previous.index + 1; j <= index; j++) if (!connected(samples[j - 1], samples[j])) return frame
  function beside(p, q, ball = false) {
    if (!located(p) || !located(q) || p.corrected || p.unstable || q.corrected || q.unstable) return p
    if (!ball && p.side !== q.side && p.side !== '?' && q.side !== '?') return p
    if (ball && sport === 'basketball' && (distantBasketRay(p) || distantBasketRay(q))) return p
    if (ball && (!!p.aerial !== !!q.aerial || (p.projection !== q.projection && !p.aerial))) return p
    const distance = dist(p, q)
    const travel = dt * (ball ? (sport === 'tennis' ? 64 : 30) : 11.3)
    // Do not invent a run across the pitch after an identity break.
    if (distance <= travel + 0.000001 || distance > (ball ? 8 : 3.8)) return p
    const mix = travel / distance
    const point = {
      ...p,
      x: lerp(q.x, p.x, mix),
      y: lerp(q.y, p.y, mix),
      estimated: true,
      imageEstimated: p.imageEstimated ?? !!p.estimated,
      opacity: p.opacity ?? 0.95
    }
    if (Number.isFinite(q.z) && Number.isFinite(p.z)) point.z = lerp(q.z, p.z, mix)
    return point
  }
  return {
    ...frame,
    players: frame.players.map((p) => beside(p, one(prior, p.id))),
    ball: beside(frame.ball, prior.ball, true)
  }
}

export function viewAt(history, t, opts = {}) {
  const event = opts.event && opts.event.known <= t + 0.00001 ? opts.event : null
  const decision = Boolean(event && opts.compare)
  const time = decision ? decisionTime(event, opts.compare) : t
  const lag =
    opts.playing && opts.smooth !== false && !decision
      ? (opts.delay ?? Math.min(0.19, 1.08 / history.record.config.fps))
      : 0
  const preview =
    opts.playback && lag
      ? courtPlayback(
          history.frames,
          time,
          history.record.sport,
          history.record.config.match,
          !opts.analyzing &&
            history.record.config.camera === 'pan' &&
            ['file', 'screen'].includes(history.record.source)
        )
      : animated(history.frames, time, lag, history.record.sport)
  const frame =
    opts.playback && lag && opts.previous
      ? followUpdate(history.frames, time, preview, opts.previous, history.record.sport)
      : preview
  if (frame !== preview && singlesBridges.has(preview.players))
    singlesBridges.set(frame.players, singlesBridges.get(preview.players))
  const index = currentFrame(history.frames, frame.t)
  const q = event?.exchange
  const arrival =
    q?.usable && opts.compare === 'arrival'
      ? {
          before: q.receiverStart,
          after: one(frame, q.to),
          returned: q.actual,
          target: q.target
        }
      : null
  const track = frame.ball?.aerial
    ? flightTrace(history.frames, time, frame.ball, history.record.sport)
    : frame.ball?.ray && !located(frame.ball)
      ? []
      : null
  const sight =
    lag &&
    opts.playback &&
    opts.guide !== false &&
    history.record.sport === 'tennis' &&
    frame.ball?.ray &&
    !located(frame.ball)
      ? sightSegment(history.frames, index, time)
      : undefined
  let sightOpacity
  if (sight) {
    const first = history.frames[index].t,
      last = history.frames[index + 1].t
    const from = sightSegment(history.frames, index - 1, first) ? 1 : (time - first) / 0.065
    const to = sightSegment(history.frames, index + 1, last) ? 1 : (last - time) / 0.065
    const weight = clamp(Math.min(from, to), 0, 1)
    sightOpacity = weight * weight * (3 - 2 * weight)
  }
  return basketView(history, { event, decision, time, frame, index, arrival, track, sight, sightOpacity })
}

function basketView(history, view) {
  const { frame, index, time } = view
  const ball = frame.ball
  if (history.record.sport !== 'basketball' || frame.status !== 'play' || !distantBasketRay(ball)) return view
  const sample = history.frames[index]
  const current = sample?.status === 'play' && sample.t <= time && sample.scene === frame.scene &&
    time - sample.t <= 0.34 && distantBasketRay(sample.ball)
  // Paused and desk views can bypass the playback solver.
  const fit = current && sample.ball.ray && basketAt(history.frames, index, time)
  const marker = fit ? { ...ball, ...fit } : { ...ball, x: null, y: null }
  return {
    ...view,
    frame: { ...frame, ball: marker },
    track: fit ? flightTrace(history.frames, time, marker, 'basketball') : [],
    rimCue: current && !fit && !view.decision ? rimObservation(sample) : undefined
  }
}

function line(ctx, points, color, width = 1.5, dash = []) {
  if (points.length < 2) return
  ctx.beginPath()
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}
function circle(ctx, p, r, fill, edge, width = 1) {
  ctx.beginPath()
  ctx.arc(p.x, p.y, r, 0, tau)
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (edge) {
    ctx.strokeStyle = edge
    ctx.lineWidth = width
    ctx.stroke()
  }
}
function wood(ctx, c) {
  const { ox, oy, w, h, scale } = c
  ctx.fillStyle = '#173144'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.save()
  ctx.translate(ox, oy)
  ctx.scale(scale, scale)
  const grad = ctx.createLinearGradient(0, 0, w, h)
  grad.addColorStop(0, '#e7b478')
  grad.addColorStop(0.47, '#f6d49c')
  grad.addColorStop(1, '#e4b475')
  ctx.fillStyle = grad
  ctx.fillRect(-0.12, -0.12, w + 0.24, h + 0.24)
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  // Subtle plank joins are deterministic across frames and resize.
  for (let row = 0; row < 60; row++) {
    for (let i = -1; i < 10; i++) {
      const x = i * 3.4 + (row % 3) * 1.15
      const v = Math.sin((row + 13) * (i + 7))
      ctx.fillStyle = v > 0 ? 'rgba(255,250,219,' + v * 0.105 + ')' : 'rgba(112,56,8,' + -v * 0.062 + ')'
      ctx.fillRect(x, row * 0.25, 3.39, 0.243)
    }
  }
  ctx.restore()
  const stripe = '#fffaf0'
  const lw = Math.max(0.059, 1.1 / scale)
  const paintZone = (x, reflection) => {
    ctx.save()
    ctx.translate(x, h / 2)
    ctx.scale(reflection, 1)
    ctx.fillStyle = 'rgba(50,108,113,.28)'
    ctx.fillRect(0, -2.45, 5.8, 4.9)
    ctx.lineWidth = lw
    ctx.strokeStyle = stripe
    ctx.strokeRect(0, -2.45, 5.8, 4.9)
    ctx.beginPath()
    ctx.arc(5.8, 0, 1.8, -Math.PI / 2, Math.PI / 2)
    ctx.stroke()
    ctx.setLineDash([0.28, 0.2])
    ctx.beginPath()
    ctx.arc(5.8, 0, 1.8, Math.PI / 2, Math.PI * 1.5)
    ctx.stroke()
    ctx.setLineDash([])
    const r = 6.75,
      a = Math.asin(6.6 / r),
      k = 1.575 + Math.sqrt(r * r - 6.6 ** 2)
    ctx.beginPath()
    ctx.moveTo(0, -6.6)
    ctx.lineTo(k, -6.6)
    ctx.arc(1.575, 0, r, -a, a)
    ctx.lineTo(0, 6.6)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(1.575, 0, 1.3, -Math.PI / 2, Math.PI / 2)
    ctx.stroke()
    for (const u of [1.75, 2.6, 3.45, 4.3, 5.15]) {
      line(
        ctx,
        [
          { x: u, y: 2.45 },
          { x: u, y: 2.64 }
        ],
        stripe,
        lw
      )
      line(
        ctx,
        [
          { x: u, y: -2.45 },
          { x: u, y: -2.64 }
        ],
        stripe,
        lw
      )
    }
    line(
      ctx,
      [
        { x: -0.56, y: 0 },
        { x: 1.52, y: 0 }
      ],
      '#485467',
      0.13
    )
    line(
      ctx,
      [
        { x: 1.15, y: -0.95 },
        { x: 1.15, y: 0.95 }
      ],
      '#233d50',
      0.135
    )
    line(
      ctx,
      [
        { x: 1.15, y: -0.86 },
        { x: 1.15, y: 0.86 }
      ],
      '#edf9f7',
      0.065
    )
    circle(ctx, { x: 1.575, y: 0 }, 0.245, '#f7e5c8', '#933619', 0.1)
    ctx.restore()
  }
  paintZone(0, 1)
  paintZone(w, -1)
  line(
    ctx,
    [
      { x: w / 2, y: 0 },
      { x: w / 2, y: h }
    ],
    stripe,
    lw
  )
  circle(ctx, { x: w / 2, y: h / 2 }, 1.8, 'rgba(126,66,29,.12)', stripe, lw)
  ctx.strokeStyle = stripe
  ctx.lineWidth = lw
  ctx.strokeRect(0, 0, w, h)
  ctx.restore()
}
function blue(ctx, c) {
  const { ox, oy, w, h, scale } = c
  ctx.fillStyle = '#135751'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.save()
  ctx.translate(ox, oy)
  ctx.scale(scale, scale)
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, '#236589')
  g.addColorStop(0.5, '#327ea6')
  g.addColorStop(1, '#286d97')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#17384e24'
  ctx.fillRect(0, 0, w, 1.37)
  ctx.fillRect(0, h - 1.37, w, 1.37)
  const lw = Math.max(0.06, 1.12 / scale)
  ctx.lineWidth = lw
  ctx.strokeStyle = '#eefaff'
  ctx.strokeRect(0, 0, w, h)
  const stripe = (x, y, dx, dy) =>
    line(
      ctx,
      [
        { x, y },
        { x: x + dx, y: y + dy }
      ],
      '#eefaff',
      lw
    )
  stripe(0, 1.37, w, 0)
  stripe(0, h - 1.37, w, 0)
  stripe(5.485, 1.37, 0, 8.23)
  stripe(w - 5.485, 1.37, 0, 8.23)
  stripe(5.485, h / 2, 12.8, 0)
  stripe(0, h / 2, 0.18, 0)
  stripe(w, h / 2, -0.18, 0)
  const a = w * 0.5
  line(
    ctx,
    [
      { x: a + 0.075, y: -0.82 },
      { x: a + 0.075, y: h + 0.82 }
    ],
    '#11263d77',
    0.28
  )
  line(
    ctx,
    [
      { x: a, y: -0.82 },
      { x: a, y: h + 0.82 }
    ],
    '#132b3d',
    0.105
  )
  line(
    ctx,
    [
      { x: a - 0.04, y: -0.82 },
      { x: a - 0.04, y: h + 0.82 }
    ],
    '#f2fbff',
    0.058
  )
  for (const y of [-0.84, h + 0.84]) circle(ctx, { x: a, y }, 0.115, '#0f2f40', '#dceaf2', 0.032)
  ctx.restore()
}

const texture = new WeakMap()
function floor(canvas, c, ctx) {
  const id = [canvas.width, canvas.height, c.sport].join('.')
  let ref = texture.get(canvas)
  if (!ref || ref.id !== id) {
    const bg = canvas.ownerDocument.createElement('canvas')
    bg.width = c.width
    bg.height = c.height
    const paint = bg.getContext('2d')
    if (c.sport === 'basketball') wood(paint, c)
    else blue(paint, c)
    ref = { id, bg }
    texture.set(canvas, ref)
  }
  ctx.drawImage(ref.bg, 0, 0)
}
function arrow(ctx, a, b, color, sz, dotted = false) {
  if (dist(a, b) < sz * 1.25) return
  const angle = Math.atan2(b.y - a.y, b.x - a.x)
  const point = (r, turn = 0) => ({ x: b.x - Math.cos(angle + turn) * r, y: b.y - Math.sin(angle + turn) * r })
  line(ctx, [a, point(sz * 0.4)], color, sz * 0.23, dotted ? [sz * 0.6, sz * 0.5] : [])
  ctx.beginPath()
  ctx.moveTo(b.x, b.y)
  for (const p of [point(sz, 0.48), point(sz, -0.48)]) ctx.lineTo(p.x, p.y)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function badge(ctx, p, txt, sz, color = ink) {
  ctx.font = '700 ' + sz + 'px -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const width = ctx.measureText(txt).width + sz * 1.1
  const x = clamp(p.x, width * 0.5 + 3, ctx.canvas.width - width * 0.5 - 3)
  const y = clamp(p.y, sz, ctx.canvas.height - sz)
  ctx.beginPath()
  ctx.roundRect(x - width / 2, y - 0.83 * sz, width, 1.66 * sz, 0.42 * sz)
  ctx.fillStyle = color
  ctx.fill()
  ctx.fillStyle = white
  ctx.fillText(txt, x, y + 0.06 * sz)
}

function dot(ctx, c, p, selected, focus, label, r, signal = false) {
  const pos = c.place(p)
  if (p.estimated) {
    ctx.save()
    ctx.globalAlpha = 0.84 * (p.opacity ?? 1)
    ctx.setLineDash([0.55 * r, 0.32 * r])
    if (p.outside) {
      circle(ctx, pos, r, null, colors[p.side], 0.33 * r)
      circle(ctx, pos, r, null, pale[p.side], 0.126 * r)
    } else circle(ctx, pos, r, colors[p.side], white, 0.115 * r)
    ctx.setLineDash([])
    ctx.fillStyle = white
    ctx.font = '700 ' + r * 0.97 + 'px -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText((label || p.id.replace(/^P0?/, '')).slice(0, 4), pos.x, pos.y + r * 0.13)
    ctx.restore()
    return
  }

  const x = clamp(pos.x, r * 1.2, c.width - r * 1.2)
  const y = clamp(pos.y, r * 1.2, c.height - r * 1.2)
  if (focus) {
    circle(ctx, { x, y }, 1.56 * r, '#08395336', '#d4ff73', 0.17 * r)
  }
  ctx.save()
  ctx.shadowColor = '#10233264'
  ctx.shadowOffsetY = r * 0.17
  ctx.shadowBlur = r * 0.31
  circle(ctx, { x, y }, r, colors[p.side], white, r * 0.115)
  ctx.restore()
  ctx.beginPath()
  ctx.arc(x, y, r * 0.76, Math.PI * 1.1, Math.PI * 1.82)
  ctx.strokeStyle = pale[p.side]
  ctx.lineWidth = r * 0.086
  ctx.stroke()
  if (selected) circle(ctx, { x, y }, r * 1.3, null, ink, r * 0.115)
  // A filled contact marker looks like a second tennis ball. Keep
  // proximity attached to the shirt, even if the real ball is elsewhere.
  if (signal) {
    ctx.save()
    ctx.lineCap = 'round'
    for (const sign of [0, Math.PI]) {
      ctx.beginPath()
      ctx.arc(x, y, r * 1.26, sign - 1.02, sign + 1.02)
      ctx.lineWidth = r * 0.28
      ctx.strokeStyle = ink
      ctx.stroke()
      ctx.lineWidth = r * 0.16
      ctx.strokeStyle = '#82ebff'
      ctx.stroke()
    }
    ctx.restore()
  }
  ctx.fillStyle = white
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const text = label || p.id.replace(/^P0?/, '')
  ctx.font = '800 ' + r * (text.length >= 3 ? 0.76 : 1.01) + 'px -apple-system, sans-serif'
  ctx.fillText(text.slice(0, 4), x, y + 0.13 * r)
  if (selected && label?.length > 4) badge(ctx, { x, y: y - 1.99 * r }, label.slice(0, 14), r * 0.86)
}

// A floor ray can land in the stands but still fit in the end-on view.
// Use the camera's run-off allowance and preserve the measured projection.
function tennisBearing(c, ball) {
  if (!c.ballUncertain && !c.ballEdge) return
  const p = c.ballEdge ?? c.place(ball)
  const cx = c.width / 2, cy = c.height / 2
  const dx = p.x - cx, dy = p.y - cy
  const radius = Math.max(3.6, c.width * 0.032)
  const inset = radius * (c.real ? 1.1 : 1.3)
  const scale = Math.min((cx - inset) / Math.abs(dx), (cy - inset) / Math.abs(dy))
  if (!Number.isFinite(scale) || scale <= 0) return
  const angle = c.ballEdge?.angle ?? Math.atan2(dy, dx)
  c.ballEdge = { x: cx + dx * scale, y: cy + dy * scale, angle, radius }
}

// An outlined chevron shows direction only. Never clamp the measured
// position itself, since projection and picking share the same geometry.
function ballDirection(ctx, c, ball, measuredTennis) {
  const { x, y, angle, radius: r } = c.ballEdge
  const tint = c.sport === 'tennis' ? '#ecff64' : '#ffab44'
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  if (measuredTennis) {
    const tip = [{ x: -r * 0.4, y: -r * 0.7 }, { x: r * 0.48, y: 0 }, { x: -r * 0.4, y: r * 0.7 }]
    line(ctx, tip, ink, r * 0.92)
    line(ctx, tip, tint, r * 0.49)
    ctx.restore()
    return
  }
  circle(ctx, { x: 0, y: 0 }, r, '#09202fe8')
  if (ball.estimated || c.ballUncertain) ctx.setLineDash([r * 0.48, r * 0.34])
  circle(ctx, { x: 0, y: 0 }, r, null, tint, r * 0.14)
  ctx.setLineDash([])
  line(
    ctx,
    [
      { x: -r * 0.08, y: -r * 0.45 },
      { x: r * 0.42, y: 0 },
      { x: -r * 0.08, y: r * 0.45 }
    ],
    tint,
    r * 0.24
  )
  circle(ctx, { x: -r * 0.46, y: 0 }, r * 0.13, tint)
  ctx.restore()
}

function ballDot(ctx, c, ball, r, projection, measuredTennis = false) {
  if (c.screen ? !onScreen(ball) : !located(ball) && !c.rimPoint) return
  const p = projection ?? c.place(ball)
  if (p.x < 1 || p.x > c.width || p.y < 1 || p.y > c.height) return
  const tennis = c.sport === 'tennis'
  const radius = Math.max(r * (tennis ? 0.41 : 0.52), measuredTennis ? c.width * 0.016 : 0)
  if (measuredTennis && ball.estimated) {
    ctx.save()
    ctx.globalAlpha = ball.opacity ?? 1
    circle(ctx, p, radius * 1.48, ink)
    circle(ctx, p, radius, null, '#edff67', radius * 0.54)
    ctx.restore()
    return
  }
  if (ball.estimated || c.ballUncertain) {
    ctx.save()
    ctx.globalAlpha = .84 * (ball.opacity ?? 1)
    const tint=tennis?'#e7ff69':'#ff9528'
    circle(ctx,p,radius,tint,ink,Math.max(radius*.22,1))
    ctx.setLineDash([radius*.55,radius*.42])
    circle(ctx,p,radius*1.55,null,tint,Math.max(radius*.22,1))
    ctx.restore()
    return
  }
  ctx.save()
  ctx.shadowColor = '#0515478c'
  ctx.shadowBlur = radius * 0.8
  ctx.shadowOffsetY = radius * 0.4
  let surface = tennis ? '#e7ff69' : '#ff9528'
  if (c.playback) {
    circle(ctx, p, radius * 1.1, '#fffdf6', '#fffdf6d9', Math.max(1, radius * 0.27))
    surface = ctx.createRadialGradient(p.x - radius * 0.32, p.y - radius * 0.4, 0, p.x, p.y, radius)
    surface.addColorStop(0, tennis ? '#ffffeb' : '#fff1ae')
    surface.addColorStop(0.47, tennis ? '#efff42' : '#ff972c')
    surface.addColorStop(1, tennis ? '#b6df11' : '#db460c')
  }
  circle(ctx, p, radius, surface, ink, Math.max(1, r * 0.095))
  ctx.restore()
  if (!tennis) {
    ctx.save()
    ctx.translate(p.x, p.y)
    ctx.rotate(0.58 + (projection?.spin || 0))
    line(
      ctx,
      [
        { x: -radius, y: 0 },
        { x: radius, y: 0 }
      ],
      ink,
      radius * 0.13
    )
    line(
      ctx,
      [
        { x: 0, y: -radius },
        { x: 0, y: radius }
      ],
      ink,
      radius * 0.13
    )
    if (projection && c.playback && radius >= 5) {
      ctx.beginPath()
      for (const s of [-1, 1]) {
        const x = s * radius
        ctx.moveTo(0.55 * x, -0.8 * radius)
        ctx.quadraticCurveTo(0.26 * x, 0, 0.55 * x, 0.8 * radius)
      }
      ctx.lineWidth = radius * 0.09
      ctx.strokeStyle = ink
      ctx.stroke()
    }
    ctx.restore()
  } else circle(ctx, { x: p.x - radius * 0.24, y: p.y - radius * 0.22 }, radius * 0.26, white)
}
function paintTargets(ctx, chart, design, frame, r) {
  const shade = '#3f2583'
  ctx.save()
  for (const q of design.targets) {
    const person = one(frame, q.id)
    const edge = Array.from({ length: 49 }, (_, i) =>
      chart.place({
        x: q.x + design.radius * Math.cos((i * tau) / 48),
        y: q.y + design.radius * Math.sin((i * tau) / 48)
      })
    )
    ctx.beginPath()
    edge.forEach(({ x, y }, j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
    ctx.fillStyle = '#813ce22e'
    ctx.fill()
    line(ctx, edge, '#fff9', r * 0.145)
    line(ctx, edge, shade, r * 0.113, [r * 0.45, r * 0.26])
    const p = chart.place(q)
    if (located(person) && !person.estimated && !person.outside && (!design.side || person.side === design.side)) {
      arrow(ctx, chart.place(person), p, '#fffd', r * 1.03)
      arrow(ctx, chart.place(person), p, shade, r * 0.84)
    }
    circle(ctx, p, r * 0.27, shade, white, r * 0.11)
    if (!chart.project && (!located(person) || dist(person, q) > 0.65))
      badge(ctx, { x: p.x, y: p.y - 0.99 * r }, '목표 ' + q.id.slice(0, 8), r * 0.81, shade)
  }
  ctx.restore()
}

// Before a perspective fit, use the same observed image space as the watch
// radar. Nothing in this chart can be unprojected into metres or a landing.
function imageChart(sport, width, height, frame, opts) {
  const players = frame.players.filter(onScreen)
  const ball = onScreen(frame.ball) && frame.ball
  const selected = players.find((p) => p.id === opts.focus)
  const follow = opts.camera === 'follow'
  // Leave room for the nearest player when the ball reaches the edge.
  // If neither a focus nor the ball is visible, frame the observed group.
  const aim = selected || ball
  let subjects = players
  if (follow && aim) {
    const distance = (p) => Math.hypot(16 * (p.u - aim.u), 9 * (p.v - aim.v))
    const nearest = !selected && players.reduce((best, p) => (!best || distance(p) < distance(best) ? p : best), null)
    subjects = [aim, selected ? ball : nearest].filter(Boolean)
  }
  function bounds(axis) {
    if (!subjects.length || !follow) return [0, 1]
    const values = subjects.map((p) => p[axis])
    return [Math.max(0, Math.min(...values) - 0.05), Math.min(1, Math.max(...values) + 0.05)]
  }
  const horizontal = bounds('u'),
    vertical = bounds('v')
  const previous = opts.priorCamera
  const dt = frame.t - previous?.time
  const moving = previous?.screen && previous.mode === 'follow' && previous.scene === frame.scene && dt > 0 && dt < 0.4
  const maxZoom = Math.min(1.85, 1 / Math.max(horizontal[1] - horizontal[0], vertical[1] - vertical[0]))
  const k = moving && previous.zoom < maxZoom ? lerp(previous.zoom, maxZoom, 1 - Math.exp(-dt * 8)) : maxZoom
  const pad = Math.max(14, Math.min(width, height) * 0.062)
  const scale = k * Math.min((width - 2 * pad) / 16, (height - 2 * pad) / 9)
  function centre(axis, [low, high]) {
    const half = 0.5 / k
    const target = aim ? aim[axis] : (low + high) / 2
    const position = moving ? lerp(previous[axis], target, 1 - Math.exp(-dt * 12)) : target
    return clamp(position, Math.max(half, high - half), Math.min(1 - half, low + half))
  }
  const u = centre('u', horizontal),
    v = centre('v', vertical)
  const ox = width / 2 - u * scale * 16,
    oy = height / 2 - v * scale * 9
  const place = (p) => ({ x: ox + 16 * scale * p.u, y: oy + 9 * scale * p.v })
  return {
    sport,
    screen: true,
    mode: follow ? 'follow' : 'flat',
    zoom: k,
    scene: frame.scene,
    time: frame.t,
    u,
    v,
    width,
    height,
    w: 16,
    h: 9,
    ox,
    oy,
    scale,
    place,
    unproject: () => null
  }
}

function screenPositions(ctx, c, view, history, options) {
  const { frame: f, index } = view
  const { width: w, height: h, place, scale, ox, oy } = c
  const r = Math.max(9, Math.min(w, h) * (c.mode === 'follow' ? 0.04 : 0.032))
  const inside = (p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h
  const players = courtOrder(f.players.filter(onScreen))
  const hasBall = onScreen(f.ball)
  ctx.save()
  ctx.fillStyle = '#071b27'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#102e39'
  ctx.fillRect(ox, oy, 16 * scale, 9 * scale)
  for (let x = 1; x < 16; x++)
    line(
      ctx,
      [
        { x: ox + x * scale, y: oy },
        { x: ox + x * scale, y: oy + 9 * scale }
      ],
      '#94cdce15',
      1
    )
  for (let y = 1; y < 9; y++)
    line(
      ctx,
      [
        { x: ox, y: oy + y * scale },
        { x: ox + 16 * scale, y: oy + y * scale }
      ],
      '#94cdce15',
      1
    )
  ctx.strokeStyle = '#87b4be70'
  ctx.lineWidth = 2
  ctx.strokeRect(ox, oy, 16 * scale, 9 * scale)
  if (options.trails) {
    for (const p of players)
      line(ctx, screenTrail(history.frames, index, f, p).map(place), pale[p.side] + 'a8', 0.16 * r)
    if (hasBall) line(ctx, screenTrail(history.frames, index, f).map(place), '#ffe977e0', 0.18 * r)
  }
  for (const rim of f.rims || [])
    if (onScreen(rim)) {
      const p = place(rim)
      if (inside(p)) circle(ctx, p, Math.max(r * 0.56, rim.w * 8 * scale), null, '#ffac69', r * 0.16)
    }
  for (const p of players) {
    if (!inside(place(p))) continue
    dot(ctx, c, p, p.id === options.focus, false, history.rev.alias.get(p.id), r)
  }
  if (hasBall) ballDot(ctx, c, f.ball, r)
  const line1 = c.mode === 'follow' ? '화면 위치 · 근접' : '화면 위치 · 2D'
  if (!players.length && !hasBall) {
    badge(ctx, { x: w / 2, y: h / 2 }, '선수와 공 탐색 중', r * 1.1)
  } else {
    ctx.fillStyle = '#b8d9dd'
    ctx.font = '600 ' + Math.max(12, Math.round(h * 0.029)) + 'px "Apple SD Gothic Neo",system-ui,sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(line1, Math.max(6, w * 0.026), Math.max(10, h * 0.031), w * 0.5)
  }
  ctx.restore()
}

export function observedBall(view, sample) {
  if (sample?.ball && sample.t <= view.time) return view
  return { ...view, frame: { ...view.frame, ball: null }, track: [], sight: undefined, rimCue: undefined }
}

// A singles detector can fill a vacant slot with a spectator near the net.
// Walk back from the raw sample so seeking and smoothing cannot turn a
// later return into evidence. Never transfer the missing player's identity.
function sidelineSubstitute(frames, index, player) {
  if (!['A', 'B'].includes(player.side) || player.corrected) return null
  const [length, width] = courtShapes.tennis.size
  const beyondBaseline = p => (p.x < -5 || p.x > length + 5) && p.y >= 0 && p.y <= width
  let candidate, first, firstTouch
  let nextTime = frames[index].t
  for (let k = index; k >= 0; k--) {
    const row = frames[k]
    const dt = nextTime - row.t
    if (row.reason !== 'auto-tennis' || dt > 0.16 + 1e-7 ||
        (k < index && !connected(row, frames[k + 1]))) break
    const peers = row.players.filter(p => p.side === player.side)
    if (!peers.length) continue
    if (peers.length !== 1) break
    const p = peers[0]
    if (!located(p) || !onScreen(p) || p.corrected || p.estimated || p.unstable) break
    if (p.id !== player.id) {
      if (!first || firstTouch) break
      if (beyondBaseline(first)) {
        // A deep defender needs stronger evidence: a jump from inside
        // the court in both metres and image space. Skip only a proven
        // net-side substitution, keeping the original time bound.
        if (p.y < 0 || p.y > width) {
          if (Math.abs(p.x - length / 2) > length / 5) break
          const skipped = sidelineSubstitute(frames, k, p)
          if (!skipped) break
          k = skipped.k + 1
          continue
        }
        if (p.x < 0 || p.x > length || Math.abs(p.u - first.u) < .15) break
      }
      if (p.y >= 0 && p.y <= width && dist(p, first) > 4 + 11 * dt) return { k, prior: p }
      break
    }
    const deep = beyondBaseline(p)
    if (deep && frames[index].t - row.t > .16) break
    if (!deep && (Math.abs(p.x - length / 2) > length / 5 || (p.y > -1 && p.y < width + 1))) break
    candidate ??= p
    // Only a later proximity guess on an already rejected net-side track
    // may be ignored. A contact on entry still protects the whole track.
    firstTouch = row.contact?.id === p.id
    if (firstTouch && (deep || row.contact.evidence !== 'reach' || row.stroke)) break
    if (dist(p, candidate) > 1.2) break
    first = p
    nextTime = row.t
  }
  return null
}

export function renderCourt(canvas, history, t, options = {}) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const w = canvas.width,
    h = canvas.height
  const cfg = history.record.config,
    sport = history.record.sport
  let view = options.view ? basketView(history, options.view) : viewAt(history, t, options)
  // Match the watch miniature during gaps, including the first missing
  // frame after a drill release. Keep playback smoothing off the record.
  if (options.camera === 'real' && !options.view && !view.decision) {
    // currentFrame accepts a rounding tolerance. Do not display a new
    // player, contact or scene from the other side of the playhead.
    if (view.frame.t > t) view = viewAt(history, t - 1e-7, options)
    if (view.frame.status === 'play' && t - view.frame.t > 0.55)
      view = { ...view, frame: empty, track: [], sight: undefined, rimCue: undefined }
    view = observedBall(view, history.frames[view.index])
  }
  const { event, index, frame: original, decision } = view
  if (original.status === 'unmapped') {
    const c=imageChart(sport,w,h,original,options)
    screenPositions(ctx,c,view,history,options)
    return {...view,chart:c}
  }
  const observed = history.frames[index] || empty
  const spatial = ['tilt', 'follow', 'real'].includes(options.camera)
  // An invalid raw height can collapse the entire canvas scale before
  // the ball is drawn. Strip it only from the 3D display input.
  const ball = original.ball
  const invalidHeight =
    spatial && sport === 'basketball' && history.record.source === 'coordinates' &&
    ball?.source === 'coordinates' && !ball.aerial && ball.z != null &&
    basketballCoordinateHeight(ball) === undefined
  const visual = invalidHeight ? { ...view, frame: { ...original, ball: { ...ball, z: undefined } } } : view
  const c = spatial ? perspective(sport, w, h, visual, options) : chart(sport, w, h)
  if (spatial && sport === 'tennis' && cfg.match === 'singles' &&
      ['file', 'screen'].includes(history.record.source) && !decision && !options.design && !options.place &&
      original.status === 'play' && observed.reason === 'auto-tennis' && observed.t <= view.time) {
    const players = original.players.flatMap(p => {
      const substitute = sidelineSubstitute(history.frames, index, p)
      if (!substitute) return [p]
      const { k, prior } = substitute
      const bridge = singlesBridges.get(original.players)?.find(q => q.id === prior.id && q.side === p.side)
      if (!bridge || !options.playing || options.smooth === false) return []
      // A lone observation at the start of a shot cannot establish identity.
      for (let j = k - 1; j >= 0 && history.frames[k].t - history.frames[j].t <= memory; j--) {
        const row = history.frames[j]
        if (!connected(row, history.frames[j + 1]) || row.reason !== 'auto-tennis') break
        if (row.players.some(q => q.id === prior.id && q.side === p.side && !q.estimated)) return [bridge]
      }
      return []
    })
    view = { ...view, frame: { ...original, players } }
  }
  const f = view.frame
  const watching = spatial && c.playback &&
    options.compare === undefined && !options.design && !options.place && !decision && f.status === 'play'
  const measuredTennis = sport === 'tennis' && history.record.source !== 'demo' &&
    (watching || (c.real && !decision && !options.design && !options.place && f.status === 'play'))
  if (measuredTennis) tennisBearing(c, ball)
  const focus = options.focus,
    side = options.side || 'A'
  const selected = f.players.find((o) => o.id === focus)
  const r = c.scale * (sport === 'basketball' ? 0.505 : 0.58)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (spatial) arenaFloor(canvas, c, ctx)
  else floor(canvas, c, ctx)
  if (options.heat) {
    const data = heatPoints(history.frames, options.start || 0, view.time, side, focus)
    const dots = new Map()
    for (const p of data) {
      const k = Math.round(p.x * 2) + ',' + Math.round(p.y * 2)
      dots.set(k, { ...p, count: (dots.get(k)?.count || 0) + 1 })
    }
    const max = Math.max(1, ...Array.from(dots.values(), (q) => q.count))
    for (const d of dots.values()) {
      const p = c.place(d)
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.6)
      g.addColorStop(0, 'rgba(255,81,34,' + (0.12 + 0.56 * Math.sqrt(d.count / max)) + ')')
      g.addColorStop(0.57, 'rgba(253,160,23,.16)')
      g.addColorStop(1, 'rgba(255,207,0,0)')
      circle(ctx, p, r * 2.6, g)
    }
  }
  if (view.sight) {
    ctx.save()
    ctx.globalAlpha=view.sightOpacity
    const section=view.sight.map(c.place)
    line(ctx,section,'#eaff943b',r*.76)
    line(ctx,section,'#f4ffa199',Math.max(1,r*.12),[r*.26,r*.55])
    ctx.restore()
  }
  const guide = options.guide || false
  const arrived = decision && event.pass && options.compare === 'arrival'
  const optionList = arrived ? [] : decision ? event.options || [] : basketOptions(observed.players, observed.control, observed.attack)
  if (guide && f.status === 'play' && sport === 'basketball') {
    if (arrived && event.pass.arrivalSpace != null) {
      const a = one(f, event.pass.to),
        b = one(f, event.pass.finalMark)
      if (located(a) && located(b)) {
        const u = c.place(a),
          v = c.place(b)
        line(ctx, [u, v], '#9b331e', 0.16 * r, [0.3 * r, 0.15 * r])
        circle(ctx, u, r * 1.32, '#0000', '#862d19', 0.12 * r)
        badge(
          ctx,
          { x: (u.x + v.x) / 2, y: Math.min(u.y, v.y) - 1.6 * r },
          '간격 ' + event.pass.arrivalSpace.toFixed(1) + 'm',
          r * 0.86,
          '#862d19'
        )
      }
    }
    const combo = options.choice ? optionList.filter((o) => o.id === options.choice) : optionList.slice(0, 2)
    for (const o of combo) {
      const a = c.place(o.from),
        b = c.place(o.to)
      const hue = o.lane != null && o.lane < 0.95 ? '#9b331e' : '#045969'
      arrow(ctx, a, b, hue, r * 0.92, true)
      if (o.foot) {
        const foot = c.place(o.foot)
        line(ctx, [c.place(one(observed, o.blocker) ?? o.from), foot], hue, r * 0.095, [r * 0.24, r * 0.17])
        circle(ctx, foot, 0.17 * r, white, hue, r * 0.11)
      }
      if (combo.length === 1)
        badge(
          ctx,
          { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - r * 0.66 },
          '수비 ' + o.pressure.toFixed(1) + 'm',
          r * 0.86,
          hue
        )
    }
  }
  if (guide && f.status === 'play' && sport === 'tennis') {
    const ctxInfo = tennisContext(observed, side, cfg.match)
    const trail = view.arrival
    if (located(trail?.before) && located(trail.after) && dist(trail.before, trail.after) > 0.55) {
      const from = c.place(trail.before)
      circle(ctx, from, r * 0.44, '#17314477', '#90eefa', r * 0.12)
      arrow(ctx, from, c.place(trail.after), '#90eefa', r * 0.9, true)
    }
    const aim = trail ? trail.target : ctxInfo.recovery
    const current = trail ? trail.returned : ctxInfo.owner
    if (aim && current) {
      const end = c.place(aim)
      line(ctx, [c.place(current), end], '#e3ff87', 0.18 * r, [r * 0.43, r * 0.24])
      circle(ctx, end, r * 0.72, '#c9ff5126', '#e3ff87', 0.12 * r)
      line(
        ctx,
        [
          { x: end.x - r * 0.35, y: end.y },
          { x: end.x + r * 0.35, y: end.y }
        ],
        '#e3ff87',
        0.12 * r
      )
      line(
        ctx,
        [
          { x: end.x, y: end.y - r * 0.35 },
          { x: end.x, y: end.y + r * 0.35 }
        ],
        '#e3ff87',
        0.12 * r
      )
    }
  }
  if (spatial && c.playback && sport === 'tennis' && !decision && f.status === 'play') {
    // A measured floor ray is not a bounce. Only mark a manual landing.
    for (let i = index; i >= 0; i--) {
      const row = history.frames[i]
      if (view.time - row.t > 0.38 || row.t > view.time || (i < index && !connected(row, history.frames[i + 1]))) break
      if (located(row.landing)) {
        const p = c.place(row.landing)
        const radius = Math.max(4, p.k * 0.4)
        circle(ctx, p, radius, '#fff87240', ink, 3)
        circle(ctx, p, radius, null, '#fff872', 1.5)
        break
      }
    }
  }
  const paths = new Map()
  if (options.trails !== false && f.status === 'play') {
    const flowing=options.playing && options.playback && options.smooth!==false && !decision
    const steady=flowing && steadyPlayers(history.frames,sport,sameView)
    for (const q of [...f.players, { id: 'ball' }]) {
      if (focus && focus !== q.id && q.id !== 'ball') continue
      if (flowing && q.id !== 'ball') {
        const path = playerTrail(history.frames, index, view.time, q, focus ? 3.5 : 1.05, sport, steady)
        if (spatial) paths.set(q.id, path)
        ctx.globalAlpha = (focus ? 0.89 : 0.63) * (q.opacity ?? 1)
        paintPlayerTrail(ctx, path, c.place, colors[q.side], (q.id === focus ? 0.265 : 0.14) * r)
        ctx.globalAlpha = 1
        continue
      }
      if (q.estimated) continue
      const isBall = q.id === 'ball'
      if (isBall && measuredTennis) {
        paintMeasuredTennisTrail(ctx, c, view, history.frames)
        continue
      }
      let samples = isBall && view.track
        ? view.track
        : trail(history.frames, index, q.id, isBall ? 0.85 : focus ? 3.5 : 1.05, sport)
      // Do not join the next observed shot to a distant floor-ray projection.
      if (c.playback && isBall && sport === 'tennis' && !f.ball?.aerial) {
        const gap = samples.findLastIndex((p) => !inTennisView(p))
        if (gap >= 0) samples = samples.slice(gap + 1)
      }
      if (spatial && c.playback && isBall && sport === 'tennis' && !f.ball?.aerial &&
          history.record.source === 'demo' && f.ball?.source === 'synthetic') {
        paintTennisTrail(ctx, history, view, c, samples, options.smooth === false, r)
        continue
      }
      let trace
      if (spatial && c.playback && isBall && sport === 'basketball' && !f.ball?.aerial) {
        trace = basketTrail(history, view, c, samples, options.smooth === false)
      } else {
        trace = samples.map(
          spatial && isBall && f.ball?.aerial ? (p) => c.project(p, Math.max(0, p.z ?? 0)) : c.place
        )
      }
      const color = q.id === 'ball' ? (sport === 'tennis' ? '#eaff94' : '#aa4b13') : colors[q.side]
      ctx.globalAlpha = q.id === 'ball' || focus ? 0.89 : 0.63
      const dash = isBall && f.ball?.aerial ? [r * 0.38, r * 0.32] : []
      if (isBall && c.playback && sport === 'basketball' && f.ball && !f.ball.estimated) {
        const stroke = Math.max(1, w * 0.004, r * 0.16)
        line(ctx, trace, '#fff4c8', stroke * 1.95, dash)
        line(ctx, trace, color, stroke, dash)
      } else line(ctx, trace, color, (q.id === focus ? 0.265 : 0.14) * r, dash)
      ctx.globalAlpha = 1
    }
  }
  if (f.status === 'play' && (event?.scene == null || event.scene === f.scene) &&
      event?.path?.length > 1 && event.exchange?.usable !== false && event.verdict !== 'reject') {
    const path = event.pass && decision ? event.path.slice(-2) : event.path
    const points = path.filter(located).map(c.place)
    const edge = sport === 'basketball' ? '#20324d' : '#fffcc0'
    for (let i = 1; i < points.length; i++) arrow(ctx, points[i - 1], points[i], edge, r * 0.94)
    for (const p of points) circle(ctx, p, r * 0.3, edge, white, r * 0.09)
  }
  if (options.design && f.status === 'play') paintTargets(ctx, c, options.design, f, r)
  let ballPoint
  if (spatial) {
    // The normal 3D desk keeps its own projection, labels and picking.
    c.deskMotion = !c.playback && !options.compare && !options.design && !options.place && !decision
    // Rebuild the same stride when paused or seeking with trails hidden.
    if (f.status === 'play' && (options.playing || c.playback || c.deskMotion) &&
        options.smooth !== false && !decision) {
      for (const q of f.players)
        if (!paths.has(q.id)) paths.set(q.id, playerTrail(history.frames, index, view.time, q, 0.32, sport))
    }
    if (f.status === 'play' && options.drawTactics) {
      ctx.save()
      options.drawTactics(ctx, (x, y) => {
        const p = c.place({ x, y })
        return [p.x, p.y]
      }, view.time, {
        court: watching && options.playback,
        tennisReplay: sport === 'tennis' && options.replay && options.playing && options.smooth !== false
      })
      ctx.restore()
    }
    // The commentary ring belongs on the floor, behind the rigs, equipment and ball.
    if (watching && options.playback && !options.replay && options.pointed && f.t <= view.time)
      ringPlayer(canvas, { frame: f, chart: c }, options.pointed)
    const point = arenaPlay(ctx, c, view, paths, history, focus, options.smooth === false) ?? c.rimPoint
    ballPoint = c.ballEdge || point
    if (c.ballEdge) ballDirection(ctx, c, f.ball, measuredTennis)
    else if (point) {
      const size = c.playback
        ? Math.max(5.6, c.width * 0.022, point.k * 0.51)
        : Math.max(c.width * 0.015, point.k * 0.457)
      ballDot(ctx, c, f.ball, size, point, measuredTennis)
    }
  } else if (f.status === 'play') {
    for (const p of courtOrder(f.players))
      if (located(p) && p.id !== focus)
        dot(ctx, c, p, false, f.control === p.id, history.rev.alias.get(p.id), r, f.contact?.id === p.id)
    if (located(selected))
      dot(
        ctx,
        c,
        selected,
        true,
        f.control === selected.id,
        history.rev.alias.get(selected.id),
        r,
        f.contact?.id === selected.id
      )
    const held = one(f, f.contact?.id)
    const ball =
      f.ball?.source === 'synthetic' && held && located(f.ball) && located(held) && dist(f.ball, held) < 0.52
        ? { ...f.ball, x: held.x + 0.51, y: held.y + 0.44 }
        : f.ball
    ballPoint = located(ball) && c.place(ball)
    ballDot(ctx, c, ball, r)
  }
  if (!spatial && sport === 'basketball' && f.attack) {
    const x = c.width * 0.5,
      y = c.oy * 0.5
    const dir = side === 'A' ? f.attack : -f.attack
    arrow(ctx, { x: x - dir * r * 1.8, y }, { x: x + dir * r * 1.8, y }, '#adf378', r * 0.77)
  }
  if (f.status !== 'play') {
    const text = {
      cut: '카메라 재정렬 대기',
      off: '경기 장면 대기',
      ignored: '검토에서 제외한 구간',
      empty: '표본 대기'
    }
    badge(ctx, { x: w * 0.5, y: h * 0.5 }, text[f.status] || '위치 자료 없음', r * 1.2)
  }
  const result = visibleResult(history, view)
  const rimApproach = c.playback && sport === 'basketball' && !decision && ballPoint && !c.ballEdge && !c.rimPoint &&
    f.t <= view.time && !f.ball.estimated && !f.ball.corrected && !f.ball.unstable &&
    Math.hypot(Math.min(f.ball.x, c.w - f.ball.x) - 1.575, f.ball.y - 7.5) < 1.25 &&
    basketballDisplay(history, view, !c.real, options.smooth === false)?.z >= 2.7
  let resultBadge
  if (result || rimApproach) {
    const positive = result?.tag === 'court:made' || result?.tag === 'court:point'
    const text = result ? result.side + ' · ' + result.text : '림 접근 · 결과 미확인'
    const color = !result ? ink : positive ? '#006148' : '#942f21'
    if (options.separateResult) resultBadge = { text, color }
    else {
      const size = Math.max(10, Math.min(w * 0.04, h * 0.068))
      const x = ballPoint?.x < w / 2 ? w : 0
      badge(ctx, { x, y: size * 1.25 }, text, size, color)
    }
  }
  if (options.place) {
    const xy = c.place(options.place)
    circle(ctx, xy, r * 0.72, '#e5fe8877', ink, r * 0.13)
  }
  ctx.restore()
  return { ...view, chart: c, resultBadge }
}

// The commentary's player, on whichever camera has just been drawn.
export function ringPlayer(canvas, { frame, chart: c }, pointed) {
  const p = pointed && one(frame, pointed.id)
  if (!p || p.estimated || p.outside || !(c.screen ? onScreen(p) : located(p))) return
  if (c.playback && (p.corrected || p.unstable || p.occluded || p.obscured)) return
  const at = c.screen ? [16 * p.u, 9 * p.v] : [p.x, p.y]
  const place = (x, y) => {
    const q = c.place(c.screen ? { u: x / 16, v: y / 9 } : { x, y })
    return [q.x, q.y]
  }
  const [x, y] = place(...at)
  if (!(x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height)) return
  // At 108px keep a 1.3px stroke and a four-pixel minimum radius. Allow
  // room for a crowd under the hoop, but keep short net runs visible.
  const unit = canvas.width / 456
  const style = c.playback
    ? { unit: unit * 1.4, size: c.sport === 'tennis' ? 1.45 : 1.2, least: 12 }
    : { unit, size: c.screen ? 0 : 0.95 }
  pointRing(canvas.getContext('2d'), place, at, style)
}

function anchors(ctx, points, active, sz) {
  line(ctx, points.length === 4 ? [...points, points[0]] : points, '#f4ffae', sz * 0.2, [0.52 * sz, 0.36 * sz])
  points.forEach((p, i) => {
    circle(ctx, p, sz * (i === active ? 1.2 : 1), i === active ? '#dbff8a' : ink, white, sz * 0.12)
    ctx.fillStyle = i === active ? ink : white
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '750 ' + sz * 1.3 + 'px sans-serif'
    ctx.fillText(String(i + 1), p.x, p.y + 0.06 * sz)
  })
}
export function renderGuide(canvas, sport, region, next) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const c = chart(sport, canvas.width, canvas.height)
  floor(canvas, c, ctx)
  const [, x, y, u, v] = courtShapes[sport].regions[region]
  ctx.save()
  const corners = [
    { x, y },
    { x: u, y },
    { x: u, y: v },
    { x, y: v }
  ].map(c.place)
  const a = corners[0],
    b = corners[2]
  ctx.fillStyle = '#c6ff834a'
  ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
  anchors(ctx, corners, next, 16)
  ctx.restore()
}
export function renderOriginal(canvas, { frame, focus, dots, zoom, from, show }) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const W = canvas.width,
    H = canvas.height
  const sz = W / 79
  const xy = ([u, v]) => ({ x: u * W, y: v * H })
  ctx.clearRect(0, 0, W, H)
  ctx.save()
  if (dots) anchors(ctx, dots.map(xy), -1, sz)
  if (zoom && from) {
    const [u, v] = zoom
    const p = xy(zoom)
    const w = Math.round(Math.min(H * 0.4, W * 0.22))
    const x = p.x > W / 2 ? 6 : W - 6 - w
    const y = 6,
      r = w / 2
    const step = w / (3.4 * W)
    const a = from.videoWidth || from.width,
      b = from.videoHeight || from.height
    ctx.fillStyle = ink
    ctx.fillRect(x, y, w, w)
    ctx.drawImage(
      from,
      (u - step / 2) * a,
      (v - (step * W) / H / 2) * b,
      step * a,
      ((step * W) / H) * b,
      x,
      y,
      w,
      w
    )
    ctx.strokeStyle = white
    ctx.lineWidth = 2
    ctx.strokeRect(x, y, w, w)
    for (const offset of [-1, 1]) {
      line(
        ctx,
        [
          { x: x + r + offset * 5, y: y + r },
          { x: x + r + offset * r * 0.55, y: y + r }
        ],
        '#e5ff77',
        2
      )
      line(
        ctx,
        [
          { x: x + r, y: y + r + offset * 5 },
          { x: x + r, y: y + r + offset * r * 0.55 }
        ],
        '#e5ff77',
        2
      )
    }
    circle(ctx, p, sz * 0.46, null, '#d4fb73', 2)
  }
  if (show && frame) {
    for (const p of courtOrder(frame.players))
      if (Number.isFinite(p.u)) {
        const ghost = p.imageEstimated ?? p.estimated
        if (ghost) {
          ctx.save()
          ctx.globalAlpha = .83 * (p.opacity ?? 1)
          ctx.setLineDash([sz*.42,sz*.28])
        }
        const clr = colors[p.side]
        const bright = !ghost && (p.id === focus || p.id === frame.contact?.id)
        const x = W * p.u,
          y = H * p.v,
          left = x - W * p.w * 0.5,
          top = y - H * p.h
        ctx.lineWidth = bright ? sz * 0.24 : sz * 0.12
        ctx.strokeStyle = bright ? (p.id === focus ? '#ffffff' : '#82ebff') : pale[p.side]
        ctx.strokeRect(left, top, p.w * W, p.h * H)
        circle(ctx, { x, y }, sz * 0.22, clr, white, 1.5)
        badge(ctx, { x, y: Math.max(sz, top - 0.78 * sz) }, p.id, sz, clr)
        if (ghost) ctx.restore()
      }
    if (Number.isFinite(frame.ball?.u)) {
      const ball = frame.ball
      const at = xy([ball.u, ball.v]),
        radius = Math.max(sz * 0.7, 0.7 * ball.w * W)
      ctx.save()
      if (ball.imageEstimated ?? ball.estimated) {
        ctx.globalAlpha = .8 * (ball.opacity ?? 1)
        ctx.setLineDash([.65*sz,.31*sz])
      }
      circle(ctx, at, radius, null, '#032636', sz * 0.36)
      circle(ctx, at, radius, null, '#fff477', sz * 0.19)
      ctx.restore()
    }
  }
  ctx.restore()
}
