// All distances are in court metres. Project display data only. Corrections
// use the inverse on the floor, never the apparent height of a marker.
import { courtShapes } from './court-schema.mjs'
import { clamp, located, one } from './court-math.mjs'
import { distantBasketRay } from './court-basket-flight.mjs'
import { basketballCoordinateHeight } from './court-poses.mjs'

export const broadcastAngles = (sport) =>
  sport === 'tennis' ? { bearing: 90, altitude: 20 } : { bearing: -13, altitude: 27 }

const rad = Math.PI / 180
const bounded = (value, fallback, low, high) => (Number.isFinite(value) ? clamp(value, low, high) : fallback)

// Floor rays well beyond the run-off can be projections of airborne
// balls. They provide a direction but must not pull the camera off court.
export function inTennisView(p) {
  const [w, h] = courtShapes.tennis.size
  return located(p) && p.x >= -5.65 && p.x <= w + 5.65 && p.y >= -2.9 && p.y <= h + 2.9
}

function edgeMarker(width, height, point, uncertain) {
  const radius = Math.max(6, width * 0.022)
  const dx = point.x - width / 2,
    dy = point.y - height / 2
  const margin = radius * 1.38
  const clearance = uncertain ? margin : Math.max(3, width * 0.0115)
  if (Math.abs(dx) <= width / 2 - clearance && Math.abs(dy) <= height / 2 - clearance) return null
  const scale = Math.min((width / 2 - margin) / Math.abs(dx), (height / 2 - margin) / Math.abs(dy))
  return { x: width / 2 + scale * dx, y: height / 2 + scale * dy, angle: Math.atan2(dy, dx), radius }
}

// Only share the shot when both teams have an observed player inside the service line.
function doublesAim(group, ball, net) {
  const players = group.members
  if ([ball, ...players].some((p) => p.estimated || p.obscured || p.occluded || p.unstable || p.outside)) return
  const [a, left, right, b] = [...players].sort((p, q) => p.x - q.x)
  if (left.side !== a.side || right.side !== b.side || left.side === right.side) return
  if (![a, b].every((p) => p.side === 'A' || p.side === 'B')) return
  if (!(left.x < net && net < right.x) || net - left.x > 6.4 || right.x - net > 6.4) return

  // Reserve space for the approach around the outside players. When both ends cannot
  // fit, pan between them while keeping the two front players in the shot.
  const reach = 7.5 // Half the nominal 16.5 m view, leaving 0.75 m on each side.
  const fromLeft = Math.min(a.x, ball.x) + reach
  const fromRight = Math.max(b.x, ball.x) - reach
  const x = clamp(ball.x, Math.min(fromLeft, fromRight), Math.max(fromLeft, fromRight))
  return { x: clamp(x, right.x - reach, left.x + reach), y: (ball.y + group.y) / 2 }
}

function framing(sport, view, opts, playback) {
  const { frame, time } = view
  const [w, h] = courtShapes[sport].size
  const tennis = sport === 'tennis'
  const mode = opts.camera
  // Keep both ends in view for a selected player. After a detection gap
  // the ball can reappear on the opposite baseline without warning.
  const broadcast = mode === 'real' && !tennis && opts.smooth !== false && !opts.focus
  const isNear = mode === 'follow' || broadcast
  const closePlay = playback && mode === 'follow'
  const centre = { x: w / 2, y: h / 2 }
  const allowed = tennis
    ? inTennisView
    : (q) => located(q) && q.x >= -1.5 && q.x <= w + 1.5 && q.y >= -1.4 && q.y <= h + 1.4
  const rally = tennis && closePlay
  const trackable = (p) => allowed(p) && !(closePlay && p.outside) && !(rally && p.estimated)
  const focused = opts.focus && one(frame, opts.focus)
  const ball = allowed(frame.ball) ? frame.ball : null
  const handler = one(frame, frame.control || frame.contact?.id)
  const visible = frame.players.filter(trackable)
  const group = visible.length
    ? {
        members: visible,
        x: visible.reduce((s, p) => s + p.x, 0) / visible.length,
        y: visible.reduce((s, p) => s + p.y, 0) / visible.length
      }
    : null
  const subject = trackable(focused) ? focused : ball || view.rimCue?.hoop || (trackable(handler) ? handler : group)
  // Only use a baseline pair when both opponents are observed. Do not
  // infer a doubles partner or a hitter from a passing floor ray.
  const singles =
    rally &&
    !opts.focus &&
    frame.players.length === 2 &&
    visible.length === 2 &&
    visible[0].side !== visible[1].side &&
    Math.abs(visible[0].x - visible[1].x) > w / 2
  let at = centre
  const last = opts.priorCamera
  const dt = time - (last?.time ?? -Infinity)
  // The pause event can be delivered between two animation ticks.
  const paused = (mode === 'real' || closePlay) && !opts.playing && (dt === 0 || (last?.playing && dt < 0.08))
  const coasting =
    last?.mode === mode &&
    last.sport === sport &&
    last.focus === opts.focus &&
    last.scene === frame.scene &&
    last.attack === frame.attack &&
    last.play &&
    frame.status === 'play' &&
    dt >= 0 &&
    dt < 0.21 &&
    (opts.playing || paused) &&
    opts.smooth !== false &&
    !view.decision
  const easePan = rally && !opts.focus && coasting
  let pan = easePan ? last.pan : null
  const direct = subject && subject !== group
  const holding =
    coasting &&
    ((!direct && time - last.lastSeen < (rally ? 0.08 : 0.48)) ||
      (opts.focus && last.tracking === opts.focus && subject !== focused && time - last.lastSeen < 0.32))
  const lastSeen = direct && !holding ? time : coasting ? last.lastSeen : -Infinity
  if (isNear && frame.status === 'play') {
    let target = closePlay && !tennis && !direct ? centre : subject || centre
    const [insetX, insetY] = rally ? [5, 2.5] : tennis ? [-1.4, -0.2] : broadcast ? [6.6, 4] : [4, 1.5]
    // A little look room keeps the goal, net or next passing lane in shot.
    if (rally && !opts.focus && ball && frame.players.length === 4 && visible.length === 4) {
      target = doublesAim(group, ball, centre.x) ?? target
    }
    let x = target.x
    if (singles) {
      // Ease through midcourt without chasing every reversal. At the
      // baselines allow a stronger pan, unless all we have is a player.
      const offset = target.x - group.x
      x = group.x + offset * (ball ? (offset / (w * 0.8)) ** 2 : 0.12)
    }
    at = { x: clamp(x, insetX, w - insetX), y: clamp(target.y, insetY, h - insetY) }
    if (coasting) {
      // Do not recenter on all players for a few missing ball detections.
      // Bound travel in metres per second, independent of refresh rate.
      // A ray crossing the run-off can briefly switch the target from
      // ball to player. Ease back at group speed during that transition.
      const trackingPlay = direct && !(singles && !ball)
      const response = trackingPlay ? (rally ? 10 : broadcast ? 5 : subject === ball ? 12 : 8) : rally ? 3.6 : 1.65
      const distance = Math.hypot(at.x - last.at.x, at.y - last.at.y)
      const maxStep = (rally ? (trackingPlay ? 27 : 16) : direct ? (tennis ? 36 : 18) : 7) * dt
      const fraction =
        holding || paused ? 0 : Math.min(1 - Math.exp(-dt * response), maxStep / Math.max(distance, 1e-7))
      at = { x: last.at.x + (at.x - last.at.x) * fraction, y: last.at.y + (at.y - last.at.y) * fraction }
      if (easePan && dt > 0 && !paused) {
        // A lost baseline pair or ball can reverse the requested pan for a single sample.
        // Ease camera velocity over ~45 ms. Allow 100 ms to recenter on the group after a gap.
        const carry = Math.exp(-(direct || holding ? 22 : 10) * dt)
        const step = (axis) => (at[axis] - last.at[axis]) * (1 - carry) + (pan?.[axis] ?? 0) * dt * carry
        at = {
          x: clamp(last.at.x + step('x'), insetX, w - insetX),
          y: clamp(last.at.y + step('y'), insetY, h - insetY)
        }
        pan = { x: (at.x - last.at.x) / dt, y: (at.y - last.at.y) / dt }
      }
    }
  }
  const tracking = !isNear || !subject ? null : subject.id || (subject === ball ? 'ball' : 'group')
  return {
    mode,
    isNear,
    rally,
    closePlay,
    pair: singles && (!ball || Math.abs(ball.x - group.x) < w * 0.38) ? visible : null,
    handler: singles && trackable(handler) ? handler : null,
    nearest:
      rally && visible.length
        ? visible.reduce((a, p) => (Math.abs(p.x - at.x) < Math.abs(a.x - at.x) ? p : a))
        : null,
    ...(pan && { pan }),
    at,
    w,
    h,
    time,
    scene: frame.scene,
    attack: frame.attack,
    playing: !!opts.playing,
    play: frame.status === 'play',
    focus: opts.focus,
    tracking: holding ? last.tracking : tracking,
    lastSeen,
    coasting,
    dt,
    subject: holding ? null : subject
  }
}

export function perspective(sport, width, height, view, opts) {
  const real = opts.camera === 'real'
  // The analysis desk also interpolates playback. It supplies a comparison
  // mode (including false when idle), while the watch miniature shares only
  // its sampled view. Keep desk markers and correction targets unchanged.
  const analysis = (real ? !!opts.compare : opts.compare !== undefined) || opts.design || opts.place || view.decision
  const playback = real || (!!opts.playback && !analysis)
  if (sport === 'basketball' && distantBasketRay(view.frame.ball))
    view = { ...view, frame: { ...view.frame, ball: null } }
  const ball = view.frame.ball
  const watchBasket = playback && !analysis && sport === 'basketball'
  // Match arenaPlay's projection. Only raw coordinate feeds use feet.
  const ballHeight =
    ball?.aerial && Number.isFinite(ball.z)
      ? Math.max(0, ball.z)
      : watchBasket
        ? (basketballCoordinateHeight(ball) ?? 0)
        : 0
  const state = framing(sport, view, opts, playback)
  const { at, w, h } = state
  const near = state.isNear
  const tennis = sport === 'tennis'
  const preset = broadcastAngles(sport)
  const bearing = bounded(
    opts.bearing,
    real ? preset.bearing : playback ? (tennis ? -16 : -12) : 0,
    -180,
    180
  )
  const elevation = bounded(opts.altitude, real ? preset.altitude : playback ? (near ? 30 : 40) : 38, 18, 68)
  const zoom = bounded(opts.zoom, 100, 75, 180) / 100
  const sn = Math.sin(bearing * rad),
    cs = Math.cos(bearing * rad)
  const tilt = Math.sin(elevation * rad),
    front = Math.cos(elevation * rad)
  const distance = real ? (tennis ? 54 : 43) : near ? 40 : 62
  const depth = (p) => -sn * (p.x - at.x) + cs * (p.y - at.y)
  const lateral = (p) => cs * (p.x - at.x) + sn * (p.y - at.y)
  const screen = (p, z = 0) => {
    const y = depth(p)
    const k = distance / Math.max(distance * 0.13, distance - y * front - z * tilt)
    return { x: lateral(p) * k, y: (y * tilt - z * front) * k, k }
  }
  let scale,
    ox = width / 2,
    oy = height / 2
  if (near) {
    const normal = real
      ? Math.min(width / 19, height / 10.5)
      : Math.min(width / (tennis ? 16.5 : 14.9), height / (tennis ? 9.15 : 8.15))
    // A long blind spot calls for a wider view. On reacquisition, allow
    // room for the visible subject until the pan catches up, then ease in.
    const prior = opts.priorCamera
    const lost = Math.max(0, state.time - state.lastSeen - (state.rally ? 0.06 : 0.48))
    const blind = state.closePlay ? 0.42 : 0.47
    let desired = opts.playing || real ? blind + (1 - blind) * Math.exp(-lost * 1.55) : 1
    // Allow for both the ball and a baseline player. During a tracking
    // gap widen before the opposite end comes back into view.
    if (state.rally) {
      const locked = state.tracking === 'ball' || (state.focus && state.tracking === state.focus)
      desired = Math.min(locked ? 0.74 : state.pair ? 0.52 : 0.6, 0.49 + 0.45 * Math.exp(-lost * 4))
    }
    const fit = (subject, peak) => {
      for (const z of [0, peak]) {
        const p = screen(subject, z)
        const room = Math.min(
          (width * 0.443) / Math.max(0.1, Math.abs(p.x)),
          (height * 0.431) / Math.max(0.1, Math.abs(p.y + front * 1.02))
        )
        desired = Math.min(desired, room / normal)
      }
    }
    if (state.subject && !state.subject.members) {
      const peak = watchBasket ? (ballHeight <= 6.9 ? ballHeight : 0) : Math.max(0, state.subject.z || 0)
      fit(state.subject, state.subject === ball ? peak : 2.1)
    }
    // A paused doubles frame may have players on both baselines and no
    // ball. Framing only the centroid would show an empty net.
    if (playback && !real && (!opts.playing || opts.smooth === false) && state.subject?.members) {
      for (const player of state.subject.members) fit(player, 2.3)
    }
    // Frame both ends through the exchange or a gap, without letting
    // the far player force a wider shot than the blind rally view.
    if (state.pair) {
      const limit = Math.min(desired, 0.49)
      for (const player of state.pair) fit(player, 2.55)
      desired = Math.max(desired, limit)
    }
    if (state.handler) fit(state.handler, 2.55)
    if (state.nearest) fit(state.nearest, 2.45)
    state.framing = desired
    if (state.coasting && Number.isFinite(prior.framing)) {
      if (desired > prior.framing) state.framing = desired + (prior.framing - desired) * Math.exp(-state.dt * 3.7)
      // Limit relative zoom per second in both directions, independent of fps.
      if (state.closePlay || watchBasket) {
        const ratio = Math.exp(state.dt * 1.85)
        state.framing = clamp(state.framing, prior.framing / ratio, prior.framing * ratio)
      }
      if ((real || state.closePlay) && (!opts.playing || state.dt === 0)) state.framing = prior.framing
    }
    scale = normal * state.framing * zoom
    oy += Math.min(height * 0.17, scale * front * 1.02)
  } else {
    // Fit the four corners including a run-off and the back row's headroom
    // at every bearing. Zoom is explicitly allowed to crop that envelope.
    const dx = tennis ? (real ? 4.15 : 4.6) : 1.12,
      dy = tennis ? (real ? 1.5 : 2.2) : 1.25
    const box = []
    for (const x of [-dx, w + dx])
      for (const y of [-dy, h + dy]) {
        box.push(screen({ x, y }), screen({ x, y }, 2.2))
      }
    const xs = box.map((p) => p.x),
      ys = box.map((p) => p.y)
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...ys),
      bottom = Math.max(...ys)
    scale = Math.min((width * 0.957) / (right - left), (height * 0.907) / (bottom - top)) * zoom
    ox -= (scale * (left + right)) / 2
    oy -= (scale * (top + bottom)) / 2
  }
  function project(p, z = 0) {
    const u = screen(p, z)
    return { x: ox + u.x * scale, y: oy + u.y * scale, k: u.k * scale }
  }
  const place = (p) => project(p)
  function unproject(p) {
    const px = (p.x - ox) / scale,
      py = (p.y - oy) / scale
    const d = distance * tilt + py * front
    if (d <= 1e-6) return null
    const ry = (py * distance) / d,
      rx = px * (1 - (ry * front) / distance)
    return { x: at.x + cs * rx - sn * ry, y: at.y + sn * rx + cs * ry }
  }
  const showBall =
    playback && state.play && located(ball) && !(watchBasket && ball.source === 'synthetic' && ball.estimated)
  const uncertain = showBall && tennis && !ball.aerial && ball.projection === 'floor-ray' && !inTennisView(ball)
  const ballEdge = showBall ? edgeMarker(width, height, project(ball, ballHeight), uncertain) : null
  // Draw only a screen-space offset. Do not feed an apparent position
  // back into the camera, a shadow, player poses or a trail.
  let rimPoint
  if (!tennis && view.rimCue && Math.abs(cs) > 0.5) {
    const { hoop, dx, dy } = view.rimCue
    const p = project(hoop, 3.05)
    const diameter = p.k * 0.45
    rimPoint = { x: p.x + dx * diameter * Math.sign(cs), y: p.y + dy * diameter, k: p.k }
  }
  return {
    ...state,
    rimPoint,
    ballUncertain: uncertain || !!rimPoint,
    ballEdge,
    real,
    playback,
    sport,
    width,
    height,
    scale,
    ox,
    oy,
    bearing,
    elevation,
    zoom,
    place,
    project,
    unproject,
    depth
  }
}

export function actorAt(board, p, players) {
  let hit = null,
    score = Infinity
  for (const q of players) {
    if (q.estimated || !located(q)) continue
    const a = board.place(q),
      b = board.project(q, 1.85)
    const dx = b.x - a.x,
      dy = b.y - a.y
    const part = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(0.01, dx * dx + dy * dy), 0, 1)
    const d = Math.hypot(p.x - a.x - dx * part, p.y - a.y - dy * part) / Math.max(14, a.k * 0.53)
    if (d <= 1 && (d < score || (d === score && board.depth(q) > board.depth(hit)))) {
      score = d
      hit = q
    }
  }
  return hit
}
