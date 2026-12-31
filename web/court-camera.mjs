// All distances are in court metres. Project display data only. Corrections
// use the inverse on the floor, never the apparent height of a marker.
import { courtShapes } from './court-schema.mjs'
import { clamp, located, one } from './court-math.mjs'

const rad = Math.PI / 180
const bounded = (value, fallback, low, high) => (Number.isFinite(value) ? clamp(value, low, high) : fallback)

function framing(sport, view, opts) {
  const { frame, time } = view
  const [w, h] = courtShapes[sport].size
  const tennis = sport === 'tennis'
  const mode = opts.camera
  // Keep both ends in view for a selected player. After a detection gap
  // the ball can reappear on the opposite baseline without warning.
  const broadcast = mode === 'real' && !tennis && opts.smooth !== false && !opts.focus
  const isNear = mode === 'follow' || broadcast
  const centre = { x: w / 2, y: h / 2 }
  const dx = tennis ? 5.65 : 1.5,
    dy = tennis ? 2.9 : 1.4
  const allowed = (q) => located(q) && q.x >= -dx && q.x <= w + dx && q.y >= -dy && q.y <= h + dy
  const focused = opts.focus && one(frame, opts.focus)
  const ball = allowed(frame.ball) ? frame.ball : null
  const handler = one(frame, frame.control || frame.contact?.id)
  const visible = frame.players.filter(allowed)
  const group = visible.length
    ? {
        members: visible,
        x: visible.reduce((s, p) => s + p.x, 0) / visible.length,
        y: visible.reduce((s, p) => s + p.y, 0) / visible.length
      }
    : null
  const subject = allowed(focused) ? focused : ball || (allowed(handler) ? handler : group)
  let at = centre
  const last = opts.priorCamera
  const dt = time - (last?.time ?? -Infinity)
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
    opts.playing &&
    opts.smooth !== false &&
    !view.decision
  const direct = subject && subject !== group
  const holding =
    coasting &&
    ((!direct && time - last.lastSeen < 0.48) ||
      (opts.focus && last.tracking === opts.focus && subject !== focused && time - last.lastSeen < 0.32))
  const lastSeen = direct && !holding ? time : coasting ? last.lastSeen : -Infinity
  if (isNear && frame.status === 'play') {
    const target = subject || centre
    const insetX = tennis ? -1.4 : broadcast ? 6.6 : 4
    const insetY = tennis ? -0.2 : broadcast ? 4 : 1.5
    // A little look room keeps the goal, net or next passing lane in shot.
    at = {
      x: clamp(target.x, insetX, w - insetX),
      y: clamp(target.y, insetY, h - insetY)
    }
    if (coasting) {
      // Do not recenter on all players for a few missing ball detections.
      // Bound travel in metres per second, independent of refresh rate.
      const response = broadcast && direct ? 5 : direct ? (subject === ball ? 12 : 8) : 1.65
      const distance = Math.hypot(at.x - last.at.x, at.y - last.at.y)
      const maxStep = (direct ? (tennis ? 36 : 18) : 7) * dt
      const fraction = holding ? 0 : Math.min(1 - Math.exp(-dt * response), maxStep / Math.max(distance, 1e-7))
      at = { x: last.at.x + (at.x - last.at.x) * fraction, y: last.at.y + (at.y - last.at.y) * fraction }
    }
  }
  const tracking = !isNear || !subject ? null : subject.id || (subject === ball ? 'ball' : 'group')
  return {
    mode,
    isNear,
    at,
    w,
    h,
    time,
    scene: frame.scene,
    attack: frame.attack,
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
  const state = framing(sport, view, opts)
  const { at, w, h } = state
  const near = state.isNear
  const real = state.mode === 'real'
  // The analysis desk also interpolates playback. It supplies a comparison
  // mode (including false when idle), while the watch miniature shares only
  // its sampled view. Keep desk markers and correction targets unchanged.
  const analysis = opts.compare !== undefined || opts.design || opts.place || view.decision
  const playback = real || (!!opts.playback && !analysis)
  const tennis = sport === 'tennis'
  const bearing = bounded(
    opts.bearing,
    real ? (tennis ? 90 : -13) : playback ? (tennis ? -16 : -12) : 0,
    -180,
    180
  )
  const elevation = bounded(opts.altitude, real ? (tennis ? 20 : 27) : playback ? (near ? 30 : 40) : 38, 18, 68)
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
    const lost = Math.max(0, state.time - state.lastSeen - 0.48)
    let desired = opts.playing ? 1 - (1 - Math.exp(-lost * 1.55)) * 0.53 : 1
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
    if (state.subject && !state.subject.members)
      fit(state.subject, state.tracking === 'ball' ? Math.max(0, state.subject.z || 0) : 2.1)
    // A paused doubles frame may have players on both baselines and no
    // ball. Framing only the centroid would show an empty net.
    if (playback && (!opts.playing || opts.smooth === false) && state.subject?.members) {
      for (const player of state.subject.members) fit(player, 2.3)
    }
    const easing = state.coasting && Number.isFinite(prior.framing) && desired > prior.framing
    state.framing = easing ? desired + (prior.framing - desired) * Math.exp(-state.dt * 3.7) : desired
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
  return {
    ...state,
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
