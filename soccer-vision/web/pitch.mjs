import { finishReader } from './finish.mjs'
import {
  stadiumCamera,
  paintStadium,
  playerRig,
  ballMarker,
  playerLabel,
  markTactics,
  tacticalLabels
} from './stadium.mjs'
import { broadcastCamera, paintGrass, footballer, football } from './real.mjs'
import { visibleRoster } from '../../web/watch-motion.mjs'
import { pointRing, drawWatchMap, mapFlow } from '../../web/watch-map.mjs'
import { sample, atPlayhead, frameIndex, sideOf, playerOf, sideColor, kitColors } from './match.mjs'
import { reviewedFrame } from './ball.mjs'
import { playerMotions, fieldMotion, motionBreak, pictureMotion, compatibleBoxes, pitchView } from './motion.mjs'
import { drawJoints } from './pose.mjs'

export function transform(width, height, tilt = true, centre = null) {
  if (tilt && centre) {
    const scale = Math.min(width / 32, height / 18)
    // A raised touchline camera follows an actual ground point. Keep even
    // the far edge of the field in front of the camera plane.
    return (x, y, z = 0) => {
      const d = y - centre[1]
      const k = (scale * 96) / (96 - 0.8 * d - 0.6 * z)
      return [width / 2 + (x - centre[0]) * k, height * 0.52 + (0.6 * d - 0.8 * z) * k, k]
    }
  }
  const angle = tilt ? 0.6 : 0
  const c = Math.cos(angle),
    s = Math.sin(angle),
    distance = 165
  const front = distance / (distance - 34 * s)
  const back = distance / (distance + 34 * s)
  const k = Math.min(width / (117 * front), height / ((76 * c * (back + front)) / 2))
  const cy = height * 0.5 - 17 * c * k * (front - back)
  return (x, y, z = 0) => {
    const d = y - 34
    const size = (k * distance) / (distance - s * d - z * c)
    return [width * 0.5 + (x - 52.5) * size, cy + (d * c - z * s) * size, size]
  }
}
function context(canvas, viewport) {
  const w = viewport?.width ?? canvas.clientWidth,
    h = viewport?.height ?? canvas.clientHeight
  const ratio = viewport?.ratio ?? Math.min(2, globalThis.devicePixelRatio || 1)
  const cw = Math.round(w * ratio),
    ch = Math.round(h * ratio)
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw
    canvas.height = ch
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return [null, 0, 0]
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return [ctx, w, h]
}
function path(ctx, xy, stroke, fill, thickness = 1) {
  if (!xy.length) return
  ctx.beginPath()
  ctx.moveTo(xy[0][0], xy[0][1])
  for (const q of xy.slice(1)) ctx.lineTo(q[0], q[1])
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill()
  }
  if (stroke) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = thickness
    ctx.stroke()
  }
}
function dot(c, x, y, r, fill, edge, width = 1) {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (edge) {
    c.lineWidth = width
    c.strokeStyle = edge
    c.stroke()
  }
}

// Visual interpolation is limited to the same track between adjacent measurements.
// Inference, possession and event exports always use the original sampled coordinates.
export function interpolate(r, ed, t) {
  const f = sample(r, ed, t)
  if (!f || f.state !== 'play') return f
  if (motionBreak(ed, r.settings, f.t, t)) return { t, state: 'skip', scene: f.scene, p: [], b: [], owner: null }
  const next = reviewedFrame(r.frames[frameIndex(r.frames, t) + 1], ed)
  if (
    !next ||
    next.scene !== f.scene ||
    next.period !== f.period ||
    next.state !== 'play' ||
    motionBreak(ed, r.settings, f.t, next.t) ||
    next.t - f.t > 1.2 / r.fps
  )
    return f
  const amt = Math.max(0, Math.min(1, (t - f.t) / (next.t - f.t)))
  const blend = (a, b, i) => a[i] + amt * (b[i] - a[i])
  const index = new Map(next.p.map((p) => [p[0], p]))
  const players = f.p.map((p) => {
    const other = index.get(p[0])
    if (!other || !compatibleBoxes(p, other, next.t - f.t, r.info.sampleWidth)) return p
    return p.map((v, i) => (i < 3 || i >= other.length ? v : blend(p, other, i)))
  })
  let ball = f.b
  if (
    ball.length &&
    ball.length === next.b.length &&
    !f.ballReviewed &&
    !next.ballReviewed &&
    Math.hypot(ball[0] - next.b[0], ball[1] - next.b[1]) < r.info.sampleWidth * 0.16
  ) {
    ball = f.b.map((v, i) => ([0, 1, 4, 5].includes(i) && i < next.b.length ? blend(f.b, next.b, i) : v))
  }
  const posts =
    f.posts && next.posts && f.posts[5] === next.posts[5]
      ? f.posts.map((val, i) => blend(f.posts, next.posts, i))
      : f.posts
  const corner =
    f.corner && next.corner && f.corner[3] === next.corner[3]
      ? f.corner.map((v, i) => blend(f.corner, next.corner, i))
      : f.corner
  let joints = f.joints
  if (joints && next.joints && f.pose === next.pose && amt > 0) {
    const targets = new Map(next.joints.map((row) => [row[0], row]))
    joints = joints.map((row) => {
      const other = targets.get(row[0])
      if (!other) return row
      return row.map((v, i) => {
        const score = i + ((3 - (i % 3)) % 3)
        if (
          i % 3 === 0 ||
          row[score] < 20 ||
          other[score] < 20 ||
          Math.abs(other[i] - v) > r.info.sampleWidth * 0.18
        )
          return v
        return blend(row, other, i)
      })
    })
  }
  return { ...f, p: players, b: ball, posts, corner, joints }
}
// At a fast kick the smoother can discard the entire segment. Keep the
// current confirmed point alone, never the line across the jump.
function observedBall(board, frame, ed) {
  if (!board?.measured || board.time !== frame.t) return null
  return confirmedPoint(board.ball, board.size, frame, ed)
}

function confirmedPoint(point, size, frame, ed) {
  if (!Array.isArray(point) || point.length !== 2 ||
      frame.ballReviewed || ed.balls?.[frame.t] || !(frame.b[2] >= .2) ||
      !['expert', 'zoom'].includes(frame.b[3])) return null
  return point.every((v, i) => v === frame.b[4 + i] && v >= 0 && v <= size?.[i]) ? point : null
}

// Only miniClock can put the display behind the received board. Match its
// contiguous observations back to the record, without drawing the trail.
function watchBall(record, ed, current, board, t, receivedAt) {
  if (!board || current.broadcastWipe || (board.period != null && board.period !== current.period) ||
      motionBreak(ed, record.settings, current.t, t)) return null
  if (board.time === current.t) return observedBall(board, current, ed)
  if (!(t < board.time && board.time <= receivedAt && receivedAt - t <= .26) ||
      motionBreak(ed, record.settings, current.t, receivedAt)) return null
  if (!Array.isArray(board.trail)) return null
  const end = frameIndex(record.frames, receivedAt)
  const latest = record.frames[end]
  if (!latest || receivedAt - latest.t > 1.2 / record.fps || !observedBall(board, latest, ed)) return null
  for (let i = end; i >= 0; i--) {
    const f = record.frames[i]
    if (f.state !== 'play' || f.broadcastWipe || !f.map || f.scene !== current.scene || f.period !== current.period ||
        f.calibrated !== current.calibrated || (i < end && record.frames[i + 1].t - f.t > 1.38 / record.fps)) return null
    const ball = board.trail.at(i - end - 1)
    if (!confirmedPoint(ball, board.size, f, ed)) return null
    if (f.t === current.t) return ball
  }
  return null
}

// Drive the live inset from the same media-time motion as the large pitch.
// This board is thrown away at the next paint. Commentary, annotations and
// replay of an explanation always read their own observed snapshot.
export function liveSoccerMap(r, ed, t, cue) {
  const board = cue?.board
  if (!board || cue.obscured || !Number.isFinite(t) || t < board.time || t - board.time > 1.21 / r.fps) return null
  const frame = sample(r, ed, t)
  if (
    !frame ||
    frame.state !== 'play' ||
    frame.t !== board.time ||
    frame.scene !== cue.scene ||
    frame.period !== cue.period ||
    (board.period != null && frame.period !== board.period) ||
    motionBreak(ed, r.settings, frame.t, t)
  )
    return null
  const screen = !!board.screen
  const motion = screen ? null : fieldMotion(r, ed, t)
  if (!screen && !motion) return null
  const image = screen ? pictureMotion(r, ed, t, interpolate(r, ed, t)) : null
  const factor = 16 / r.info.sampleWidth
  const xy = (p) => [((p[3] + p[5]) * factor) / 2, p[6] * factor]
  const visible = new Map(board.players.map((p) => [p.id, p]))
  const moved = new Map(),
    extra = []
  const place = (p, point, estimated, opacity, brief = false) => {
    const [id, raw, role] = p
    const side = sideOf(ed, raw, id)
    const current = visible.get(id)
    if (current) {
      if (current.unstable || (current.side !== side && side !== '?')) return
      moved.set(id, { ...current, xy: point, estimated, opacity })
      return
    }
    if (
      !estimated ||
      brief ||
      opacity < 0.08 ||
      !['H', 'A'].includes(side) ||
      (role !== 'player' && (screen || role !== 'keeper'))
    )
      return
    extra.push({ id, side, xy: point, estimated: true, opacity })
  }
  let ball,
    ballEstimated,
    ballOpacity,
    trail = []
  if (image) {
    for (const p of image.p) {
      const opacity = image.fading.get(p[0])
      place(p, xy(p), opacity != null, opacity)
    }
    ballEstimated = !!image.ballAlpha
    ballOpacity = image.ballAlpha
    ball = (board.ball || ballEstimated) && image.b.length ? [image.b[0] * factor, image.b[1] * factor] : null
  } else {
    for (const body of motion.bodies.values())
      place(body.point, [body.x, body.y], body.bridged, body.alpha, body.brief)
    const q = motion.ball
    ballEstimated = !!(q?.held || q?.bridged)
    ballOpacity = q?.alpha
    ball = board.ball || ballEstimated ? (q?.point ?? null) : null
    if (!q) ball = observedBall(board, frame, ed)
    // A bridge may fade a dot, but must not look like an observed flight.
    if (ball && q) trail = q.trace.slice(q.trace.findLastIndex(part => part.inferred) + 1).flatMap(part => part.path)
  }
  const people = board.players.map((p) => moved.get(p.id) ?? p)
  const players = visibleRoster([...people, ...extra], board.players, screen ? 10 : 11)
  return {
    ...board,
    observedBoard: board,
    time: t,
    players,
    ball,
    trail,
    ballEstimated,
    ballOpacity,
    measured: !!ball && !ballEstimated && board.measured,
    estimated: ballEstimated || players.some((p) => p.estimated)
  }
}

function trails(r, ed, t, ground) {
  const i = frameIndex(r.frames, t),
    xy = []
  const current = r.frames[i]
  if (!current) return xy
  let prev = null
  for (let n = i; n >= 0 && t - r.frames[n].t < 1.15; n--) {
    const f = reviewedFrame(r.frames[n], ed)
    if (
      !f.b.length ||
      f.state !== 'play' ||
      f.scene !== current.scene ||
      f.period !== current.period ||
      motionBreak(ed, r.settings, f.t, n === i ? t : r.frames[n + 1].t) ||
      (n < i && r.frames[n + 1].t - f.t > 1.35 / r.fps) ||
      (ground && (!f.map || f.b.length !== 6 || f.b[3] === 'air'))
    )
      break
    const pt = ground ? f.b.slice(4, 6) : f.b.slice(0, 2)
    if (prev && Math.hypot(prev[0] - pt[0], prev[1] - pt[1]) > (ground ? 12 : r.info.sampleWidth * 0.16)) break
    xy.push(pt)
    prev = pt
  }
  return xy
}
// A team overview uses the same ground coordinates as the replay. Segments
// describe individual hand-offs, never a continuous path between two plays.
export function drawPatternMap(canvas, cards, active) {
  const [c, w, h] = context(canvas, { width: 585, height: 380, ratio: 2 })
  if (!c) return
  const project = transform(w, h, false)
  project.key = 'pattern-map'
  paintStadium(canvas, c, project, w, h, false)
  c.save()
  c.fillStyle = '#092f35a6'
  c.fillRect(0, 0, w, h)
  c.setLineDash([6, 6])
  for (const y of [68 / 3, (68 * 2) / 3]) path(c, [project(0, y), project(105, y)], '#ffffff8c', null, 1.5)
  c.setLineDash([])
  c.lineCap = 'round'
  c.lineJoin = 'round'
  function mark(card, on) {
    const under = on ? '#092026' : '#073137a6'
    const color = on ? '#faff72' : '#81e9e8bd'
    for (const f of card.flows) {
      const a = project(...f.a),
        b = project(...f.b)
      const theta = Math.atan2(b[1] - a[1], b[0] - a[0])
      const size = Math.min(on ? 10 : 6, Math.hypot(b[1] - a[1], b[0] - a[0]) * 0.66)
      const tip = (sign) => [
        b[0] - size * Math.cos(theta + sign * 0.51),
        b[1] - size * Math.sin(theta + sign * 0.51)
      ]
      const line = [a, b, tip(-1), b, tip(1)]
      path(c, line, under, null, on ? 7 : 4)
      const ink = f.pass ? color : on ? '#ffb661' : '#ffb661ab'
      path(c, line, ink, null, on ? 3.6 : 1.9)
      dot(c, a[0], a[1], on ? 4.4 : 2.4, ink, under, 1.4)
    }
    const origin = card.shotOrigin || card.wall?.ball
    if (origin) {
      const [x, y] = project(...origin)
      dot(c, x, y, on ? 8 : 4, on ? '#fcfffc' : '#ffffffbb', under, 2)
      if (on) dot(c, x, y, 12, null, color, 2)
    }
  }
  for (const card of cards) if (card !== active) mark(card, false)
  if (active) mark(active, true)
  c.restore()
}

export function focusPoint(frame, selected) {
  if (!frame?.map || frame.state !== 'play') return null
  const tracked = (id) => frame.p.find((p) => p[0] === id && p.length === 9)?.slice(7)
  return tracked(selected) || (frame.b.length === 6 ? frame.b.slice(4) : null) || tracked(frame.owner) || null
}

// Follow an observed target with a damped camera. Reset on seek, changing
// camera controls, a shot boundary or an interruption. No clock runs at rest.
const cameras = new WeakMap()
function projection(canvas, r, ed, frame, t, w, h, opts, layer, focus, recent) {
  const old = cameras.get(canvas)
  const key = [w, h, opts.tilt, opts.follow, opts.real, opts.fit, opts.yaw, opts.elevation, opts.zoomFactor, !!opts.watchTilt].join('/')
  const dt = old ? t - old.t : 0
  const moving =
    opts.smooth &&
    opts.animate &&
    old?.key === key &&
    old.r === r &&
    old.scene === frame?.scene &&
    old.period === frame?.period &&
    frame?.state === 'play' &&
    dt >= 0 &&
    dt < 0.26 &&
    !motionBreak(ed, r.settings, old.t, t)
  // A temporary calibration loss may show the most recent measurement.
  // Hold its camera without rewinding the presentation clock, or its next
  // tick would look like a seek and jump directly into a close-up.
  if (recent && moving) {
    cameras.set(canvas, { ...old, t, start: old.start + dt, lock: old.lock + dt, slots: null })
    return old.visible
  }
  const lock = focus ? t : moving ? old.lock : -Infinity
  if (moving && old.focus && opts.follow && opts.tilt) {
    if (!focus && t - lock < 0.6) focus = old.focus
    else if (focus) {
      const delta = Math.hypot(focus[0] - old.focus[0], focus[1] - old.focus[1])
      const factor = Math.min(1 - Math.exp(-dt / 0.135), (32 * dt) / Math.max(0.001, delta))
      focus = focus.map((n, i) => old.focus[i] + factor * (n - old.focus[i]))
    }
  }
  // A short detector gap should not start a zoom-out. Retain only the
  // framing, never the ink, and never cross a cut or a seek.
  const observed = opts.route?.length >= 2
  const routeAt = observed ? t : moving ? old.routeAt : -Infinity
  const route = observed ? opts.route : moving && t - routeAt < 0.46 ? old.route : null
  const half = route ? null : opts.half
  let previous = moving ? old.destination.framing : null
  // A newly observed distant target may already be outside the old crop.
  // In that case return to the field immediately instead of losing it
  // while the spring catches up.
  if (moving && old.cropped && !half && !route && opts.watchTilt) {
    const outside = (x, y) => {
      const [u] = old.visible(x, y)
      return u < 10 || u > w - 10
    }
    const { b, p } = opts.watchTilt
    if ((b.length === 6 && outside(b[4], b[5])) || p.some(q => q.length === 9 && outside(q[7], q[8])))
      previous = null
  }
  const destination =
    opts.real
      ? broadcastCamera(w, h, focus, moving ? old.destination.framing : null, dt, route)
      : opts.tilt && !focus
      ? stadiumCamera(
          w,
          h,
          opts.fit === false ? [] : route ?? layer?.highlights ?? half ?? [],
          opts.yaw,
          opts.elevation,
          opts.zoomFactor,
          previous,
          dt
        )
      : transform(w, h, opts.tilt, focus)
  const mode = focus ? 'focus' : 'field'
  const change = moving && opts.tilt && mode !== old.mode
  // When the ball returns halfway through a zoom-out, start from the
  // actual last projection, including any previous blend still on screen.
  const from = change ? old.visible : moving && old.from
  const start = change ? old.t : moving ? old.start : t
  const u = Math.min(1, (t - start) / 0.88)
  const blend = from && u < 1
  const slots = opts.smooth ? { previous: moving ? old.slots?.current : null, current: new Map() } : null
  cameras.set(canvas, {
    r,
    key,
    scene: frame?.state === 'play' ? frame.scene : null,
    period: frame?.period,
    t,
    mode,
    focus,
    lock,
    routeAt,
    route,
    cropped: !!half || (moving && old.cropped && !route && !destination.framing?.steady),
    destination,
    visible: blend ? camera : destination,
    start,
    from: blend ? from : null,
    slots
  })
  if (!blend) return destination
  const amount = u * u * (3 - 2 * u)
  function camera(x, y, z = 0) {
    const a = from(x, y, z),
      b = destination(x, y, z)
    return b.map((v, i) => (i >= a.length ? v : a[i] + (v - a[i]) * amount))
  }
  const [x, y] = from.right ?? [1, 0],
    [a, b] = destination.right ?? [1, 0]
  camera.right = [x + (a - x) * amount, y + (b - y) * amount]
  return camera
}

function alignLayer(layer, motion) {
  if (!layer || !motion) return layer
  const xy = (id, original) => {
    const p = motion.bodies.get(id)
    return p ? [p.x, p.y] : original
  }
  // A single proximity hit while the ball passes another player should
  // not flash their name or a six-metre circle over a confirmed exchange.
  const id = layer.pressure?.id
  const sustained = motion.bodies.get(id)?.ownerWeight > 0
  const featured = layer.highlights?.length && layer.people?.includes(id)
  const pressure = featured || sustained ? layer.pressure : null
  const wall = layer.wall
  return {
    ...layer,
    people: layer.highlights?.length || sustained ? layer.people : [],
    defenders: pressure || layer.press ? layer.defenders : [],
    wall: wall && { ...wall, points: wall.members.map((id, i) => xy(id, wall.points[i])) },
    pressure: pressure && {
      ...pressure,
      point: xy(pressure.id, pressure.point),
      rivals: pressure.rivals.map((p) => ({ ...p, point: xy(p.id, p.point) }))
    }
  }
}

function shirt(colors, ed, p, body) {
  const swatch = (role, raw) => {
    const side = sideOf(ed, raw, p[0])
    return role === 'ref' ? '#283034' : role === 'keeper' && side === '?' ? '#f68655' : sideColor(colors, side)
  }
  if (!body || body.kits.length < 2) return swatch(p[2], p[1])
  const rgb = [0, 0, 0]
  let total = 0
  for (const kit of body.kits) {
    const hex = swatch(kit.role, kit.side)
    total += kit.weight
    for (let j = 0; j < 3; j++) rgb[j] += parseInt(hex.slice(1 + 2 * j, 3 + 2 * j), 16) * kit.weight
  }
  return (
    '#' +
    rgb
      .map((x) =>
        Math.round(x / total)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}

// A camera-space view deliberately has no touchlines, goal, distances or
// tactical arrows. When calibration drops, a pixel is still a pixel.
function screenBoard(ctx, w, h, r, ed, t, f, opts) {
  const sw = r.info.sampleWidth, sh = r.info.sampleHeight
  const k = Math.min((w - 18) / sw, (h - 16) / sh)
  if (!(k > 0)) return []
  const left = (w - k * sw) / 2, top = (h - k * sh) / 2
  const xy = (x, y) => [left + x * k, top + y * k]
  const targets = [], colors = kitColors(r, ed, t)
  ctx.save()
  ctx.fillStyle = '#091d22'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#12343b'
  ctx.fillRect(left, top, sw*k, sh*k)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  for (let i = 1; i < 8; i++)
    path(ctx, [xy(sw*i/8,0), xy(sw*i/8,sh)], '#80bfcb19')
  for (let i = 1; i < 5; i++)
    path(ctx, [xy(0,sh*i/5), xy(sw,sh*i/5)], '#80bfcb19')
  for (const x of [left, w-left]) for (const y of [top, h-top])
    path(ctx, [[x + (x === left ? 10 : -10),y],[x,y],[x,y + (y === top ? 10 : -10)]], '#7ab9c5a8', null, 1.35)

  const display = opts.smooth && opts.animate ? pictureMotion(r, ed, t, f) : f
  if (opts.people !== false) for (const p of display.p) {
    const [id, raw, role] = p
    const side = sideOf(ed,raw,id)
    const color = role === 'ref' ? '#c6d2d9' : sideColor(colors,side)
    const [x,y] = xy((p[3]+p[5])/2,p[6])
    const radius = Math.max(3.3, Math.min(8.5, k * (p[6]-p[4]) * .16))
    const estimated = display.fading?.get(id)
    if (estimated) ctx.globalAlpha = estimated
    if (id === opts.selected || id === f.owner)
      dot(ctx,x,y,radius+3,null,'#edff75',1.5)
    dot(ctx,x,y,radius+1,'#041313bb')
    dot(ctx,x,y,radius,color,'#eaf4f1',1.2)
    if (!estimated) targets.push({idx:id,x,y,side:raw,screen:true})
    ctx.globalAlpha = 1
  }
  if (opts.ball !== false && display.b.length) {
    const [x,y] = xy(display.b[0],display.b[1])
    const line = trails(r,ed,t,false).map(([u,v]) => xy(u,v))
    path(ctx,line,'#f2ff8f93',null,1.7)
    ctx.globalAlpha = display.ballAlpha ?? 1
    dot(ctx,x,y,7.5,null,'#eaff7999',1.5)
    dot(ctx,x,y,4,'#f4ff84','#0b171e',1.6)
  }
  ctx.restore()
  return targets
}

// A sparse picture can fail the two-team test for commentary and still
// contain useful detections. Keep them in image space, without possession.
export function sparsePicture(record, ed, frame) {
  const { sampleWidth: w, sampleHeight: h } = record.info
  if (!(w >= 96 && h >= 96) || record.projection?.method === 'coordinates') return
  const k = 16 / w
  const players = []
  for (const [id, raw, role, x, y, right, bottom] of frame.p) {
    const height = bottom - y, width = right - x
    if (!['player', 'keeper'].includes(role) || !(x >= 0 && y > 0 && right <= w && bottom < h &&
        height >= Math.max(9, .023 * h) && height < .32 * h && width > .11 * height && width < 1.8 * height)) continue
    const mid = (x + right) / 2
    players.push({ id, side: sideOf(ed, raw, id), xy: [mid * k, bottom * k],
      spot: [mid / w, y / h], spotWidth: width / w, spotHeight: height / h })
  }
  const [x, y, score, kind] = frame.b
  const ball = !frame.ballReviewed && x >= 0 && x < w && y >= 0 && y < h && score >= .2 &&
    !['air','flow','manual','coordinates'].includes(kind) ? [x * k, y * k] : null
  if (!players.length && !ball) return
  return { time: frame.t, screen: true, size: [16, h * k], aspect: w / h, players, ball }
}

// Only move a box observed at both ends of this exact interval. Keep the
// ball and the history at their measured samples, with no inferred touches.
function sparseMotion(record, ed, t, frame, board, until) {
  const next = record.frames[frameIndex(record.frames, t) + 1]
  if (!(t > frame.t && next?.t <= until && next.t > t)) return board
  const target = sparsePicture(record, ed, next)
  if (!target) return board
  const dt = next.t - frame.t, u = (t - frame.t) / dt
  const players = board.players.map(player => {
    const { id } = player
    if (id == null) return player
    const a = frame.p.filter(p => p[0] === id), b = next.p.filter(p => p[0] === id)
    const q = target.players.find(p => p.id === id)
    if (!q || q.side !== player.side || a.length !== 1 || b.length !== 1 || a[0][2] !== b[0][2] ||
        !compatibleBoxes(a[0], b[0], dt, record.info.sampleWidth)) return player
    return { ...player, xy: player.xy.map((v, i) => v + (q.xy[i] - v) * u) }
  })
  return { ...board, players }
}

function sparseMap(canvas, record, ed, t, frame, cue) {
  // Animation timestamps can round just below an exact observation.
  if (cue?.sparseUntil && frame.t > t && frame.t - t < 1e-9) t = frame.t
  if (cue?.board || cue?.obscured || cue?.wait !== '경기장 기준점 부족' ||
      frame.scene !== cue.scene || frame.period !== cue.period || frame.t > t ||
      motionBreak(ed, record.settings, frame.t, t)) return null
  const board = sparsePicture(record, ed, frame)
  if (!board) return null
  const rows = [board]
  for (let i = frameIndex(record.frames, t) - 1; i >= 0; i--) {
    const f = record.frames[i], end = rows[0].time
    if (f.state !== 'play' || f.map || f.scene !== frame.scene || f.period !== frame.period ||
        frame.t - f.t > 1.15 || end - f.t > 1.38 / record.fps || motionBreak(ed, record.settings, f.t, end)) break
    const previous = sparsePicture(record, ed, reviewedFrame(f, ed))
    if (!previous) break
    rows.unshift(previous)
  }
  const advance = mapFlow()
  let flow
  for (const row of rows) flow = advance({...cue, t:row.time, board:row})
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.save()
  ctx.setTransform(1,0,0,1,0,0)
  const shown = cue.sparseUntil > t ? sparseMotion(record, ed, t, frame, board, cue.sparseUntil) : board
  drawWatchMap(canvas, {sport:cue.sport, sides:cue.sides, t, board:shown}, {flow})
  ctx.restore()
  if (canvas.dataset) canvas.dataset.imageSpace = 'true'
  return '화면 위치 · 2D · 거리 미측정'
}

const watchRuns = new WeakMap()

const watchFinishes = new WeakMap()

// Keep both touchlines and leave room to run out of the box. Three votes
// in four consecutive samples tolerate a single thin detection. A player
// or ball beyond the buffer vetoes the crop even in a thin sample.
const leftHalf = [[0, 0], [52.5, 68]]
const rightHalf = [[52.5, 0], [105, 68]]
function crowdedHalf(r, ed, t) {
  const i = frameIndex(r.frames, t)
  const current = r.frames[i]
  let left = 0, right = 0, min = Infinity, max = -Infinity
  for (let j = i; j >= 0 && j > i - 4; j--) {
    const f = r.frames[j]
    const end = j === i ? t : r.frames[j + 1].t
    if (!f.map || f.state !== 'play' || f.broadcastWipe || f.scene !== current.scene ||
        f.period !== current.period || f.calibrated !== current.calibrated ||
        end - f.t > 1.38 / r.fps || motionBreak(ed, r.settings, f.t, end)) break
    const { b, p } = reviewedFrame(f, ed)
    if (b.length === 6 && b[3] !== 'air') {
      min = Math.min(min, b[4])
      max = Math.max(max, b[4])
    }
    let nearLeft = 0, nearRight = 0
    for (const q of p) {
      if (q.length !== 9) continue
      const x = q[7], y = q[8]
      min = Math.min(min, x)
      max = Math.max(max, x)
      // Penalty area plus the arc, excluding officials.
      if (q[2] === 'ref' || Math.abs(y - 34) > 21) continue
      if (x >= 0 && x <= 26) nearLeft++
      if (x <= 105 && x >= 79) nearRight++
    }
    if (max > 45 && min < 60) break
    if (nearLeft >= 6) left++
    if (nearRight >= 6) right++
    if (left >= 3 && max <= 45) return leftHalf
    if (right >= 3 && min >= 60) return rightHalf
  }
  return null
}

// Fullscreen owns a second camera. Never drive the analysis camera or seek the video.
export function watchPitch(canvas, record, edits, mode, {
  t, receivedAt, verified, checking, smooth, cue, pointed, drawTactics, replay, playing, reduced
}) {
  const prior = watchRuns.get(canvas)
  watchRuns.delete(canvas)
  if (!record) return null
  const ed = atPlayhead(edits, t)
  if (canvas.dataset) delete canvas.dataset.imageSpace
  const current = sample(record, ed, t)
  function reset() {
    cameras.delete(canvas)
    return null
  }
  if (current?.state !== 'play' || (mode === 'real' && cue?.board?.screen)) return reset()
  if (!current.map) {
    reset()
    return sparseMap(canvas, record, ed, t, current, cue)
  }
  const frame = interpolate(record, ed, t)
  if (frame?.state !== 'play') return reset()
  const view = pitchView(record, ed, t, frame, smooth)
  if (view.mode === 'screen' || (cue?.leadIn && view.mode === 'recent')) return reset()
  const live = !cue?.board?.screen && !cue?.obscured && !cue?.gapped && !cue?.delayed && !cue?.leadIn &&
    !((cue?.soft || cue?.wait) && !cue.board) &&
    (cue?.scene == null || (cue.scene === current.scene && cue.period === current.period))
  // A stored partial match can also have complete=false. Only an append
  // near the received playhead can start a correction in fieldMotion.
  const maxLag = verified ? .68 : .6
  let runs
  if ((live || (checking && verified)) && smooth && playing !== false && !reduced && !replay && view.mode === 'field' &&
      (mode === 'tilt' || mode === 'follow' || mode === 'real') && record.complete === false &&
      receivedAt >= t && receivedAt - t <= maxLag && Math.abs(record.frames.at(-1).t - receivedAt) <= maxLag) {
    runs = prior && prior.mode === mode && prior.record === record && prior.edits === edits &&
      prior.token === cue?.matchToken && receivedAt >= prior.receivedAt && receivedAt - prior.receivedAt <= maxLag
      ? prior : { mode, record, edits, token: cue?.matchToken, lens: {} }
    // A saved partial record can reach the same playhead without ever growing.
    if (runs.last && record.frames.length > runs.last.count && record.frames[runs.last.count - 1] === runs.last.tail)
      runs.lens.growing = true
    runs.receivedAt = receivedAt
    watchRuns.set(canvas, runs)
  }
  let finish
  if (!checking && !replay && !cue?.board?.screen && !cue?.delayed && !cue?.gapped && !cue?.obscured && view.mode === 'field' &&
      (cue?.scene == null || (cue.scene === current.scene && cue.period === current.period))) {
    if (!watchFinishes.has(canvas)) watchFinishes.set(canvas, finishReader())
    finish = watchFinishes.get(canvas)(record, edits, t)
  }
  drawPitch(canvas, record, ed, t, frame, {
    finish,
    replayAnchors: replay && live ? drawTactics?.anchors : undefined,
    suppressActions: !live || checking,
    reduced,
    runs,
    checking,
    measuredBall: live && !checking && (mode === 'real' || mode === 'tilt')
      ? watchBall(record, ed, current, cue?.board, t, receivedAt) : null,
    view,
    people: true,
    ball: true,
    pose: true,
    tilt: mode !== 'flat',
    watchTilt: mode === 'tilt' ? current : null,
    half: mode === 'tilt' && !cue?.board?.screen && !checking && !drawTactics?.anchors && view.mode === 'field'
      ? crowdedHalf(record, ed, t) : null,
    follow: mode === 'follow',
    real: mode === 'real',
    route: live && (mode === 'tilt' || mode === 'real')
      ? drawTactics?.anchors?.filter(p => Number.isFinite(p?.[0]) && Number.isFinite(p[1]) &&
          p[0] >= 0 && p[0] <= 105 && p[1] >= 0 && p[1] <= 68)
      : null,
    drawTactics: mode !== 'flat' && live ? drawTactics : null,
    animate: smooth,
    smooth,
    pointed: pointed?.id,
    viewport: { width: 342, height: 222, ratio: 2 }
  })
  return finish?.label ?? (view.mode === 'recent' ? '직전 선수 위치' : '선수·공 위치 추정')
}

// A short run entirely behind the advertising boards can still have a stable
// ID. Look for contact with play on either side of the current media time.
function pitchAlpha(r, ed, t, frame, p, opts) {
  const [id, , role, , , , , x, y] = p
  const end = Math.max(-x, x - 105)
  const side = Math.max(-y, y - 68)
  if (Math.max(end, side) <= 1.5 || id === opts.selected || id === opts.pointed ||
      id === frame.owner || role === 'keeper' || (role === 'ref' && Math.min(end, side) <= 0) ||
      (end > 0 && end <= 2.5 && Math.abs(y - 34) <= 4.5)) return 1

  const nearBall = (f, q) => f.b?.length === 6 && f.b[3] !== 'air' &&
    Math.hypot(f.b[4] - q[7], f.b[5] - q[8]) <= 3
  if (nearBall(frame, p)) return 1
  const index = frameIndex(r.frames, t)
  const dt = 1 / (r.fps || 10)
  let alpha = 0
  for (const direction of [-1, 1]) {
    let last = p, seen = t, sightings = 0
    for (let i = index; r.frames[i]; i += direction) {
      const f = r.frames[i]
      const age = Math.abs(f.t - t)
      const gap = Math.abs(f.t - seen)
      if (age > 1.6 || gap > Math.max(0.55, 1.2 * dt) || !f.map || f.state !== 'play' ||
          f.scene !== frame.scene || f.period !== frame.period) break
      if (i !== index) {
        const prev = r.frames[i - direction].t
        if (Math.abs(f.t - prev) > 1.38 * dt ||
            motionBreak(ed, r.settings, Math.min(prev, f.t), Math.max(prev, f.t))) break
      }
      const q = f.p.find(row => row[0] === id && row.length === 9)
      if (!q) continue
      if (Math.hypot(last[7] - q[7], last[8] - q[8]) > 1.65 + 12 * gap ||
          (last[1] !== q[1] && last[1] !== '?' && q[1] !== '?')) break
      last = q
      seen = f.t
      // A runner can cover several metres along the touchline without
      // crossing it, even while the ball is out of shot.
      sightings++
      if ((sightings >= 3 && Math.hypot(x - q[7], y - q[8]) >= 3) ||
          f.owner === id || nearBall(f, q) || q[2] === 'keeper' ||
          Math.max(-q[7], q[7] - 105, -q[8], q[8] - 68) <= 1.5) {
        // Fade a departing track over the last 300 ms of support.
        alpha = Math.max(alpha, Math.min(1, (1.6 - age) / 0.3))
        if (alpha === 1) return 1
        break
      }
    }
  }
  return alpha
}

export function drawPitch(canvas, r, ed, t, frame, opts) {
  const [ctx, w, h] = context(canvas, opts.viewport)
  if (!ctx || w < 10 || h < 10) return []
  const view = opts.view ?? pitchView(r, ed, t, frame, opts.animate && opts.smooth)
  const mediaTime = t
  const recent = view.mode === 'recent'
  if (recent) {
    frame = view.frame
    t = frame.t
    opts = { ...opts, tactic: null, coaching: null, ball: false, selected: null }
  }
  if (view.mode === 'screen') {
    cameras.delete(canvas)
    return screenBoard(ctx, w, h, r, ed, t, frame, opts)
  }
  const motion = opts.smooth && frame?.map && frame.state === 'play' ? fieldMotion(r, ed, t, opts.runs) : null
  if (motion && opts.checking) {
    frame = { ...frame, owner: null }
    for (const [id, b] of motion.bodies) {
      if (b.held || b.bridged || b.brief || b.kits.length !== 1 || !['H','A'].includes(b.point[1]))
        motion.bodies.delete(id)
    }
    if (motion.ball?.held || motion.ball?.bridged) motion.ball = null
  }
  if (motion && opts.animate === false) {
    for (const [id, body] of motion.bodies) if (body.bridged) motion.bodies.delete(id)
    if (motion.ball?.bridged && !frame.b.length) motion.ball = null
  }
  const tracked = (id) => motion?.bodies.get(id)?.point.slice(7)
  const follow = () => {
    if (recent || !opts.tilt || !opts.follow) return null
    if (!motion || !opts.animate || frame?.ballReviewed)
      return (
        tracked(opts.selected) || motion?.ball?.point || tracked(frame?.owner) || focusPoint(frame, opts.selected)
      )
    const owner = motion.bodies.get(frame.owner)
    return (
      tracked(opts.selected) ||
      (motion.ball?.supported && motion.ball.point) ||
      (owner?.ownerWeight > 0 && tracked(frame.owner)) ||
      null
    )
  }
  const location = motion
    ? motion.ball?.point ?? opts.measuredBall
    : frame?.b?.length === 6 && frame.b[3] !== 'air'
      ? frame.b.slice(4, 6)
      : null
  const opacity = new Map()
  const rows = (motion ? Array.from(motion.bodies.values(), b => b.point) : frame?.p ?? [])
    .filter(p => {
      if (p.length !== 9) return false
      if (!opts.tilt || !frame.map) return true
      const alpha = pitchAlpha(r, ed, t, frame, p, opts)
      if (alpha < 1) opacity.set(p[0], alpha)
      return alpha > 0
    })
  const focus = opts.real ? {
    liveFeed: opts.runs?.lens,
    ball: recent ? null : location,
    players: rows.filter(p => {
      const body = motion?.bodies.get(p[0])
      return !body?.brief && !body?.bridged && !opacity.has(p[0])
    }),
    pointed: opts.pointed ?? opts.selected,
    owner: frame?.owner
  } : follow()
  const layer = alignLayer(opts.tactic, motion)
  const finish = !recent && frame?.map && frame.state === 'play' ? opts.finish : null
  const pulse = finish?.kind === 'goal' && opts.smooth && !opts.reduced && finish.age < 1.6
    ? Math.sin(finish.age * 15) * Math.exp(-finish.age * 2.7) : 0
  if (opts.real && !opts.route && layer?.highlights?.length >= 2)
    opts = { ...opts, route: layer.highlights }
  if (opts.route?.length >= 2 && location && !motion?.ball?.held && !motion?.ball?.bridged &&
      location[0] >= 0 && location[0] <= 105 && location[1] >= 0 && location[1] <= 68)
    opts = { ...opts, route: [...opts.route, location] }
  if (opts.real && finish?.end != null && !opts.route?.length && finish.kind !== 'review')
    opts = { ...opts, route: [[finish.end, 30.34], [finish.end, 37.66]] }
  const project = projection(canvas, r, ed, frame, mediaTime, w, h, opts, layer, focus, recent)
  const slots = cameras.get(canvas).slots
  if (opts.real) paintGrass(ctx, project, w, h, finish?.end, pulse)
  else paintStadium(canvas, ctx, project, w, h, opts.tilt)
  if (
    !frame?.map ||
    frame.state !== 'play' ||
    (!frame.p.some((p) => p.length === 9) && frame.b.length !== 6 && !motion?.bodies.size && !motion?.ball)
  ) {
    ctx.fillStyle = '#10201ecd'
    ctx.fillRect(0, h * 0.5 - 17, w, 34)
    ctx.textAlign = 'center'
    ctx.font = '500 12px "Apple SD Gothic Neo","Malgun Gothic",system-ui'
    ctx.fillStyle = '#d5e7df'
    ctx.fillText(
      !frame ? '수집 대기' : frame.state === 'play' ? '경기장 기준점 부족' : '경기 기록 일시 보류',
      w * 0.5,
      h * 0.5 + 4
    )
    return []
  }
  const colors = kitColors(r, ed, t)
  const targets = [],
    labels = [],
    obstacles = []
  const depth = (p) => project(p[7], p[8])[3] ?? p[8]
  const points = opts.people === false ? [] : rows.filter(([id]) =>
    !motion?.bodies.get(id)?.brief || id === opts.selected || layer?.people?.includes(id))
  points.sort((a, b) => depth(a) - depth(b))
  markTactics(ctx, project, layer, opts.ball, opts.people !== false)
  if (opts.coaching && opts.lines !== false && opts.people !== false) {
    const positions = new Map(points.map((p) => [p[0], p.slice(7)]))
    const { moment, trace } = opts.coaching
    drawInstructions(ctx, project, moment, (p) => positions.get(p.id) ?? p.xy, { trace })
  }
  if (!recent && opts.drawTactics) {
    ctx.save()
    opts.drawTactics(ctx, project, t)
    ctx.restore()
  }
  const ball = opts.ball && location ? project(...location) : null
  if (ball) {
    if (motion?.ball) {
      ctx.save()
      ctx.globalAlpha = motion.ball.alpha
      const trace = motion.ball.trace
      for (const [i, part] of trace.entries()) {
        const strength = opts.real ? (i + 1) / trace.length : 1
        ctx.globalAlpha = motion.ball.alpha * strength
        ctx.setLineDash(part.inferred ? [4, 4] : [])
        const segment = part.path.map(([x, y]) => project(x, y))
        path(ctx, segment, '#003422aa', null, 2 + 1.9 * strength)
        path(ctx, segment, part.inferred ? '#ffe5aa' : '#ffffed', null, 0.6 + 1.3 * strength)
      }
      ctx.restore()
    } else if (!motion) {
      const line = trails(r, ed, t, true)
        .reverse()
        .map(([x, y]) => project(x, y))
      line.push(ball)
      path(ctx, line, '#003422aa', null, 3.9)
      path(ctx, line, '#ffffed', null, 1.9)
    }
    obstacles.push({ x: ball[0] - 9, y: ball[1] - 9, w: 18, h: 18 })
  }
  // A paused watch can disable interpolation. Sample the same skeleton
  // without replacing its measured rows, picking positions or camera inputs.
  const still = opts.smooth && !opts.animate
  const actors =
    opts.tilt && !recent && (!opts.reduced || still) && frame?.map && frame.state === 'play'
      ? (motion ?? fieldMotion(r, ed, t))
      : null
  const rigs =
    actors &&
    playerMotions(r, ed, t, actors.bodies, {
      anchors: opts.replayAnchors,
      pose: opts.pose,
      checking: opts.checking,
      suppressActions: opts.suppressActions || opts.reduced
    })
  for (const p of points) {
    const idx = p[0],
      [x, y, k] = project(p[7], p[8])
    if (x < -k * 1.8 || x > w + k * 1.8 || y < -k || y > h + 3 * k) continue
    const body = motion?.bodies.get(idx)
    const color = shirt(colors, ed, p, body)
    const owner =
      !recent && !opts.checking &&
      (body
        ? ((frame.owner == null || frame.owner === idx) && body.ownerWeight > 0.48) ||
          (idx === frame.owner && layer?.people?.includes(idx))
        : idx === frame.owner)
    const priority = idx === opts.selected ? 4 : owner ? 3 : layer?.people?.includes(idx) ? 2 : 0
    const ring = priority === 4 ? '#ffffff' : priority === 3 ? '#e5ff58' : priority === 2 ? '#83faff' : null
    let cx = x,
      cy = y,
      top,
      rad
    const alpha = (body?.alpha ?? 1) * (opacity.get(idx) ?? 1)
    if (body || alpha < 1) {
      ctx.save()
      ctx.globalAlpha = alpha
    }
    if (opts.tilt) {
      const pose = opts.pose === false ? null : frame.joints?.find((q) => q[0] === idx)
      const actor = actors?.bodies.get(idx)
      const skeleton = rigs?.get(idx)
      const model = skeleton
        ? { ...actor, skeleton, pose: opts.pose === false ? null : (skeleton.pose ?? actor.pose) }
        : body
      const rig = opts.real
        ? footballer(ctx, project, p, color, ring, model, location)
        : playerRig(ctx, project, p, pose, color, ring, model, opts.pose !== false)
      ;[cx, cy] = rig.mid
      top = rig.top
      rad = rig.radius
    } else {
      rad = Math.max(3.15, Math.min(7, k * 1.25))
      if (ring) dot(ctx, x, y, rad + 3.5, null, ring, 1.6)
      dot(ctx, x, y, rad + 1.1, '#122621')
      dot(ctx, x, y, rad, color, '#edf7f3', 0.95)
      top = cy - rad
    }
    if (body || alpha < 1) ctx.restore()
    if (alpha < 0.42) continue
    const onScreen = cx >= 0 && cx < w && cy >= 0 && cy < h
    if (!onScreen) continue
    const hit = opts.real ? { x0: cx - rad, x1: cx + rad, y0: top, y1: y } : {}
    targets.push({ idx, x: cx, y: cy, side: p[1], ...hit })
    obstacles.push({ x: cx - rad, y: top, w: rad * 2, h: Math.max(2 * rad, y - top) })
    const label = playerOf(ed, idx)
    if (label.no || priority) {
      labels.push({
        idx,
        cx,
        cy,
        top,
        text: label.no ? '#' + label.no : label.name || 'T' + idx,
        color,
        priority,
        alpha
      })
    }
  }
  const named = !recent && opts.pointed != null && points.find((p) => p[0] === opts.pointed)
  if (named && !motion?.bodies.get(named[0])?.bridged && targets.some((p) => p.idx === named[0]))
    pointRing(ctx, project, named.slice(7), { unit: w / 456, size: 0.95 })
  for (const label of labels.sort((a, b) => b.priority - a.priority || a.idx - b.idx))
    playerLabel(ctx, w, h, label, obstacles, slots)
  tacticalLabels(ctx, project, w, h, layer, obstacles, opts.ball, opts.people !== false, slots)
  if (ball) {
    ctx.save()
    // A rejected jump can fade a held point even within its own measured sample.
    // Confirm only the marker, leaving the camera and trail on the motion model.
    const q = motion?.ball
    const confirmed = q?.held && !q.bridged && opts.measuredBall?.every((v, i) => v === q.point[i])
    ctx.globalAlpha = confirmed ? 1 : q?.alpha ?? 1
    const marker = opts.real ? football : ballMarker
    marker(ctx, ball, ball[2], !confirmed && (q?.bridged || q?.held))
    ctx.restore()
  }
  if (finish) resultRibbon(ctx, w, h, project, finish, ball, pulse)
  if (recent) {
    ctx.fillStyle = '#0a182f26'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#10201edb'
    ctx.fillRect(8, 8, 94, 23)
    ctx.fillStyle = '#d5e7df'
    ctx.font = '500 11px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText('직전 선수 위치', 55, 23)
    return []
  }
  return targets
}

function resultRibbon(ctx, w, h, project, finish, ball, pulse) {
  if (w < 90 || h < 55) return
  const { kind, end, label } = finish
  const color = kind === 'goal' ? '#bfff66' : kind === 'pending' || kind === 'review' ? '#fff3bd' :
    kind === 'save' || kind === 'block' ? '#8deaff' : '#ffbc99'
  ctx.save()
  ctx.lineJoin = 'round'
  const target = end == null ? null : project(end, 34)
  if (target && kind !== 'review' && kind !== 'pending') {
    const frame = [[30.34, 0], [30.34, 2.44], [37.66, 2.44], [37.66, 0]].map(([y,z]) => project(end,y,z))
    path(ctx, frame, color + '47', null, 6 + 3 * pulse)
    path(ctx, frame, color, null, 1.6)
  }
  const size = Math.min(16, Math.max(11, w / 30))
  ctx.font = '700 ' + size + 'px "Apple SD Gothic Neo","Malgun Gothic",system-ui'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const width = Math.min(w - 14, Math.ceil(ctx.measureText(label).width) + 24)
  const x = (target ?? ball)?.[0] < w / 2 ? w - width - 7 : 7
  const y = ball && ball[1] < size + 28 && ball[0] >= x - 10 && ball[0] <= x + width + 10 ? h - size - 19 : 7
  ctx.fillStyle = '#071b24ed'
  ctx.fillRect(x, y, width, size + 12)
  ctx.fillStyle = color
  ctx.fillRect(x, y, 4, size + 12)
  ctx.fillText(label, x + 13, y + size / 2 + 6, width - 20)
  ctx.restore()
}

export function drawVideo(canvas, r, ed, t, f, opts) {
  const [c, w, h] = context(canvas, opts.viewport)
  if (!c || w < 10 || h < 10 || f?.state !== 'play') return []
  const sx = w / r.info.sampleWidth,
    sy = h / r.info.sampleHeight
  const targets = [],
    colors = kitColors(r, ed, t)
  if (opts.smooth && opts.animate) f = pictureMotion(r, ed, t, f)
  c.lineJoin = 'round'
  if (opts.positionsOnly && f.corner) {
    const [x, top, base, side] = f.corner
    path(
      c,
      [
        [x * sx, base * sy],
        [x * sx, top * sy],
        [side ? w : 0, top * sy]
      ],
      '#d8f1eac2',
      null,
      2
    )
  }
  if (opts.positionsOnly && f.posts) {
    const [l, y, r, v, height] = f.posts
    path(
      c,
      [
        [l * sx, y * sy],
        [l * sx, (y - height) * sy],
        [r * sx, (v - height) * sy],
        [r * sx, v * sy]
      ],
      '#d8f1eac2',
      null,
      2
    )
  }
  if (opts.people)
    for (const p of f.p) {
      const [id, raw, role] = p
      const side = sideOf(ed, raw, id)
      const col =
        role === 'ref' ? '#d2d9dd' : role === 'keeper' && side === '?' ? '#f68655' : sideColor(colors, side)
      const x = p[3] * sx,
        y = p[4] * sy,
        u = p[5] * sx,
        v = p[6] * sy
      const mx = (x + u) / 2,
        focus = id === opts.selected || id === f.owner
      const alpha = f.fading?.get(id)
      const stroke = focus && !alpha ? '#edff75' : col
      if (alpha) {
        c.save()
        c.globalAlpha = alpha
        c.setLineDash([3, 3])
      }
      if (opts.positionsOnly) {
        const rad = Math.max(2, Math.min(0.2 * (u - x), 0.105 * (v - y)))
        dot(c, mx, y + rad * 1.5, rad, col, '#dfebe8aa', 1)
        path(
          c,
          [
            [mx, y + rad * 3],
            [mx, y + (v - y) * 0.78]
          ],
          col,
          null,
          Math.max(2, rad * 1.65)
        )
        dot(c, mx, v, 2.4, '#a9bdb2')
      }
      const d = Math.min((u - x) * 0.45, 7)
      c.fillStyle = stroke + '1c'
      c.fillRect(x, y, u - x, v - y)
      if (focus) {
        c.lineWidth = 1.7
        c.strokeStyle = stroke
        c.strokeRect(x, y, u - x, v - y)
      } else {
        for (const [a, b, k, j] of [
          [x, y, 1, 1],
          [u, y, -1, 1],
          [x, v, 1, -1],
          [u, v, -1, -1]
        ]) {
          const pts = [
            [a + k * d, b],
            [a, b],
            [a, b + d * j]
          ]
          path(c, pts, '#0a1b228a', null, 2.45)
          path(c, pts, stroke, null, 1.4)
        }
      }
      if (alpha) {
        c.restore()
        continue
      }
      const tag = playerOf(ed, id)
      if (tag.no || tag.name || focus) {
        const text = tag.no ? '#' + tag.no : tag.name || 'T' + id
        c.font = 'bold 10px system-ui'
        c.textAlign = 'center'
        const dx = Math.min(130, c.measureText(text).width + 8)
        c.fillStyle = '#0b171eee'
        c.fillRect(mx - dx / 2, y - 15, dx, 14)
        c.fillStyle = '#fff'
        c.fillText(text, mx, y - 4, dx - 3)
      }
      targets.push({ idx: id, x: mx, y: (y + v) / 2, x0: x, y0: y, x1: u, y1: v, side: raw })
    }
  if (opts.pose !== false && opts.people) drawJoints(c, f, sx, sy, opts.selected)
  if (opts.ball && f.b.length) {
    const x = f.b[0] * sx,
      y = f.b[1] * sy
    if (f.ballAlpha) {
      c.save()
      c.globalAlpha = f.ballAlpha
      c.setLineDash([3,3])
      dot(c,x,y,8,null,'#e3ff53',2)
      c.restore()
      return targets
    }
    const line = trails(r, ed, t, false).map(([a, b]) => [a * sx, b * sy])
    path(c, line, '#0b171e98', null, 3.5)
    path(c, line, '#e3ff53', null, 1.6)
    dot(c, x, y, 8, null, '#13221e', 3.5)
    dot(c, x, y, 8, null, '#e3ff53', 2)
    path(
      c,
      [
        [x - 4, y - 15],
        [x + 4, y - 15],
        [x, y - 10]
      ],
      null,
      '#e3ff53'
    )
  }
  return targets
}

// The plan editor and the displayed pitch share one metric transform. All
// mouse/touch coordinates use CSS pixels, independently of device pixel ratio.
const planWidth = 585,
  planHeight = 388
const planProject = transform(planWidth, planHeight, false)
planProject.key = 'coach-top'
export function planPoint(rect, x, y) {
  if (!rect.width || !rect.height) return null
  const [left, top, k] = planProject(0, 0)
  const fit = (n, max) => Math.max(0, Math.min(max, Math.round(n * 10) / 10))
  return [
    fit((((x - rect.left) * planWidth) / rect.width - left) / k, 105),
    fit((((y - rect.top) * planHeight) / rect.height - top) / k, 68)
  ]
}

function groundArrow(c, project, a, b, color, dash = false) {
  const [x, y] = project(...a),
    [u, v] = project(...b)
  const length = Math.hypot(x - u, y - v)
  if (length < 4) return
  const dx = (u - x) / length,
    dy = (v - y) / length
  const size = Math.min(9, length * 0.34)
  if (dash) c.setLineDash([6, 4])
  path(
    c,
    [
      [x, y],
      [u, v]
    ],
    '#032a2a88',
    null,
    5.2
  )
  path(
    c,
    [
      [x, y],
      [u, v]
    ],
    color,
    null,
    2.6
  )
  c.setLineDash([])
  path(
    c,
    [
      [u - dx * size + dy * size * 0.5, v - dy * size - dx * size * 0.5],
      [u, v],
      [u - dx * size - dy * size * 0.5, v - dy * size + dx * size * 0.5]
    ],
    color,
    null,
    3
  )
}

// Both cameras use the same metre coordinates. Project a circle sampled on
// the ground plane so it foreshortens with the 3D camera.
function drawInstructions(
  c,
  project,
  moment,
  loc,
  { plan = moment.plan, formation = moment.comparison.formation, preview, trace = [], edit = false, label }
) {
  c.save()
  c.lineJoin = c.lineCap = 'round'
  const option = moment.advice.option
  if (!edit && !formation && !trace.length && !moment.card && !moment.wall && moment.trend) {
    for (const track of moment.trend.tracks) {
      const points = track.points.map((p) => project(...p.xy))
      path(c, points, '#05282488', null, 3.5)
      path(c, points, '#d9fbea9c', null, 1.8)
    }
  }
  if (moment.card?.movement) {
    const trail = moment.card.movement.path.map((xy) => project(...xy))
    c.setLineDash([2, 5])
    path(c, trail, '#111f2f91', null, 5)
    path(c, trail, '#f3cbff', null, 3)
    c.setLineDash([])
  }
  for (const slot of formation?.slots ?? []) {
    const [x, y, k] = project(...slot.xy)
    const color = slot.d > plan.limit ? '#ffc75b' : '#fff3b6aa'
    c.setLineDash([4, 3])
    path(c, [project(...loc(slot.p)), [x, y]], color, null, slot === formation.farthest ? 2.4 : 1.5)
    c.setLineDash([])
    dot(c, x, y, Math.min(11, Math.max(5, 1.7 * k)), '#ffcc442d', color, 1.7)
  }
  if (option && !edit && !plan?.route) groundArrow(c, project, loc(option.from), loc(option.to), '#81ebff', true)
  if (plan?.route && plan.route.scene === moment.last?.frame.scene) {
    const sender = moment.shape.own.find((p) => p.id === plan.route.from)
    const receiver = moment.shape.own.find((p) => p.id === plan.route.to)
    if (sender && receiver) {
      const [x, y] = loc(sender),
        [u, v] = loc(receiver)
      const distance = Math.hypot(u - x, v - y)
      const shorten = Math.min(0.3, 2.6 / Math.max(distance, 1))
      groundArrow(c, project, [x, y], [u - (u - x) * shorten, v - (v - y) * shorten], '#ffa78d', true)
    }
  }
  if (trace.length > 1) {
    const line = trace.map((v) => project(...v.xy))
    path(c, line, '#072626', null, 5)
    path(c, line, '#fffbf1', null, 2.7)
  }
  const goals = (plan?.targets || []).filter((q) => q.id !== preview?.id)
  if (preview) goals.push(preview)
  for (const q of goals) {
    const person = moment.shape.own.find((p) => p.id === q.id)
    if (!person || q.scene !== moment.last.frame.scene) continue
    const [x, y, k] = project(q.x, q.y)
    const color = '#ffd16a'
    const circle = Array.from({ length: 49 }, (_, i) => {
      const a = (i * Math.PI) / 24
      return project(q.x + Math.cos(a) * plan.radius, q.y + Math.sin(a) * plan.radius)
    })
    c.setLineDash([5, 3])
    path(c, circle, color, '#ffe98c2e', 1.7)
    c.setLineDash([])
    groundArrow(c, project, loc(person), [q.x, q.y], color, true)
    dot(c, x, y, 3.5, color, '#332d0f')
    label?.(x, y - plan.radius * k - 11, 'T' + q.id + ' 목표', color)
  }
  c.restore()
}
export function drawPlan(
  canvas,
  moment,
  { plan = moment.plan, formation, selected, preview, trace = [], frame, edit = false, progression } = {}
) {
  const [c, w, h] = context(canvas, { width: planWidth, height: planHeight, ratio: 2 })
  if (!c) return []
  const project = planProject
  paintStadium(canvas, c, project, w, h, false)
  c.save()
  c.fillStyle = '#062f38a8'
  c.fillRect(0, 0, w, h)
  c.lineJoin = c.lineCap = 'round'
  const [, , scale] = project(0, 0)
  const [x0, y0] = project(0, 0)
  const [x1, y1] = project(105, 68)
  c.strokeStyle = '#e3fffaa1'
  c.lineWidth = 1.1
  c.strokeRect(x0, y0, x1 - x0, y1 - y0)
  for (const lane of [68 / 3, 136 / 3]) {
    const y = project(0, lane)[1]
    if (plan?.kind === 'wide' || plan?.kind === 'switch') {
      c.fillStyle = '#e4fd8026'
      c.fillRect(x0, lane < 34 ? y0 : y, x1 - x0, (y1 - y0) / 3)
    }
    c.setLineDash([5, 6])
    path(
      c,
      [
        [x0, y],
        [x1, y]
      ],
      '#edfff87a'
    )
  }
  c.setLineDash([])
  function label(x, y, message, color = '#effff9') {
    c.textBaseline = 'middle'
    c.textAlign = 'center'
    c.font = 'bold 12px system-ui, sans-serif'
    const width = Math.min(224, Math.ceil(c.measureText(message).width) + 14)
    x = Math.max(width / 2 + 3, Math.min(w - width / 2 - 3, x))
    y = Math.max(11, Math.min(h - 11, y))
    c.fillStyle = '#04282de8'
    c.beginPath()
    c.roundRect(x - width / 2, y - 10, width, 20, 5)
    c.fill()
    c.fillStyle = color
    c.fillText(message, x, y, width - 10)
  }
  if (moment.reason) {
    label(w * 0.5, h * 0.5, moment.reason)
    c.restore()
    return []
  }
  const { shape, card, last } = moment
  const own = shape.own
  const people = [...last.people.values()].filter((p) => ['H', 'A'].includes(p.side))
  const current = new Map()
  if (frame?.state === 'play' && frame.scene === last.frame.scene && frame.map && !edit)
    for (const p of frame.p) if (p.length === 9) current.set(p[0], p.slice(7))
  const location = (p) => current.get(p.id) ?? p.xy
  const teamColors = kitColors(moment.r, moment.ed, last.t)
  const selectedPlayer = own.find((p) => p.id === selected)
  if (shape.owner) {
    const [x, y] = project(...location(shape.owner))
    const reach = shape.attack ? 16 : 6
    c.setLineDash([4, 5])
    dot(c, x, y, scale * reach, '#a1e7d014', '#d2fff187', 1.3)
    c.setLineDash([])
  }
  const wall = moment.wall?.wall || card?.wall
  if (wall) {
    path(
      c,
      [wall.ball, [wall.goal[0], 30.34], [wall.goal[0], 37.66], wall.ball].map((q) => project(...q)),
      '#ffe89fad',
      '#ffc25030',
      1.3
    )
    path(
      c,
      wall.points.map((q) => project(...q)),
      '#ffac60',
      null,
      4
    )
  }
  if (progression) {
    c.save()
    for (const line of progression.lines) {
      c.setLineDash([6, 5])
      path(
        c,
        line.points.map((p) => project(...p)),
        '#fff3b7c4',
        null,
        2.4
      )
    }
    c.setLineDash([])
    const q = progression.option
    if (q) {
      const color = q.status === 'space' ? '#9df5ff' : q.status === 'unknown' ? '#edeed9' : '#ffb487'
      groundArrow(c, project, current.get(q.from) ?? q.a, current.get(q.to) ?? q.b, color, true)
      const danger =
        q.status === 'closing'
          ? q.closer
          : q.status === 'tight'
            ? q.marker
            : q.status === 'blocked'
              ? q.blocker
              : null
      if (danger) {
        const [x, y] = project(...(current.get(danger.id) ?? danger.xy))
        dot(c, x, y, 14, '#ff88552f', '#ffbc99', 2.5)
      }
    }
    c.restore()
  }
  for (const f of card?.flows || []) if (f.end <= moment.t) groundArrow(c, project, f.a, f.b, '#ddff85')
  const captions = []
  if (!progression)
    drawInstructions(c, project, moment, location, {
      plan,
      formation,
      preview,
      trace,
      edit,
      label: (...args) => captions.push(args)
    })
  const targets = []
  const active = selectedPlayer || shape.owner
  for (const p of people.sort(
    (a, b) =>
      Number(a.side === moment.team) - Number(b.side === moment.team) ||
      Number(a === active) - Number(b === active)
  )) {
    const [x, y] = project(...location(p))
    const tint = sideColor(teamColors, p.side),
      m = p.side === moment.team
    const focus = p === active
    if (focus) dot(c, x, y, 15.3, '#ffffff20', '#ffffffcb', 1.8)
    const no = playerOf(moment.ed, p.id).no
    const identifier = (no ? '#' : 'T') + (no || p.id)
    const radius = m ? Math.max(focus ? 11 : 9.6, Math.min(12.6, identifier.length * 2.4)) : focus ? 10 : 7
    dot(c, x, y + 1.4, radius + 1, '#001c23a1')
    dot(c, x, y, radius, tint, m ? 'white' : '#0c2735', m ? 1.8 : 1.4)
    if (m) {
      const rgb = parseInt(tint.slice(1), 16)
      c.fillStyle = (rgb >> 16) * 299 + ((rgb >> 8) & 255) * 587 + (rgb & 255) * 114 > 149000 ? '#0f282a' : '#fff'
      c.font =
        'bold ' + (identifier.length > 4 ? '8.4' : identifier.length > 2 ? '9' : '10') + 'px system-ui, sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(identifier, x, y, 2 * radius - 1.6)
    }
    targets.push({ id: p.id, side: p.side, x, y })
  }
  const ball = last.frame.b
  if (ball.length === 6 && ball[3] !== 'air') {
    const point = frame?.b?.length === 6 && !edit ? frame.b.slice(4) : ball.slice(4)
    const [x, y] = project(...point)
    if (x >= 0 && y >= 0 && x <= w && y <= h) {
      const crowded = targets.some((p) => Math.hypot(p.x - x, p.y - y) < 9)
      dot(c, x, y, crowded ? 4.2 : 6.2, null, '#ffe472', 1.35)
      dot(c, x, y, crowded ? 2.6 : 3.8, '#feffff', '#072923', 1.45)
      targets.push({ x, y, ball: true })
    }
  }
  if (active) {
    const [x, y] = project(...location(active))
    captions.unshift([x, y - 27, active.label + (shape.owner === active ? ' · 소유' : '')])
  }
  const occupied = targets.map((p) => ({ x: p.x, y: p.y, w: p.ball ? 7 : 11, h: p.ball ? 7 : 11 }))
  for (const [x, y, message, tone] of captions) {
    c.font = 'bold 12px system-ui, sans-serif'
    const half = Math.min(112, Math.ceil(c.measureText(message).width / 2) + 7)
    const left = Math.max(half + 3, Math.min(w - half - 3, x))
    const position = [y, y + 54, y - 23, y + 77].find(
      (cy) =>
        cy >= 11 &&
        cy <= h - 11 &&
        occupied.every((q) => Math.abs(q.x - left) > q.w + half + 1 || Math.abs(q.y - cy) > q.h + 11)
    )
    if (position == null && occupied.length > targets.length) continue
    label(left, position ?? y, message, tone)
    occupied.push({ x: left, y: position ?? y, w: half, h: 10 })
  }
  c.restore()
  return targets.filter((p) => !p.ball)
}

export function planHit(targets, rect, x, y) {
  if (!rect.width || !rect.height) return null
  const distance = (q) =>
    Math.hypot(x - rect.left - (q.x * rect.width) / planWidth, y - rect.top - (q.y * rect.height) / planHeight)
  return (
    targets
      .filter((q) => distance(q) < Math.max(13, rect.width * 0.025))
      .sort((a, b) => distance(a) - distance(b))[0] || null
  )
}
