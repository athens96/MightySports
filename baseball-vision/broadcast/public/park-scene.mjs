import {
  playerPath,
  presentation,
  ballPath,
  fieldFlights,
  LiveReferences,
  calibrationOpacity,
  followDisplay
} from './park-motion.mjs'
import { boxLayout } from './box-path.mjs'
import { feetSlide } from './slide-pose.mjs'
import { pitchCue } from './park-pose.mjs'
import { actorPath, motionEnd } from './pitcher-tail.mjs'
import { flightGap } from './return-path.mjs'
import { afterCameraCut, windowPosition } from './plate-window.mjs'
import { sideAt } from './uniform-evidence.mjs'
import { fieldNumberAt } from './field-number.mjs'

// Stadium coordinates use x toward first base, y up and z toward centre field.
// A broadcast camera is not calibrated. Only the screen pixels and their
// timestamps are observations. None of these display estimates are recorded.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const lerp = (a, b, t) => a + t * (b - a)
export const base = 19.4
export const mound = 18.45
export const bases = [
  [0, 0],
  [base, base],
  [0, 2 * base],
  [-base, base]
]

// Use only landmark-calibrated players. Keep the current framing during a
// small wobble but release it as soon as the view becomes camera-relative.
export function nearBase(scene, previous = null) {
  const movers = scene.people.filter(
    (p) => p.role === 'moving' || (p.role === 'player' && p.squad === 'defense')
  )
  if (
    !movers.length &&
    !scene.ball.length &&
    scene.people.every((p) => p.role === 'baseUmpire') &&
    scene.people.length
  )
    return 1
  if (
    !movers.length ||
    movers.some((p) => p.layout !== 'diamond') ||
    (scene.ball.length && scene.ball.at(-1).layout !== 'diamond')
  )
    return null
  const distance = (p, i) => Math.hypot(p.x - bases[i][0], p.z - bases[i][1])
  const ballNear = (i) => !scene.ball.length || distance(scene.ball.at(-1), i) < 13
  if (previous != null && ballNear(previous) && movers.every((p) => distance(p, previous) < 14))
    return previous
  const bag = bases.findIndex(
    (_, i) =>
      ballNear(i) && movers.some((p) => distance(p, i) < 10) && movers.every((p) => distance(p, i) < 13)
  )
  return bag < 0 ? null : bag
}

// Only tighten the follow camera for calibrated zooms. A second moving
// player or ball near the edge of the frame takes priority over the crop.
export function baseDetail(scene, bag, previous = false) {
  if ((bag !== 2 && bag !== 3) || !scene.people.some((p) => p.zoomBase === bag)) return false
  const [x, z] = bases[bag],
    limit = (bag === 2 ? 10.1 : 6.05) + (previous ? 0.56 : 0)
  return (
    scene.people.every((p) => p.layout === 'diamond' && Math.hypot(p.x - x, p.z - z) < limit) &&
    scene.ball.every((p) => p.layout === 'diamond' && Math.hypot(p.x - x, p.z - z) < limit)
  )
}

export function fieldPoint(p) {
  if (p.diamond) {
    // Invert the two foul-line directions, correcting for the estimated
    // change in scale with depth. A fit belongs to this frame only.
    const [hx, hy, ux, uy, vx, vy, w] = p.diamond
    let dx = p.x - hx,
      dy = (p.foot ?? p.y) - hy
    if (p.diamond.length === 14) {
      // Third stays on the foul line even as the camera slews and the
      // line steepens. Re-anchor the local offset on its wide-shot axis.
      const [, , cx, cy, zoom, , angle] = p.diamond.slice(7)
      const scale = 1000 / zoom,
        u = (p.x - cx) * scale
      const r = (2 * base) / mound,
        ratio = (r * (3.85 * w - uy - vy)) / (3.85 * w - r * vy)
      dx = ratio * vx + u
      dy = ratio * vy + ((p.foot ?? p.y) - cy) * scale + u * (vy / vx - angle / 1000)
    } else if (p.diamond.length >= 9) {
      // Under a high backstop camera the distance from mound to second
      // is compressed. Use the bag to determine foreshortening per shot.
      const [bx, by, cx, cy, zoom] = p.diamond.slice(7)
      // In a continuous zoom, map feet back to the measured wide shot.
      // The moving camera is centred on the bag, not the player.
      if (zoom) {
        dx = bx - hx + ((p.x - cx) * 1000) / zoom
        dy = by - hy + (((p.foot ?? p.y) - cy) * 1000) / zoom
      }
      const r = dy / (by - hy)
      const m = (uy + vy) / (by - hy)
      const curve = ((2 * base * m) / mound - 1) / (1 - m)
      const k = (2 * base) / Math.max(0.5, 1 + curve * (1 - r))
      const slope = Math.abs((uy + vy) / (ux - vx))
      const x = ((dx - r * (bx - hx)) * k * slope) / (hy - by)
      return { x: clamp(x, -60, 60), y: 0, z: clamp(r * k, -5, 111), ms: p.ms, layout: 'diamond' }
    }
    const depth = Math.max(0.2, 1 + (dy - uy - vy) / (3.85 * w))
    const k = mound / (2 * depth * (ux * vy - uy * vx))
    const a = (dx * vy - dy * vx) * k,
      b = (dy * ux - dx * uy) * k
    const z = clamp(a + b, -5, 111)
    const span = Math.min(z + 12, 69, Math.sqrt((115 - z) * 110))
    return { x: clamp(a - b, -span, span), y: 0, z, ms: p.ms, layout: 'diamond' }
  }
  const u = p.x - (p.pan?.[0] ?? 0)
  const v = p.y - (p.pan?.[1] ?? 0)
  // Approximate the perspective of a high camera behind home. Compress
  // off-screen positions during long pans rather than wrapping at the fence.
  const depth = clamp((540 - v) / 540, 0, 1)
  const z = 3 + (105 * depth) / (2.1 - depth * 1.1)
  const x = Math.tanh((u - 480) / 440) * Math.min(z + 9, 72)
  return { x, y: 0, z: Math.min(z, 113 - 0.009 * x * x), ms: p.ms, layout: 'relative' }
}

// A player viewed from behind can have very little horizontal ankle
// separation. Check a continuous chain of observed poses against first
// base, including a short run-through. No synthetic steps or bag contact.
export function firstApproach(points, legMotion = false) {
  let trail = [],
    best
  for (const p of points) {
    if (!p.diamond || p.foot == null) {
      trail = []
      continue
    }
    if (!p.joints) continue
    const { x, z } = fieldPoint(p)
    const along = (x + z - 2 * base) / Math.SQRT2
    const side = (z - x) / Math.SQRT2
    if (Math.abs(side) > 1.75 || along < -11 || along > 5) {
      trail = []
      continue
    }
    const prev = trail.at(-1)
    if (prev && (p.ms - prev.ms > 210 || p.ms <= prev.ms || Math.abs(along - prev.along) > 3.1)) trail = []
    trail.push({ ms: p.ms, along, side })
    if (trail.length < 6) continue
    const idx = trail.slice(0, -5).reduce((a, b, i) => (b.along < trail[a].along ? i : a), 0)
    const start = trail[idx]
    const dt = p.ms - start.ms
    const gain = along - start.along
    // Score strips may hide the feet until the final steps. In such a
    // short approach require sustained leg motion and a tight corridor.
    const short =
      legMotion &&
      dt >= 600 &&
      start.along <= -1.8 &&
      along >= -0.8 &&
      Math.abs(side) <= 0.35 &&
      gain >= 1.8 &&
      trail.length - idx >= 7 &&
      trail.slice(idx).every((q) => Math.abs(q.side) <= 0.8) &&
      trail.slice(idx).filter((q) => Math.abs(q.side) < 0.5).length >= (trail.length - idx) * 0.7
    if (
      dt < 420 ||
      (start.along > -1.7 && !(start.along <= -1.25 && along >= 1.75)) ||
      along < -2.5 ||
      (!short && gain < 3.6) ||
      gain > dt * 0.014 ||
      gain < dt * 0.002
    )
      continue
    const back = trail
      .slice(idx + 1)
      .reduce((s, v, i) => s + Math.max(0, trail[i + idx].along - v.along - 0.45), 0)
    if (back > gain * 0.33) continue
    const nearest = trail
      .slice(idx)
      .reduce((a, b) => (Math.hypot(a.along, a.side) < Math.hypot(b.along, b.side) ? a : b))
    if (Math.abs(nearest.along) > 2.5) continue
    const d = Math.hypot(nearest.along, nearest.side)
    if (!best || d < best.d) best = { d, ms: nearest.ms, from: start.ms, until: p.ms }
  }
  if (best) return { ms: best.ms, from: best.from, until: best.until }
}

// The fielder can occlude the arriving runner. If a new track starts by
// the bag and runs straight on, index only the visible exit. Do not stitch
// identities across the overlap or attach a second player to this cue.
export function firstExit(points) {
  let run = []
  for (const p of points) {
    if (!p.diamond || p.foot == null) {
      run = []
      continue
    }
    if (!p.joints) continue
    const { x, z } = fieldPoint(p)
    const along = (x + z - 2 * base) / Math.SQRT2,
      side = (z - x) / Math.SQRT2
    const last = run.at(-1),
      step = last && along - last.along
    if (last && (p.ms <= last.ms || p.ms - last.ms > 210 || step < -0.25 || step > 2.4)) run = []
    if (Math.abs(side) > 0.95 || along < -0.5 || along > 5.5) {
      run = []
      continue
    }
    if (Math.hypot(along, side) <= 0.5 && (!run.length || along < run[0].along)) run = []
    if (!run.length && Math.hypot(along, side) > 0.5) continue
    run.push({ ms: p.ms, along })
    const dt = p.ms - run[0].ms,
      gain = along - run[0].along
    if (run.length >= 6 && dt >= 500 && gain >= 3.6 && gain >= dt * 0.003 && gain <= dt * 0.012)
      return run[0].ms
  }
}

function stance(p, role, side, catcherX = 480, reverse = false) {
  const s = (i) => p.joints?.[i] ?? -1
  const valid = (...indices) => indices.every((i) => s(i) >= 0)
  const torso = valid(1, 13) ? Math.max(12, Math.abs(s(13) - s(1))) : 65
  const knees = valid(17, 19) ? Math.abs(s(17) - s(19)) : 0
  const reach = valid(8, 10) ? Math.abs(s(8) - s(10)) : 0
  const facing = reverse ? -1 : 1
  const hand = valid(8, 10) ? (facing * ((s(8) + s(10)) / 2 - p.x)) / torso : 0
  const lift = clamp(knees / torso, 0, 1)
  const arms = clamp(reach / (torso * 2), 0, 1)
  const lean = valid(0, 12) ? clamp((facing * (s(0) - s(12))) / torso, -1, 1) : 0
  const pose = { arms, lift, lean, hand: clamp(hand, -1, 1) }
  const t = { ms: p.ms, y: 0, ...pose }
  // Keep the wrist height and signed shoulder span for the watch rig.
  // Missing wrists must not look like a sudden drop to the waist.
  if ((role === 'batter' || role === 'pitcher') && valid(0, 1, 2, 3, 13)) {
    if (role === 'batter') t.shoulderSpan = clamp(facing * (s(2) - s(0)) / torso, -1, 1)
    if (valid(8, 9, 10, 11)) {
      const high = role === 'pitcher' ? Math.min(s(9), s(11)) : (s(9) + s(11)) / 2
      t.wristY = clamp(((s(1) + s(3)) / 2 - high) / torso, -1, 1)
    }
  }
  if (role === 'baseUmpire') {
    // The bag often leaves the shot before the signal. Use a fixed
    // display anchor beyond first. Only the arm movement comes from video.
    const h = Math.max(70, 2 * (p.foot - p.y))
    const handPose = (i, side) => {
      if (!valid(i, i + 1, i + 8, i + 9)) return [0.14, 0.06]
      const dx = (side * (s(i + 8) - s(i))) / h
      const dy = (s(i + 9) - s(i + 1)) / h
      return [clamp(0.13 + dx * 1.45, 0.05, 0.46), clamp(0.43 - dy * 1.65, 0.035, 0.54)]
    }
    const [leftX, leftY] = handPose(s(0) > s(2) ? 2 : 0, -1)
    const [rightX, rightY] = handPose(s(0) > s(2) ? 0 : 2, 1)
    return { ...t, x: base + 3.7, z: base + 5.6, layout: 'firstSignal', leftX, leftY, rightX, rightY }
  }
  if (role === 'pitcher') return { ...t, x: -lean * 0.7, z: mound - 1.7 * arms }
  if (role === 'umpire') {
    const raised = valid(1, 3, 9, 11) ? clamp((s(1) + s(3) - s(9) - s(11)) / (torso * 2), 0, 1) : 0
    return { ...t, x: side * (1 + clamp(Math.abs(p.x - catcherX) / 95, 0, 1)), z: -4.1, raised }
  }
  if (role === 'catcher') {
    const glove = valid(1, 9) ? clamp((s(1) - s(9)) / torso, -1, 0.55) : -0.4
    const reach = valid(8) ? clamp((p.x - s(8)) / torso, -1, 1) : -0.3
    return { ...t, x: -lean * 0.4, z: -2.4, glove, reach }
  }
  if (role === 'batter') return { ...t, x: side * 3.2 - lean * 0.45, z: 0.5 }
  if (role === 'moving' && p.outline) {
    const [w, h] = p.outline
    return { ...pose, ...fieldPoint(p), dive: clamp((w / h - 1.13) / 1.51, 0.13, 1) }
  }
  return { ...pose, ...fieldPoint(p) }
}

// A detector can recognise the same pan using a bright and then a
// faint ball. Keep the archive unchanged and fit one display-only camera
// motion through intervals without high-contrast background landmarks.
function orientPan(points) {
  const velocities = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i]
    const dt = b.ms - a.ms
    if (dt <= 0 || dt > 200) return points
    const v = ((b.pan?.[0] ?? 0) - (a.pan?.[0] ?? 0)) / dt
    if (Math.abs(v) > 0.24) velocities.push(v)
  }
  if (!velocities.length) return points
  const rate = clamp(velocities.sort((a, b) => a - b)[velocities.length >> 1], -1.5, 1.5)
  if (velocities.some((v) => v * rate < 0)) return points
  let x = points[0].pan?.[0] ?? 0
  return points.map((p, i) => {
    if (!i) return p
    const a = points[i - 1],
      dt = p.ms - a.ms
    const delta = (p.pan?.[0] ?? 0) - (a.pan?.[0] ?? 0)
    x += dt * (Math.abs(delta) < dt * 0.22 ? rate : clamp(delta / dt, -1.6, 1.6))
    return { ...p, pan: [x, p.pan?.[1] ?? 0] }
  })
}
// An anchor can orient preceding measurements only within the same
// continuous path. A relative point never participates in baseCues.
function ballGround(p, anchor, pan) {
  if (p.diamond || !pan) return fieldPoint(p)
  if (!anchor) {
    const q = fieldPoint(p)
    q.x = Math.tanh((p.x - (p.pan?.[0] ?? 0) - 480) / 740) * Math.min(30, q.z + 9)
    return q
  }
  if (anchor.ms <= p.ms || anchor.ms - p.ms > 800) return fieldPoint(p)
  const x = p.x - (p.pan?.[0] ?? 0) + (anchor.pan?.[0] ?? 0)
  const y = p.y - (p.pan?.[1] ?? 0) + (anchor.pan?.[1] ?? 0)
  return { ...fieldPoint({ x, y, ms: p.ms, diamond: anchor.diamond }), layout: 'relative' }
}
// The centre-field camera looks towards home. Preserve the horizontal and
// vertical changes in its stabilised image. Depth is not observable from
// this single view. Reserve a short, bounded strip in front of home for the
// diagram and never continue it into the next camera or infer a landing spot.
function outgoing(points) {
  const first = points[0]
  const u = (p) => p.x - (p.pan?.[0] ?? 0)
  const v = (p) => p.y - (p.pan?.[1] ?? 0)
  return points.map((p) => {
    const x = (u(first) - u(p)) / 42
    const up = (v(first) - v(p)) / 42
    const depth = Math.min(10, (p.ms - first.ms) * 0.034)
    return {
      ms: p.ms,
      x: clamp(x, -10, 10),
      z: depth,
      y: clamp(0.95 + up + 0.14 * depth, 0.09, 9),
      layout: 'contact'
    }
  })
}
export const plateGuide = { width: 0.44, height: 0.66, center: 0.95 }
function flight(points, kind, view, trackingPan, window, afterCut, smooth = false, live = false) {
  if (kind === 'contact') return outgoing(points)
  if (kind === 'return') {
    // The return starts at home. Scale screen direction and measured rise
    // relative to that point. Depth is schematic, with no target or catch.
    const a = points[0]
    let segment = 0
    return points.map((p, i) => {
      if (i && p.ms - points[i - 1].ms > 140) segment++
      const dx = a.x - p.x,
        dt = (p.ms - a.ms) / 1000
      return {
        ms: p.ms,
        x: dx * 0.015,
        y: clamp(1.6 + (a.y - p.y) * 0.012, 0.18, 6),
        z: Math.min(mound + 2, -1.7 + Math.sqrt(Math.max(0, (dt * 18) ** 2 - (dx * 0.015) ** 2))),
        layout: 'return' + segment
      }
    })
  }
  if (trackingPan && points.some((p, i) => i && p.ms - points[i - 1].ms > 200)) trackingPan = false
  if (trackingPan && !live) points = orientPan(points)
  const anchor = trackingPan ? points.find((p) => p.diamond && (!live || p.ms - points[0].ms <= 145)) : null
  const first = points[0],
    end = points.at(-1)
  const duration = Math.max(1, end.ms - first.ms)
  // A shot that starts with the pitch already in flight cannot support
  // a full mound-to-plate replay. Fit just the observed tail into a
  // schematic 430 ms delivery. Do not extrapolate any earlier samples.
  const fraction = afterCut ? Math.min(1, duration / 430) : smooth ? Math.min(1, duration / 355) : 1
  // Place a schematic plane at home. Screen-right in a centre-field
  // camera points toward third base. The television rectangle supplies
  // relative position, never a metric calibration or an adjudication.
  const position = kind === 'pitch' && windowPosition(window, points)
  const tx = position ? -position.u * plateGuide.width : 0
  const ty = position ? Math.max(0.08, plateGuide.center - position.v * plateGuide.height) : plateGuide.center
  return points.map((p) => {
    const f = (p.ms - first.ms) / duration
    // The short observed segment determines timing and curvature. The
    // release and plate anchors are schematic, not a velocity measurement.
    const bend = 4 * f * (1 - f)
    const lateral = clamp((lerp(first.x, end.x, f) - p.x) / 25, -1, 1)
    const rise = clamp((lerp(first.y, end.y, f) - p.y) / 35, -1, 1)
    if (kind === 'pitch' || kind === 'repeat' || (view === 'mound' && kind !== 'throw'))
      return {
        ms: p.ms,
        x: lateral + lerp(tx, Math.sign(480 - first.x) * 0.7, (1 - f) * fraction),
        y: Math.max(0.07, lerp(ty, 2.1, (1 - f) * fraction) + 0.2 * bend * fraction + 0.45 * rise),
        z: (mound - 1.4) * (1 - f) * fraction,
        ...(position ? { guide: true } : {})
      }
    if (view === 'batterClose' || view === 'pitcherClose') {
      return {
        ms: p.ms,
        x: (p.x - 480) / 74,
        z: (view === 'batterClose' ? 0 : mound) + 1 - 2 * f,
        y: 0.25 + (540 - p.y) / 120
      }
    }
    const ground = ballGround(p, anchor, trackingPan)
    const y = kind === 'throw' ? 1.5 + 4.9 * (duration / 1000) ** 2 * f * (1 - f) : 0.35
    return { ...ground, y: clamp(y + rise, 0.15, 9) }
  })
}

// Only bridge adjacent measurements. The 2D evidence view keeps the exact
// input points. Rebuilding from the requested time also supports reverse seeks.
function contiguous(a, b, gap) {
  return !b.cut && b.ms - a.ms <= (gap || 200) && a.layout === b.layout
}
function trail(points, ms, hold, gap = 0, flowing = false) {
  const end = points.findLastIndex((p) => p.ms <= ms)
  if (end === -1) return []
  const continues = flowing && points[end + 1] && contiguous(points[end], points[end + 1], gap)
  if (!continues && ms - points[end].ms >= hold) return []
  if (
    gap &&
    points[end + 1] &&
    !points[end + 1].transition &&
    !contiguous(points[end], points[end + 1], gap) &&
    ms - points[end].ms >= 33
  )
    return []
  let start = end
  while (start && contiguous(points[start - 1], points[start], gap) && points[start - 1].ms >= ms - 850) start--
  const path = points.slice(start, end + 1)
  const a = points[end],
    b = points[end + 1]
  if (b && ms > a.ms && (b.transition || contiguous(a, b, gap))) {
    const t = (ms - a.ms) / (b.ms - a.ms)
    const point = { ms, layout: a.layout }
    if (b.transition || a.estimated || b.estimated) point.estimated = true
    if (flowing && b.ms - a.ms > 105) {
      point.estimated = true
      point.opacity = 1 - 0.25 * Math.sin(Math.PI * t)
    }
    if (a.guide && b.guide) point.guide = true
    for (const key of [
      'x',
      'y',
      'z',
      'arms',
      'lift',
      'moundStep',
      'moundBend',
      'lean',
      'hand',
      'shoulderSpan',
      'wristY',
      'glove',
      'reach',
      'raised',
      'leftX',
      'leftY',
      'rightX',
      'rightY',
      'dive',
      'seated'
    ])
      if (a[key] != null && b[key] != null) point[key] = lerp(a[key], b[key], t)
    path.push(point)
  }
  return path
}

function flightTrail(track, ms, kind, smooth, source, live = false) {
  const linger = kind === 'return' ? 83 : smooth && kind === 'flight' ? 138 : 400
  const positions = smooth ? ballPath(track, kind, source, live) : track
  const alpha = smooth ? calibrationOpacity(positions, ms, 0.055) : 1
  if (alpha <= 0) return []
  const path = trail(positions, ms, linger, flightGap(kind) || (smooth ? 200 : 0), smooth && kind !== 'return')
  if (smooth && path.length) {
    const p = path.at(-1)
    const age = ms - p.ms
    if (age > 0 || alpha < 1) {
      const opacity = 1 - clamp((age - 34) / Math.max(1, linger - 34), 0, 1) ** 1.5
      path[path.length - 1] = { ...p, opacity: alpha * opacity * (p.opacity ?? 1), estimated: true }
    }
  }
  return path
}

// Camera-relative estimates for a batter leaving the box. A center-field
// shot faces home, so right and left are reversed. Preserve the measured
// displacement after camera motion, without snapping to a base or a lane.
function departing(p, origin, side) {
  const point = stance(p, 'moving', side)
  if (p.diamond) return point
  const scale = 1.8 / clamp(2 * ((origin.foot ?? origin.y + 85) - origin.y), 80, 325)
  const u = p.x - (p.pan?.[0] ?? 0) - origin.x + (origin.pan?.[0] ?? 0)
  const v = (p.foot ?? p.y) - (p.pan?.[1] ?? 0) - (origin.foot ?? origin.y) + (origin.pan?.[1] ?? 0)
  return { ...point, x: side * 3.2 - scale * u, z: clamp(0.5 + scale * v * 6, -4, 20), layout: 'plate' }
}

// A one-pixel vertical wobble at second is magnified by the camera's
// shallow angle. Use the median depth among recent measured points, with
// no look-ahead and no changes to the source coordinates or timings.
export function secondDepth(samples) {
  return samples.map((p, i) => {
    const z = samples
      .slice(Math.max(0, i - 4), i + 1)
      .filter((q) => p.layout === q.layout && p.ms - q.ms <= 167)
      .map((q) => q.z)
      .sort((a, b) => a - b)
    return { ...p, z: z[z.length >> 1] }
  })
}
// At a shallow angle two pixels of foot or chalk jitter can be metres
// on the ground. Smooth only the drawn model. Gaps and coordinate changes
// restart this display filter and the cue logic still uses source samples.
function steadyInfield(path, samples) {
  let prev,
    vx = 0,
    vz = 0
  return path.map((p, i) => {
    const dt = prev ? p.ms - prev.ms : 0
    if (!dt || dt > 185 || p.layout !== prev.layout || !(samples[i].diamond?.length >= 9)) {
      vx = vz = 0
      return (prev = p)
    }
    const gain = 1 - Math.exp(-dt / 56)
    const smooth = (delta, v) => clamp(v * dt * (1 - gain) + gain * delta, -0.0125 * dt, 0.0125 * dt)
    const dx = smooth(p.x - prev.x, vx)
    const q = samples[i]
    // A foreground body may cover the shoes and shrink the pose box
    // during a zoom. Reduce depth sensitivity to this particular sample.
    const partial =
      q.diamond?.length === 13 &&
      !p.dive &&
      !p.seated &&
      q.joints &&
      (q.joints[20] < 0 || q.joints[22] < 0) &&
      q.foot - q.y < q.diamond[6] * q.diamond[11] * 0.000095
    const dz = clamp(
      vz * dt + (partial ? 0.11 : gain) * clamp(p.z - prev.z - vz * dt, -0.012 * dt, 0.012 * dt),
      -0.0085 * dt,
      0.0085 * dt
    )
    vx = 0.62 * vx + (0.38 * dx) / dt
    vz = 0.62 * vz + (0.38 * dz) / dt
    return (prev = { ...p, x: prev.x + dx, z: prev.z + dz })
  })
}
// A single grip position cannot distinguish motion from a stationary
// guard. Retain only the observed extent in this shot, tapering old
// samples before they leave the existing 850 ms trail.
function handRange(role, side, path) {
  const last = path.at(-1)
  if (!last) return
  let forward = side * last.hand
  let extent = 0
  const pitcher = role === 'pitcher'
  for (let i = path.length - 1; i >= 0; i--) {
    const q = path[i]
    if (!pitcher && q.wristY == null) break
    forward = Math.max(forward, side * q.hand)
    const age = last.ms - q.ms
    const weight = clamp((850 - age) / (pitcher ? 180 : 350), 0, 1)
    extent = Math.max(extent, weight * (pitcher ? q.arms : forward - side * q.hand))
  }
  if (extent > 0) return pitcher ? { armSpread: extent } : { gripTravel: extent }
}

function actor(
  id,
  role,
  points,
  ms,
  batterStart,
  plateOrigin,
  catcherX = 480,
  reverse = false,
  smooth = false,
  fixedSide,
  moundOnly = false
) {
  const side = fixedSide ?? ((plateOrigin ?? points[0]).x < catcherX ? 1 : -1) * (reverse ? -1 : 1)
  const mapped = points.map((p) =>
    plateOrigin ? departing(p, plateOrigin, side) : stance(p, role, side, catcherX, reverse)
  )
  // An oblique view directly measures a step along the home-mound
  // axis. Wrist separation is a poor proxy for travel in this view.
  if (moundOnly) {
    const start = points[0]
    const [, , ax, , bx, , width] = start.diamond
    const shoulder = (p) => (p.joints[1] + p.joints[3]) / 2
    for (const [i, p] of points.entries()) {
      const pose = mapped[i]
      pose.z = mound + clamp(((p.x - start.x) * mound) / (ax + bx), -2.2, 0.3)
      pose.moundStep = clamp(Math.abs(p.joints[20] - p.joints[22]) / (0.18 * width), 0, 1)
      pose.moundBend = clamp((shoulder(p) - shoulder(start)) / (0.19 * width), 0, 1)
      pose.lift = clamp(Math.abs(p.joints[21] - p.joints[23]) / (0.1 * width), 0, 1)
    }
  }
  const measured = points.some((p) => p.diamond?.length >= 9)
  if (measured && role === 'moving') {
    const sliding = feetSlide(points)
    if (sliding.size) for (const p of mapped) p.seated = sliding.get(p.ms) ?? 0
  }
  const projected = measured ? steadyInfield(secondDepth(mapped), points) : mapped
  const positions = smooth ? playerPath(projected, points, role) : projected
  const alpha = smooth ? calibrationOpacity(positions, ms, 0.011) : 1
  if (alpha <= 0) return null
  const path = trail(positions, ms, 450, smooth ? 420 : 0)
  if (!path.length) return null
  const p = path.at(-1)
  // Anchor the joint window to the last displayed pose, not the fading
  // trail. A held sample must not change posture as its history expires.
  const hands = role === 'batter' || role === 'pitcher'
    ? handRange(role, side, p.ms === ms ? path : trail(positions, p.ms, 450, smooth ? 420 : 0))
    : null
  const from = path.find((q) => q.ms >= p.ms - 210) ?? p
  const dx = p.x - from.x,
    dz = p.z - from.z
  const running = role === 'moving' && Math.hypot(dx, dz) > 0.18
  const speed = (Math.hypot(dx, dz) * 1000) / Math.max(65, p.ms - from.ms)
  const drive = running ? clamp((speed - 0.75) / 4.8, 0, 1) * clamp((220 - ms + p.ms) / 160, 0, 1) : 0
  const axes = measured && points.findLast((q) => q.ms <= ms)?.diamond
  const direction = p.seated
    ? Math.atan2(Math.min(-0.18, dx), clamp(dz, -Math.abs(dx), Math.abs(dx)))
    : p.dive
      ? dx > 0
        ? Math.PI / 2
        : -Math.PI / 2
      : running
        ? Math.atan2(dx, dz)
        : role === 'batter'
          ? -Math.sign(p.x) * 1.3
          : role === 'baseUmpire'
            ? Math.PI + 0.42
            : role === 'catcher' || role === 'umpire'
              ? 0
              : Math.PI
  return {
    ...p,
    ...hands,
    ...(smooth ? presentation(path, ms) : {}),
    ...(alpha < 1 ? { estimated: true, opacity: alpha } : {}),
    role,
    id,
    direction,
    running,
    drive,
    path: role === 'moving' ? path : [],
    ...(axes?.length >= 13 ? { zoomBase: axes.length === 14 ? 3 : 2, hiddenBase: !!axes[12] } : {}),
    ...(batterStart ? { fromBatter: true } : {})
  }
}

export function roleOf(e) {
  if (e.kind === 'moundMotion') return 'pitcher'
  if (e.kind === 'baseSignal') return 'baseUmpire'
  if (e.kind === 'pitch' || e.kind === 'repeat' || e.kind === 'finish' || e.view === 'pitcherClose')
    return 'pitcher'
  if (e.kind === 'swing' || e.kind === 'bunt' || e.kind === 'contact' || e.view === 'batterClose')
    return 'batter'
  return e.kind === 'run' ? 'moving' : 'player'
}

// A measured segment is visible for one source frame, never across a
// gap. Only the rig estimates the grip and the rest of the shaft.
export function batAt(events, ms) {
  for (const e of events) {
    if (e.kind !== 'bunt' || e.review === 'reject') continue
    const sample = e.bat?.findLast((p) => p.ms <= ms)
    if (sample && ms - sample.ms < 34) return sample
  }
}
function buntPose(item, sample) {
  if (!item || item.role !== 'batter' || !sample) return
  const length = Math.abs(sample.x2 - sample.x)
  const tilt = Math.atan2(sample.y - sample.y2, length)
  item.bunt = { tilt, ms: sample.ms }
}

// The measured shirt centre only supports horizontal movement in this
// fixed view. Use the batter's box and the catcher as display anchors.
// Keep depth fixed. Never extend this path to a base or record a run.
function leavingPlate(e, ms) {
  const ref = boxLayout(e)
  if (!ref) return
  const { x0, target, h, sign } = ref
  const scale = 3.2 / Math.max(Math.abs(x0 - target), 0.54 * h)
  const points = e.batterWalk.map((q) => ({
    ms: q.ms,
    x: clamp((target - q.x) * scale, -10, 10),
    z: 0.5,
    y: 0
  }))
  const path = trail(points, ms, 245)
  if (!path.length) return
  const last = path.at(-1)
  const dx = last.x - (path.find((q) => q.ms >= last.ms - 240)?.x ?? last.x)
  return {
    ...last,
    id: 'batter',
    role: 'moving',
    fromBatter: true,
    walking: true,
    running: Math.abs(dx) > 0.12,
    direction: (sign * Math.PI) / 2,
    path
  }
}

// Keep camera continuity out of the analysis data. A shot timestamp alone
// cannot distinguish different recordings rendered on the same canvas.
const watchReferences = new WeakMap()
const sourceKeys = new WeakMap()
export function watchReference(frame) {
  return watchReferences.get(frame)
}
function referenceFrame(frame, source, side) {
  if (source) {
    if (!sourceKeys.has(source)) sourceKeys.set(source, Symbol())
    watchReferences.set(frame, { key: sourceKeys.get(source), side })
  }
  return frame
}

export function replayScene(events, ms, { smooth = false } = {}) {
  const people = new Map()
  let ball = [],
    start = 0
  for (const e of events) {
    const boundary = e.shotStart ?? (e.kind === 'inplay' && e.signals?.includes('cutToField') ? e.ms : 0)
    if (boundary <= ms) start = Math.max(start, boundary)
  }
  // A discarded detection can still mark a camera cut. Keep the boundary,
  // but don't reconstruct its player, ball or plate-side evidence.
  const observed = events.filter((e) => e.review !== 'reject' && e.startMs >= start && e.startMs <= ms)
  const visible = observed.filter((e) => (e.kind === 'moundMotion' ? e.endMs : motionEnd(e) + 450) >= ms)
  // In the same plate view all runners share the direction and scale of
  // the shot. A subsequent pan or cut uses its own frame of reference.
  const departure = visible.find((e) => e.kind === 'run' && e.signals?.includes('batterRun') && e.player.length)
  // The television camera need not put home plate at image center.
  // Only use a catcher's observed location after it appears in this shot.
  const catcher = visible.findLast((e) => e.platePlayers?.catcher)?.platePlayers.catcher
  const catcherX = catcher?.findLast((p) => p.ms <= ms)?.x
  // Pick a side only with evidence available when the batter arrives.
  // Reusing the current catcher's x would reverse the box when he moves
  // or leaves the picture. Linked runs keep the same point of departure.
  const plateSide = (e, points, at = smooth ? ms : undefined) => {
    if (at == null) return
    const pitch =
      e.related != null && observed.find((a) => a.id === e.related && a.startMs <= at)
    const source = pitch || e
    const earlier =
      source.id != null &&
      observed.find(
        (q) =>
          q.related === source.id &&
          q.startMs <= at &&
          roleOf(q) === 'batter' &&
          q.player.length
      )
    const initial = source.platePlayers?.batter?.[0] ?? points[0]
    const first = earlier && (!initial || earlier.player[0].ms < initial.ms) ? earlier.player[0] : initial
    if (!first || first.ms > at) return
    const reverse = source.backstopHome != null
    const center = source.backstopHome ?? source.platePlayers?.catcher?.findLast((p) => p.ms <= first.ms)?.x ?? 480
    return (first.x < center ? 1 : -1) * (reverse ? -1 : 1)
  }
  function add(item) {
    if (!item) return
    const old = people.get(item.id)
    if (old?.fromBatter || (!item.fromBatter && old?.ms > item.ms)) return
    people.set(item.id, item)
  }
  for (const e of visible) {
    if (e.batterWalk) add(leavingPlate(e, ms))
    for (const [role, points] of Object.entries(e.platePlayers ?? {}))
      add(
        actor(
          role,
          role,
          points,
          ms,
          null,
          null,
          e.backstopHome ?? catcherX,
          e.backstopHome !== undefined,
          smooth,
          role === 'batter' ? plateSide(e, points) : undefined
        )
      )
    if (e.player.length) {
      const role = roleOf(e)
      const batterStart = e === departure ? e.player[0] : null
      const origin =
        role === 'moving' &&
        departure &&
        e.related === departure.related &&
        e.shotStart === departure.shotStart &&
        e.startMs <= departure.endMs &&
        e.endMs >= departure.startMs
          ? departure.player[0]
          : null
      const id = batterStart ? 'batter' : role === 'moving' || role === 'player' ? e.id : role
      const subject = actor(
        id,
        role,
        actorPath(e),
        ms,
        batterStart,
        origin,
        e.backstopHome ?? catcherX,
        e.backstopHome !== undefined || e.kind === 'moundMotion',
        smooth,
        origin ? plateSide(departure, departure.player) : role === 'batter' ? plateSide(e, e.player) : undefined,
        e.kind === 'moundMotion'
      )
      if (subject && role === 'pitcher') {
        const cue = pitchCue(e, subject.ms)
        if (cue) subject.pitchCue = cue
      }
      const side = sideAt(e.uniform, ms)
      if (subject && role === 'baseUmpire' && ms >= e.ms)
        subject.gesture = e.signals.includes('spreadCall') ? '양팔 펼침' : '한 팔 올림'
      if (subject && side) subject.squad = side
      const number = fieldNumberAt(e.fieldNumber, ms)
      if (subject && number) subject.number = number
      add(subject)
    }
  }
  let flights = visible.filter((e) => e.ball.length)
  if (smooth && flights.some((e) => e.kind === 'flight')) {
    const cameras = new Set(flights.filter((e) => e.kind === 'flight').map((e) => e.shotStart))
    const runs = events.filter(
      (e) =>
        e.kind === 'flight' &&
        e.ball.length &&
        cameras.has(e.shotStart) &&
        e.startMs >= start &&
        e.review !== 'reject' &&
        e.endMs >= ms - 4000 &&
        e.startMs <= ms + 1600
    )
    flights = flights.filter((e) => e.kind !== 'flight').concat(fieldFlights(runs))
  }
  for (const e of flights) {
    if (e.ball[0].ms > ms || (smooth && e.releaseAt != null && ms >= e.releaseAt)) continue
    const points = flight(
      e.ball,
      e.kind,
      e.view,
      e.signals?.includes('trackingPan'),
      e.plateWindow?.at <= ms ? e.plateWindow : undefined,
      afterCameraCut(e),
      smooth
    )
    const path = flightTrail(points, ms, e.kind, smooth, e.ball)
    if (path.length && (!ball.length || ball.at(-1).ms <= path.at(-1).ms)) ball = path
  }
  buntPose(people.get('batter'), batAt(visible, ms))
  // Reproduce the opening view on a cold seek. A late hitter determines
  // the stance above but cannot reverse the camera already on the pitcher.
  // Zero selects a view that accommodates either box.
  const pitch = observed.findLast((e) => e.kind === 'pitch')
  const linked = pitch && visible.some((e) => e === pitch || (pitch.id != null && e.related === pitch.id))
  const side = linked ? plateSide(pitch, [], pitch.startMs) ?? 0 : undefined
  const scene = { ms, people: [...people.values()], ball, ...(smooth ? { shot: start, smooth } : {}) }
  return referenceFrame(scene, pitch ?? observed[0], side && -side)
}

function bodySample(p, frame) {
  const joints = p.joints?.slice(5).flatMap((q) => (q.c >= 0.22 ? [q.x, q.y] : [-1, -1]))
  return {
    x: p.x + p.w / 2,
    y: p.y + p.h / 2,
    ms: frame.ms,
    joints,
    foot: p.foot ?? p.y + p.h,
    diamond: p.diamond ?? (p.slide ? undefined : frame.camera?.diamond),
    ...(p.slide === 'headSlide' ? { outline: [p.w, p.h] } : {}),
    pan: p.trackPan ?? [frame.camera?.x ?? 0, frame.camera?.y ?? 0]
  }
}

// A pose-only plate event can precede the first ball by several frames.
// Ease into the load, leaving the fast arm swing for the observed flight.
function liveDelivery(event, item, prior) {
  const cue = pitchCue(event, item.ms)
  if (!cue) return
  const id = event.id ?? event.startMs
  const dt = item.ms - prior?.ms
  const same = prior?.id === id && prior.view === event.view && dt >= 0 && dt <= 250
  const waiting = event.view === 'plate' && !event.ball?.length
  let blend
  if (waiting) {
    if (cue.elapsed > -0.38) cue.elapsed = -0.16 - 0.22 * Math.exp(-(cue.elapsed + 0.38) / 0.22)
    cue.weight *= 0.55
  } else if (same) {
    // Join the measured clock within 90 ms, by release if still ahead.
    // A late first sighting already in follow-through skips the swing.
    blend = prior.waiting ? { ms: prior.ms, cue: prior.cue } : prior.blend
    if (blend) {
      const age = item.ms - blend.ms
      cue.weight = lerp(blend.cue.weight, cue.weight, Math.min(1, age / 90))
      if (cue.elapsed < 0) {
        const duration = Math.min(90, event.ms - blend.ms)
        cue.elapsed = lerp(blend.cue.elapsed, cue.elapsed, Math.min(1, age / duration))
      }
      if (age >= 90) blend = undefined
    }
  }
  // Even a short early ball path can be replaced. Let the corrected
  // clock catch up to the last pose, never keep the old release time.
  if (same) cue.elapsed = Math.max(prior.cue.elapsed, cue.elapsed)
  item.pitchCue = cue
  return { id, view: event.view, ms: item.ms, waiting, blend, cue }
}

// Track confirmation needs several consecutive images. Buffer a short interval
// of metadata so the first visible part of a throw also moves in the inset.
// The worker, video, observations and saved timestamps never wait for this.
export const displayDelay = 300
export class LiveScene {
  frames = []
  #deliveries = new Map()
  #opening = new WeakMap()

  // Store the opening direction with each buffered frame. It must survive
  // eviction of the first sample, but never come from a later detection.
  append(frame) {
    const prev = this.frames.at(-1)
    let side = prev && prev.view === frame.view ? this.#opening.get(prev) : undefined
    if (side == null) {
      const hitter = frame.people.find((p) => p.role === 'batter')
      const catcher = frame.people.find((p) => p.role === 'catcher')
      const center = hitter?.backstopHome ?? (catcher ? catcher.x + catcher.w / 2 : 480)
      side = hitter ? (hitter.x + hitter.w / 2 < center ? -1 : 1) * (hitter.backstopHome != null ? -1 : 1) : 0
    }
    this.#opening.set(frame, side)
    this.frames.push(frame)
  }

  constructor({ smooth = false } = {}) {
    this.smooth = smooth
    this.lastShown = null
    this.references = new LiveReferences()
  }
  setMotion(smooth) {
    if (this.smooth === smooth) return
    this.smooth = smooth
    this.lastShown = null
    this.references = new LiveReferences()
    if (smooth) for (const frame of this.frames) this.references.update(frame, bodySample, fieldPoint)
  }
  reset() {
    this.#deliveries.clear()
    this.lastShown = null
    this.references = new LiveReferences()
    this.frames = []
  }
  update(frame, shownAt = -Infinity) {
    const { frames } = this
    const prev = frames.at(-1)
    if (frame.view === 'blocked' || frame.view === 'other') {
      this.reset()
      return { ms: frame.ms, people: [], ball: [] }
    }
    if (prev && (prev.camera?.start !== frame.camera?.start || frame.ms <= prev.ms || frame.ms - prev.ms > 250))
      frames.length = 0
    if (!frames.length) this.#deliveries.clear()
    if (this.smooth) {
      if (!frames.length) {
        this.lastShown = null
        this.references = new LiveReferences()
      }
      this.references.update(frame, bodySample, fieldPoint)
    }
    this.append(frame)
    const ms = frame.ms - displayDelay
    while (frames.length > 64 || ms - frames[0].ms > 650) frames.shift()
    return this.present(frames.length > 1 ? Math.max(ms, Math.min(shownAt, frame.ms - displayDelay / 2)) : ms)
  }
  present(ms) {
    if (!this.smooth) return this.at(ms)
    if (this.lastShown?.ms === ms && this.lastShown.smooth) return this.lastShown
    const sample = this.at(ms)
    const scene = followDisplay(this.lastShown, sample)
    this.lastShown = scene
    return referenceFrame(scene, this.references, watchReference(sample)?.side)
  }
  at(ms, smooth = this.smooth) {
    const { frames } = this
    const previous = this.#deliveries
    this.#deliveries = new Map()
    const current = frames.findLast((f) => f.ms <= ms)
    const people = []
    if (!current) return { ms: Math.max(0, ms), people, ball: [] }
    // A distant delivery is confirmed only after the step. Render the
    // measured part still in the delay buffer, without feeding roles back.
    const wide = frames.findLast((f) =>
      f.events?.some((e) => e.kind === 'moundMotion' && e.startMs <= ms && ms <= e.endMs)
    )
    if (wide) return replayScene(wide.events.filter((e) => e.kind === 'moundMotion'), ms, { smooth })
    const anchor = frames.findLast((f) => f.people.some((q) => q.batterStart?.ms <= ms))
    const runner = anchor && anchor.ms >= ms - 180 && anchor.people.find((q) => q.batterStart?.ms <= ms)
    const catcher = current.people.find((p) => p.role === 'catcher')
    const catcherX = catcher && catcher.x + catcher.w / 2
    const visible = new Map(current.people.map((p) => [p.id ?? p, p]))
    // The delayed display already has observations on both sides of a
    // dropped detection. Only bridge a short, plausible, same-ID gap.
    const fading = new Map()
    for (let k = frames.indexOf(current) - 1; k >= 0 && ms - frames[k].ms <= (smooth ? 340 : 200); k--) {
      const earlier = frames[k]
      if (earlier.view !== current.view) break
      for (const p of earlier.people) {
        if (p.id == null || visible.has(p.id)) continue
        const next = frames.find(
          (f) =>
            f.ms > ms &&
            f.ms - earlier.ms <= (smooth ? 340 : 200) &&
            (f.view !== current.view || f.people.some((q) => q.id === p.id))
        )
        const q = next?.people.find((q) => q.id === p.id)
        if (
          next &&
          next.view === current.view &&
          q?.role === p.role &&
          Math.hypot(q.x - p.x, q.y - p.y) <= Math.max(44, 1.6 * p.h)
        ) {
          visible.set(p.id, p)
          continue
        }
        const age = ms - earlier.ms
        if (!smooth || next || age >= 160 || !k) continue
        const prior = frames[k - 1]
        if (
          prior.view !== current.view ||
          earlier.ms - prior.ms > 200 ||
          !prior.people.some((q) => q.id === p.id && q.role === p.role)
        )
          continue
        // Never stack a fading shirt on a newly assigned identity.
        if (
          current.people.some(
            (q) =>
              Math.hypot(q.x + q.w / 2 - p.x - p.w / 2, q.y + q.h / 2 - p.y - p.h / 2) <
              Math.max(28, 0.6 * Math.max(p.h, q.h))
          )
        )
          continue
        fading.set(p.id, Math.cos(((Math.PI / 2) * age) / 160) ** 2)
        visible.set(p.id, p)
      }
    }
    for (const p of visible.values()) {
      const found =
        (p.role === 'player' || p.role === 'batter') &&
        frames.some(
          (f) => f.ms >= ms && f.people.some((q) => q.id === p.id && q.role === 'moving' && q.trail?.[0]?.ms <= ms)
        )
      const role = p.role === 'mound' ? 'pitcher' : found ? 'moving' : p.role
      const samples = []
      for (const f of frames) {
        const body = f.people.find(
          (q) =>
            (p.id == null ? q === p : q.id === p.id) &&
            (q.role === p.role || (role === 'moving' && (q.role === 'player' || q.role === 'moving')))
        )
        if (body) {
          const ref = smooth && this.references.samples.get(body)
          samples.push(ref ? { ...ref.sample, anchor: ref.anchor, since: ref.since } : bodySample(body, f))
        }
      }
      const origin = role === 'moving' ? runner?.batterStart : undefined
      const item = actor(
        p.id,
        role,
        samples,
        ms,
        runner?.id === p.id && origin,
        origin,
        p.backstopHome ?? catcherX,
        p.backstopHome !== undefined,
        smooth,
        smooth ? this.references.samples.get(origin ? runner : p)?.side : undefined
      )
      if (item && smooth && !current.people.includes(p)) {
        item.estimated = true
        item.opacity = fading.get(p.id) ?? 0.78
        if (fading.has(p.id)) item.fading = true
      }
      if (item && role === 'pitcher' && p.id != null && !item.fading) {
        // Match this shirt only against the newest version of each pitch.
        // An unmatched correction must not revive its provisional copy.
        const seen = new Set()
        for (let k = frames.length - 1; k >= 0; k--) {
          const f = frames[k]
          if (f.view !== current.view) break
          const event = f.events?.find((e) => {
            if (e.kind !== 'pitch' || e.view !== current.view) return false
            const id = e.id ?? e.startMs
            if (seen.has(id)) return false
            seen.add(id)
            return (
              e.startMs >= (current.camera?.start ?? 0) &&
              e.startMs <= item.ms &&
              e.player?.some((q) => q.ms <= item.ms &&
                samples.some((a) => a.ms === q.ms && Math.hypot(a.x - q.x, a.y - q.y) < 3))
            )
          })
          if (!event) continue
          const delivery = liveDelivery(event, item, previous.get(p.id))
          if (delivery) this.#deliveries.set(p.id, delivery)
          break
        }
      }
      if (item && p.second === 'towardSecond') item.approaching = true
      if (item && (role === 'moving' || role === 'player')) {
        // A later frame in the short display buffer may have confirmed
        // successive observations, including the one currently in view.
        const evidence = frames
          .findLast((f) => f.people.some((q) => q.id === p.id && q.runId))
          ?.people.find((q) => q.id === p.id)
        const side = sideAt(evidence?.uniform, ms)
        if (side) item.squad = side
        const number = fieldNumberAt(evidence?.fieldNumber, ms)
        if (number) item.number = number
      }
      if (item) people.push(item)
    }
    // A later worker message may add the head of a flight already underway.
    // Disjoint flights never share a path, even with the same camera.
    let ball = []
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]
      if (f.ball.length && f.ball[0].ms <= ms) {
        const ballTrack = flight(
          f.ball,
          f.ballKind,
          f.view,
          f.trackingPan,
          f.plateWindow?.at <= ms ? f.plateWindow : undefined,
          f.afterCut,
          smooth,
          smooth
        )
        ball = flightTrail(ballTrack, ms, f.ballKind, smooth, f.ball, true)
        break
      }
    }
    const hitter = people.find((p) => p.role === 'batter')
    if (hitter)
      for (const f of frames) {
        if (f.events?.length) buntPose(hitter, batAt(f.events, ms))
      }
    const scene = { ms, people, ball, ...(smooth ? { shot: current.camera?.start ?? 0, smooth: true } : {}) }
    return referenceFrame(scene, this.references, this.#opening.get(current))
  }
}

// A close field-level shot can show the batter and catcher or a runner
// on dirt without a diamond fit. Require both a broad playing surface and
// a visible ankle on the foreground person, not just a close-up role guess.
export function miniField(frame) {
  const { view, field, people, surface } = frame
  if (view === 'running' && field == null) return people.some(p => p.role === 'moving')
  if (!field) return false
  if (view === 'plate') return true
  const close = ['playerClose', 'pitcherClose', 'batterClose'].includes(view)
  if (!close && !['field', 'mound', 'running'].includes(view)) return false
  if (!close && frame.camera?.diamond) return true
  const foreground = people.filter(p => p.h > 270)
  if (!foreground.length) return !close
  return surface >= 0.55 && foreground.some(p =>
    p.joints?.slice(15, 17).some(q => q?.c >= 0.3 && q.y >= p.y + 0.65 * p.h))
}

// A close-up hand can look like a prone player. Only hide a complete
// pose with wrist evidence alone, and keep miniField unchanged for intake.
function loneHand(frame) {
  if (frame.view !== 'field' || frame.people.length !== 1 || frame.ball?.length ||
      frame.camera?.diamond || !(frame.surface < 0.3)) return false
  const [p] = frame.people
  if (p.role !== 'player' || p.runId != null || p.slide || p.dive || p.diamond ||
      !(p.score < 0.4 && p.h > 0 && p.w > 2 * p.h)) return false
  const joints = p.joints
  if (joints?.length !== 17) return false
  for (const joint of joints) if (!Number.isFinite(joint?.c)) return false
  return Math.max(joints[9].c, joints[10].c) >= 0.4 &&
    joints.every(({ c }, i) => {
      if (i === 9 || i === 10) return true
      if (i <= 6 || i === 11 || i === 12) return c < 0.05
      return c < 0.3
    })
}

// A runner joining a field shot changes the classifier label without
// changing cameras. Keep only the normal delayed output, never blend
// across labels in the recovery buffer.
function sameFieldShot(prior, frame) {
  if (!Number.isFinite(frame.camera?.start) || prior.camera?.start !== frame.camera.start ||
      !(frame.ms > prior.ms && frame.ms - prior.ms <= 100) ||
      !((prior.view === 'field' && frame.view === 'running') ||
        (prior.view === 'running' && frame.view === 'field'))) return false
  const matches = new Set()
  for (const p of frame.people) {
    if (p.role !== 'player' || p.id == null || p.estimated || p.unstable || p.corrected) continue
    const q = prior.people.find(q => q.id === p.id && q.role === p.role)
    if (q && !q.estimated && !q.unstable && !q.corrected &&
        Math.hypot(p.x - q.x, p.y - q.y) < 0.3 * Math.min(p.h, q.h)) matches.add(p.id)
  }
  return matches.size >= 2
}

// The ledger drops its window after 250 ms. A 4 Hz feed can cross that
// boundary on every other packet. Keep a separate, player-only window for
// the spectator, at the same delayed time as the main park.
export function watchPlayers() {
  const buffer = new LiveScene({ smooth: true })
  let start = Infinity, interrupted, missing, hiddenHand
  function reset() {
    buffer.reset()
    start = Infinity
    interrupted = missing = hiddenHand = undefined
  }
  function observe(frame, smooth = true) {
    if (!miniField(frame)) return reset()
    if (loneHand(frame)) {
      reset()
      hiddenHand = { id: frame.people[0].id, ms: frame.ms, shot: frame.camera?.start }
      return
    }
    if (hiddenHand && (frame.camera?.start !== hiddenHand.shot || frame.ms <= hiddenHand.ms ||
        frame.ms - hiddenHand.ms > 2 * displayDelay)) hiddenHand = undefined
    if (start === Infinity) start = frame.ms
    if (!smooth) return
    const prior = buffer.frames.at(-1)
    const gap = frame.ms - prior?.ms
    // With no poses the classifier falls back to a generic field view.
    // Skip only this empty packet. A return must still pass the usual
    // two-sided identity check inside the original display delay.
    if (prior?.view === 'plate' && frame.view === 'field' && !frame.people.length &&
        frame.field && !frame.ball.length && (frame.poseSample || missing != null) &&
        Number.isFinite(frame.camera?.start) && frame.camera.start === prior.camera.start &&
        gap > 0 && gap < displayDelay && (missing == null || frame.ms > missing.last)) {
      missing = { start: missing?.start ?? frame.ms, last: frame.ms }
      return
    }
    const pose = missing && buffer.frames.findLast(f => f.poseSample)
    const lostPose = missing && (!pose || !frame.poseSample || frame.ms <= missing.last ||
      frame.ms - pose.ms > displayDelay)
    if (prior && (prior.camera?.start !== frame.camera?.start || prior.view !== frame.view ||
        !(gap > 0 && gap <= displayDelay) || (gap > 250 && !Number.isFinite(frame.camera?.start)) || lostPose)) {
      const since = sameFieldShot(prior, frame) ? start : frame.ms
      reset()
      start = since
    } else if (gap > 250) interrupted = frame.ms
    const row = { ms: frame.ms, view: frame.view, camera: frame.camera, people: frame.people,
      poseSample: frame.poseSample, ball: [] }
    if (missing) row.beforeMiss = { people: pose.people, start: missing.start }
    missing = undefined
    buffer.references.update(row, bodySample, fieldPoint)
    buffer.append(row)
    while (buffer.frames.length > 64 || frame.ms - buffer.frames[0].ms > 2 * displayDelay) buffer.frames.shift()
  }
  function at(ms, original) {
    if (ms < start || (missing && ms >= missing.start)) return null
    // A fade holds the last measured timestamp. Match that sample only,
    // even if the same ID has already returned in the look-ahead buffer.
    if (hiddenHand && original) {
      const people = original.people.filter(p => !(p.fading && p.id === hiddenHand.id && p.ms === hiddenHand.ms))
      if (people.length !== original.people.length) {
        const scene = { ...original, people }
        watchReferences.set(scene, watchReference(original))
        original = scene
      }
    }
    const right = buffer.frames.find(f => f.ms > ms)
    if (!right) return original
    const missed = right.beforeMiss && ms >= right.beforeMiss.start
    if (!missed) {
      if (interrupted == null) return original
      if (ms >= interrupted && !original?.people.some(p => p.layout === 'relative')) return original
    }
    const left = buffer.frames.findLast(f => f.ms <= ms)
    if (!left) return original
    // Require matching, unique detections bracketing this instant. No
    // fading, missing identities or new ball flights in this fallback.
    const stable = p => {
      if (p.id == null || p.estimated) return false
      const matches = f => f.people.filter(q => q.id === p.id)
      if (missed && !['pitcher', 'catcher', 'batter'].includes(p.role)) return false
      const a = matches(missed ? right.beforeMiss : left), b = matches(right)
      if (a.length !== 1 || b.length !== 1 || a[0].role !== b[0].role) return false
      const [u] = a, [v] = b
      if (u.unstable || v.unstable || u.corrected || v.corrected || u.estimated || v.estimated ||
          u.runId !== v.runId || u.side !== v.side) return false
      const first = buffer.references.samples.get(u)?.sample, last = buffer.references.samples.get(v)?.sample
      if (!first || !last) return false
      if (!!first.diamond !== !!last.diamond) return false
      const dx = last.x - first.x - (last.pan[0] - first.pan[0])
      const dy = last.y - first.y - (last.pan[1] - first.pan[1])
      const height = Math.min(u.h, v.h)
      if (missed)
        return p.role === u.role && Math.max(u.h, v.h) <= 1.5 * height && Math.hypot(dx, dy) <= 0.6 * height
      return Math.hypot(dx, dy) <= Math.max(44, 1.6 * height)
    }
    const frame = buffer.at(ms)
    const people = frame.people.filter(stable)
    if (missed) {
      if (!people.length) return null
      // The empty field packet has no batter side, but its source key
      // still belongs to the same camera. Avoid restarting the 3D lens.
      const scene = { ...frame, people, ball: [] }
      const source = watchReference(original) ?? watchReference(frame)
      watchReferences.set(scene, { key: source.key, side: watchReference(frame)?.side })
      return scene
    }
    if (!people.length) return original
    if (ms < interrupted)
      return referenceFrame({ ...frame, people, ball: original?.ball ?? [] }, buffer.references, watchReference(frame)?.side)
    // The main park acquired a new relative origin on reset. Switching
    // origins every other packet would make a runner jump backwards.
    const scene = { ...original, people: original.people.map(p => {
      if (p.layout !== 'relative' || p.estimated) return p
      return people.find(q => q.layout === p.layout && q.id === p.id && q.role === p.role) ?? p
    }) }
    return referenceFrame(scene, buffer.references, watchReference(original)?.side)
  }
  return {
    observe, at, reset,
    get recovering() { return interrupted != null && interrupted === buffer.frames.at(-1)?.ms }
  }
}

// A self-contained, explicitly labelled sample for trying the camera
// without a video. It has no event IDs and never enters the analyser.
export const previewLength = 6100
export function previewScene(ms) {
  const progress = (t, a, b) => clamp((t - a) / (b - a), 0, 1)
  const ease = (t, a, b) => {
    const u = progress(t, a, b)
    return u * u * (3 - 2 * u)
  }
  const turn = (from, to, t) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t
  const people = []
  // Integrate an acceleration, cruise and braking profile. The hitter runs
  // through first, so only the fielders decelerate before their target.
  function move(from, to, start, finish, role = 'player', runner = false) {
    const duration = finish - start
    const a = runner ? 0.23 : 0.2,
      b = runner ? 0 : 0.21,
      full = 1 - (a + b) / 2
    const ramp = (t, width) => (t * t * t * (1 - t / (2 * width))) / (width * width)
    const at = (now) => {
      const u = clamp((now - start) / duration, 0, runner ? 1.07 : 1)
      const travel = u < a ? ramp(u, a) : u > 1 - b && b ? full - ramp(1 - u, b) : u - a / 2
      return { x: lerp(from[0], to[0], travel / full), y: 0, z: lerp(from[1], to[1], travel / full), ms: now }
    }
    const running = ms > start && (runner || ms < finish)
    const p = at(ms)
    const dx = to[0] - from[0],
      dz = to[1] - from[1]
    const distance = Math.hypot(dx, dz)
    const gain =
      ease(ms, start, start + duration * a) * (runner ? 1 : 1 - ease(ms, finish - duration * b, finish))
    const speed = (distance * gain * 1000) / (duration * full)
    const startDir = runner ? 1.35 : Math.atan2(-from[0], -from[1])
    const heading = Math.atan2(dx, dz)
    const rest =
      people.length === 4
        ? Math.atan2(base - to[0], base - to[1])
        : people.length === 6
          ? Math.atan2(-9 - to[0], 35 - to[1])
          : Math.atan2(-to[0], -to[1])
    const facing = turn(startDir, heading, ease(ms, start - 185, start + 135))
    const direction = runner ? facing : turn(facing, rest, ease(ms, finish - 175, finish + 205))
    const path = ms <= start ? [] : [at(start), at(runner ? ms : Math.min(finish, ms))]
    const fade = runner ? 1 : 1 - ease(ms, finish, finish + 385)
    people.push({
      ...p,
      role: running || (runner && ms > start) ? 'moving' : role,
      path,
      running,
      direction,
      squad: runner ? 'attack' : 'defense',
      drive: clamp(speed / 6.4, 0, 1),
      trailAlpha: fade,
      gait:
        (Math.hypot(p.x - from[0], p.z - from[1]) / (runner ? 4.23 : 3.35)) * Math.PI * 2 +
        people.length * 2.39996
    })
  }
  move([-39, 70], [-31, 62], 1900, 4200)
  move([0, 85], [-6, 78], 2040, 3900)
  move([39, 70], [32, 61], 1800, 4500)
  move([-23, 28], [-18, 28], 1800, 2750)
  move([-14, 36], [-9, 35], 2200, 3150)
  Object.assign(people.at(-1), {
    gather: ease(ms, 2800, 3130) * (1 - ease(ms, 3200, 3570)),
    toss: ease(ms, 3410, 3690) * (1 - ease(ms, 3730, 4020)),
    release: ease(ms, 3650, 3880)
  })
  move([11, 37], [2, 38], 1930, 3520)
  move([23, 26], [base, base], 1840, 3330)
  people.at(-1).receive = ease(ms, 4490, 4990) * (1 - ease(ms, 5050, 5540))
  people.push({ ms, role: 'catcher', x: 0, y: 0, z: -2.5, direction: 0 })
  move([0, mound], [1, mound - 3], 1750, 2550, 'pitcher')
  Object.assign(people.at(-1), {
    lift: Math.sin(Math.PI * progress(ms, 0, 940)),
    arms: Math.sin(Math.PI * progress(ms, 630, 1510))
  })
  move([-3.3, 0], [base, base], 1790, 5920, 'batter', true)
  if (ms <= 1790) people.at(-1).hand = 2 * ease(ms, 1260, 1740) - 1
  const ball = []
  // A continuous path through contact, decaying ground bounces, the
  // fielder's transfer, throw and catch. Never used for analysed video.
  function at(t) {
    if (t < 1540) {
      const f = progress(t, 1080, 1540)
      return { ms: t, x: 0, z: (mound - 1) * (1 - f), y: lerp(2.1, 1.12, f) + 4.9 * 0.46 ** 2 * f * (1 - f) }
    }
    if (t < 3150) {
      const u = progress(t, 1540, 3150),
        f = u * (1.24 - 0.24 * u)
      let y
      if (t < 1820) {
        const v = progress(t, 1540, 1820)
        y = lerp(1.12, 0.07, v) + 4.9 * 0.28 ** 2 * v * (1 - v)
      } else {
        const [a, b] = t < 2490 ? [1820, 2490] : t < 2890 ? [2490, 2890] : [2890, 3150]
        y = 0.07 + (4.9 * (t - a) * (b - t)) / 1e6
      }
      return { ms: t, x: -9 * f, z: 35 * f, y }
    }
    if (t < 3790) return { ms: t, x: -9, z: 35, y: lerp(0.07, 1.65, ease(t, 3150, 3790)) }
    const f = progress(t, 3790, 5030)
    return {
      ms: t,
      x: lerp(-9, base, f),
      z: lerp(35, base, f),
      y: lerp(1.65, 1.2, f) + 4.9 * 1.24 ** 2 * f * (1 - f)
    }
  }
  if (ms >= 1080) {
    const oldest = Math.max(1080, ms - 640)
    if (ms === 1080 || ms > 5670) ball.push(at(ms))
    else for (let i = 0; i <= 24; i++) ball.push(at(lerp(oldest, ms, i / 24)))
  }
  return { ms, people, ball }
}
