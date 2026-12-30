import { width, height, dist } from './field.mjs'
import { center, measure } from './actors.mjs'
import { firstApproach, base, fieldPoint } from '../public/park-scene.mjs'

// Half resolution is sufficient to separate uniforms from infield dirt and
// grass. A runner in a wide shot may be just 10 pixels across at full size.
const stride = width / 2,
  rows = height / 2
class Silhouettes {
  mask = new Uint8Array(stride * rows)
  ground = new Uint8Array(stride * rows)
  stack = new Int32Array(stride * rows)
  detect(f, pixels) {
    const { mask, stack, ground } = this
    const out = []
    for (let y = 25; y < 221; y++)
      for (let x = 4, k = y * stride + x; x < stride - 4; x++, k++) {
        const i = (y * width * 2 + 2 * x) * 4
        const r = pixels[i],
          g = pixels[i + 1],
          b = pixels[i + 2]
        const grass = g > b + 15 && (g > r + 2 || (f.warmField && g >= r - 7 && g - b > 30)) && g > 50,
          clay = r > g + 18 && r > b + 22 && g > 55
        const l = (r + 2 * g + b) / 4
        ground[k] = +(grass || clay)
        mask[k] = ground[k] ? 0 : +(l > 169 * f.exposure || l < 109 * f.exposure || b > 1.18 * g)
      }
    for (let k = 25 * stride; k < 221 * stride; k++) {
      // Drop narrow chalk lines before finding the connected components.
      if (!mask[k]) continue
      let n = 0
      for (let a = k - stride; a <= k + stride; a += stride) {
        if (mask[a - 1]) n++
        if (mask[a]) n++
        if (mask[a + 1]) n++
      }
      if (n < 5) mask[k] = 3
    }
    for (let k = 25 * stride; k < 221 * stride; k++) {
      if (mask[k] !== 1) continue
      stack[0] = k
      mask[k] = 2
      let n = 1,
        area = 0,
        minX = stride,
        maxX = 0,
        minY = rows,
        maxY = 0,
        bright = 0,
        dark = 0
      while (n) {
        const j = stack[--n],
          y = (j / stride) | 0,
          x = j - y * stride
        const i = (y * width * 2 + 2 * x) * 4,
          l = (pixels[i] + pixels[i + 1] * 2 + pixels[i + 2]) / 4
        area++
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)

        if (l > 172 * f.exposure) bright++
        if (l < 98 * f.exposure) dark++
        for (let p = j - stride; p <= j + stride; p += stride)
          for (let q = p - 1; q <= p + 1; q++)
            if (mask[q] === 1) {
              stack[n++] = q
              mask[q] = 2
            }
      }
      const w = 2 * (maxX - minX + 1),
        h = 2 * (maxY - minY + 1),
        fill = (4 * area) / (w * h)
      if (
        w < 6 ||
        h < 9 ||
        w > 75 ||
        h > 95 ||
        w > h * 3.4 ||
        h > w * 5 ||
        fill < 0.14 ||
        fill > 0.99 ||
        area < 15 ||
        minY <= 25 ||
        maxY >= 220
      )
        continue
      const x = minX * 2,
        y = minY * 2
      let around = 0,
        count = 0
      for (let yy = minY - 2; yy <= maxY + 2; yy += 2)
        for (let xx = minX - 3; xx <= maxX + 3; xx += 2) {
          if (xx >= minX && xx <= maxX && yy >= minY && yy <= maxY) continue
          around += ground[yy * stride + xx]
          count++
        }
      const clean = around / count
      if (clean < 0.6 || (bright < 3 && dark < 9)) continue
      out.push({ x, y, w, h, bright, dark, fill, clean })
    }
    return uniforms(out.sort((a, b) => b.clean - a.clean).slice(0, 36))
  }
}

// The cap, shirt and trousers of a distant athlete can form separate
// components. Match adjacent pieces vertically before associating tracks.
function uniforms(parts) {
  const used = new Set(),
    merged = []
  for (const top of [...parts].sort((a, b) => a.y - b.y)) {
    if (used.has(top)) continue
    const lower = parts.find((b) => {
      if (b === top || used.has(b) || top.h > 47 || b.h > 60) return false
      const y = b.y - top.y - top.h
      if (y < 0 || y > Math.min(10, 0.42 * Math.max(b.h, top.h))) return false
      const left = Math.min(top.x, b.x),
        width = Math.max(top.x + top.w, b.x + b.w) - left
      const height = b.y + b.h - top.y
      return (
        height <= 92 &&
        height > width * 1.35 &&
        Math.abs(center(top).x - center(b).x) < Math.min(top.w, b.w) * 0.72 &&
        (top.dark >= 3 || b.dark >= 3) &&
        Math.max(top.bright, b.bright) >= 3
      )
    })
    if (!lower) {
      merged.push(top)
      continue
    }
    used.add(lower)
    const x = Math.min(top.x, lower.x)
    merged.push({
      x,
      y: top.y,
      w: Math.max(top.x + top.w, lower.x + lower.w) - x,
      h: lower.y + lower.h - top.y,
      bright: top.bright + lower.bright,
      dark: top.dark + lower.dark
    })
  }
  return merged
}
// Compare the nearby grass/dirt boundary at the old screen position
// (after the global pan) and at the player's position. A stationary player
// on a mound may travel many pixels during a zoom.
const rings = [1, 1.5, 2.2, 3.1].flatMap((r) =>
  Array.from({ length: 20 }, (_, i) => {
    const a = (i * Math.PI) / 10
    return [r * Math.cos(a), r * Math.sin(a)]
  })
)
function fieldPatch(p, pixels, dx = 0, dy = 0) {
  const patch = new Uint8Array(rings.length)
  for (let i = 0; i < rings.length; i++) {
    const [u, v] = rings[i]
    const x = Math.round(p.x + dx + u * p.h),
      y = Math.round(p.y + dy + v * p.h)
    if (x >= 1 && x < width - 1 && y >= 30 && y < height * 0.84) {
      const k = (y * width + x) * 4,
        r = pixels[k],
        g = pixels[k + 1],
        b = pixels[k + 2]
      patch[i] = g > b + 15 && g > r + 2 && g > 50 ? 1 : r > g + 18 && r > b + 22 && g > 55 ? 2 : 0
    }
  }
  return patch
}
function followsGround(points, pixels) {
  const b = points.at(-1)
  return points.slice(0, 12).some((a) => {
    if (!a.patch || b.ms - a.ms < 130) return false
    const prior = fieldPatch(a, pixels, b.x - b.u - a.x + a.u, b.y - b.v - a.y + a.v)
    let mobile = 0,
      fixed = 0,
      n = 0,
      clay = 0,
      across = 0
    for (let i = 0; i < rings.length; i++) {
      const c = a.patch[i]
      if (!c || !b.patch[i] || !prior[i]) continue
      if (b.patch[i] === c) mobile++
      if (prior[i] === c) fixed++
      if (c === 2) clay++
      const other = i + (i % 20 < 10 ? 10 : -10)
      if (c === 1 && a.patch[other] === 1) across++
      n++
    }
    // One straight baseline is ambiguous for motion along the line.
    return (
      n >= 34 &&
      Math.min(clay, n - clay) >= n * 0.17 &&
      mobile >= n * 0.9 &&
      ((across > n * 0.34 && mobile - fixed > n * 0.03) || mobile - fixed > n * 0.24)
    )
  })
}

// A pose and a silhouette often cover the same player. Prefer joints when
// present, and never invent a joint for a player that is too small.
function covers(p, box) {
  const c = center(box)
  return c.x >= p.x - 5 && c.x <= p.x + p.w + 5 && c.y >= p.y - 5 && c.y <= p.y + p.h + 5
}
function sample(box, frame) {
  const { x, y } = center(box)
  return {
    ms: frame.ms,
    x,
    y,
    u: x - frame.shift.x,
    v: y - frame.shift.y,
    w: box.w,
    h: box.h,
    white: box.bright / (box.dark + box.bright)
  }
}

function cost(t, p) {
  const a = t.points.at(-1),
    dt = p.ms - a.ms
  const same = p.id && p.id === t.actor
  if (p.id && t.actor && !same) return Infinity
  const size = Math.max(p.h, p.w),
    base = Math.max(a.h, a.w)
  let ratio = Math.abs(Math.log(size / base))
  // A player can be clipped at the waist for a few frames while crossing
  // a line or a caption. Match a returning full outline to its recent size.
  let reference = base
  if (!same && ratio > 0.66 && size > base && t.id) {
    for (const q of t.points.slice(-4)) reference = Math.max(reference, q.h, q.w)
    ratio = Math.abs(Math.log(size / reference))
  }
  if (ratio > (same ? 0.84 : 0.72)) return Infinity
  const dx = p.u - a.u,
    dy = p.v - a.v
  const offset = Math.hypot(dx - t.vx * dt, dy - t.vy * dt)
  const radius = Math.max(13, reference * (0.32 + dt * 0.003))
  if (!same && offset > radius) return Infinity
  const tone = p.white != null && t.white != null ? Math.abs(p.white - t.white) : 0
  if (tone > 0.66) return Infinity
  return offset / radius + 0.4 * ratio + 0.7 * tone - (same ? 1 : 0)
}

// A tight side camera can keep a runner almost motionless in the frame.
// Require one continuously tracked body, travel relative to the background
// and observed flexion in both the knees and ankles. A pan alone is not a run.
export function trackingStride(points) {
  const b = points?.at(-1)
  if (!b?.id || b.h < 195 || b.h > 486 || points.length < 6) return false
  const path = points.filter((p) => p.ms >= b.ms - 825)
  const a = path[0],
    dt = b.ms - a.ms
  if (
    path.length < 6 ||
    dt < 470 ||
    Math.abs(b.x - width / 2) > width * 0.32 ||
    path.some(
      (p, i) =>
        p.id !== b.id ||
        p.close ||
        !p.joints ||
        p.h < b.h * 0.78 ||
        p.h > b.h * 1.24 ||
        p.w > p.h * 0.84 ||
        (i && p.ms - path[i - 1].ms > 185)
    )
  )
    return false
  const dx = b.u - a.u,
    pan = dx - (b.x - a.x)
  if (
    Math.abs(dx) < b.h * dt * 0.00105 ||
    pan * dx <= 0 ||
    Math.abs(pan) < Math.abs(dx) * 0.62 ||
    Math.abs(b.v - a.v) > b.h * 0.26 ||
    Math.abs(b.x - a.x) > b.h * 0.56
  )
    return false
  const sign = Math.sign(dx)
  const knees = [],
    feet = []
  for (const [i, p] of path.entries()) {
    const prev = path[i - 1]
    if (prev) {
      const step = (p.u - prev.u) * sign
      if (step < -b.h * 0.055 || step > b.h * (p.ms - prev.ms) * 0.0039) return false
    }
    const q = p.joints
    if (q[16] >= 0 && q[18] >= 0) knees.push(Math.abs(q[18] - q[16]) / p.h)
    if (q[20] >= 0 && q[22] >= 0) feet.push(Math.abs(q[22] - q[20]) / p.h)
  }
  return (
    knees.length >= 5 &&
    Math.max(...knees) > 0.17 &&
    Math.min(...knees) < 0.064 &&
    feet.length >= 3 &&
    Math.max(...feet) > 0.23 &&
    Math.min(...feet) < 0.112 &&
    path.some((p) => p.reach > 0.21) &&
    path.some((p) => p.reach < 0.17)
  )
}

// Bent and extended positions of the same body change the shape of its
// bounding box even when the feet barely move. Use opposing shoulder and
// ankle displacements rather than relying on the box alone.
function axis(p) {
  const mid = (i) => {
    const a = p.joints[i] >= 0,
      b = p.joints[i + 2] >= 0
    if (!a && !b) return
    const x = (j) => (a && b ? (p.joints[j] + p.joints[j + 2]) / 2 : p.joints[a ? j : j + 2])
    return { x: x(i), y: x(i + 1) }
  }
  const top = mid(0),
    hip = mid(12),
    foot = mid(20)
  if (!top || !hip || !foot) return
  const dx = top.x - foot.x,
    dy = foot.y - top.y
  return { dx, dy, hip, top, foot }
}
function prone(p) {
  if (!p.id || !p.joints || p.h < 25 || p.w < p.h * 1.22 || p.w > 145) return false
  const body = axis(p)
  return (
    !!body &&
    Math.abs(body.dx) > p.w * 0.46 &&
    Math.abs(body.dx) > Math.abs(body.dy) * 1.25 &&
    body.top.y <= body.hip.y
  )
}
export function riseWindow(tracks, frame) {
  if (!frame.field || frame.cut || frame.gap) return
  for (const t of tracks) {
    if (!t.actor || frame.ms - t.lowAt > 1600 || t.lowAt == null) continue
    const q = t.points.findLast((p) => p.id === t.actor)
    if (!q || frame.ms - q.ms > 320) continue
    const x = q.u + frame.shift.x,
      y = q.v + frame.shift.y
    if (x < 90 || x > width - 90 || y < 125 || y > height - 82) continue
    return {
      left: Math.round(Math.max(2, Math.min(width - 310, x - 154))),
      top: Math.round(Math.max(2, Math.min(height - 175, y - 86))),
      scale: 0.32
    }
  }
}
export function fieldRise(points) {
  const last = points.at(-1)
  if (!last?.id || !last.joints || last.h < 52 || last.w >= last.h * 0.8) return false
  const low = points.filter(prone)
  if (low.length < 2 || low.at(-1).ms - low[0].ms < 80 || last.ms - low[0].ms < 460) return false
  const body = axis(last)
  if (
    !body ||
    body.hip.y < body.top.y + last.h * 0.12 ||
    body.dy < last.h * 0.54 ||
    Math.abs(body.dx) > body.dy * 0.55
  )
    return false
  const start = low[0]
  const set = points.filter((p) => p.ms >= start.ms && p.joints)
  if (
    set.some(
      (p, i) =>
        p.id !== last.id ||
        (i && (p.ms - set[i - 1].ms > 280 || dist(p, set[i - 1]) > Math.max(p.h, p.w) * 0.9))
    )
  )
    return false
  return (
    set.length >= 6 &&
    set.some((p) => p.ms > low.at(-1).ms && p.ms < last.ms && p.h > p.w * 0.84 && p.h < p.w * 1.75)
  )
}
function movement(points, running) {
  if (fieldRise(points)) return 'fieldRise'
  if (trackingStride(points)) return 'legs'
  const last = points.at(-1)
  if (points.length < 4 || last.ms - points[0].ms < 220) return
  const poses = points.filter((p) => p.joints)
  const start = points[0],
    duration = last.ms - start.ms
  const h = Math.max(...points.map((p) => p.h))
  // A picture-in-picture presenter stays pinned to the screen during pans.
  const onScreen = Math.max(...points.map((p) => dist(p, start)))
  if (onScreen < Math.max(6, 0.05 * h)) return
  if (poses.length && poses.every((p) => p.y - p.h / 2 < Math.max(8, 0.04 * p.h))) return
  const d = Math.hypot(last.u - start.u, last.v - start.v)
  // On a tracking shot the runner can stay near the image center and the
  // grass may have too little texture for reliable motion compensation.
  if (
    poses.length >= 4 &&
    h > height * 0.42 &&
    duration >= 380 &&
    d > 0.24 * h &&
    poses.some((p) => p.y + p.h / 2 < height * 0.93 && p.joints[20] >= 0 && p.joints[22] >= 0) &&
    onScreen > 0.09 * h &&
    Math.abs(last.x - width / 2) < width * 0.31 &&
    poses.some((p) => p.reach > 0.22) &&
    poses.every((p) => p.w / p.h < 0.92)
  ) {
    if (poses.some((p) => p.stride > 0.4) && poses.some((p) => p.stride < 0.13)) return 'legs'
    if (
      poses.some((p) => p.lift > 0.155) &&
      poses.some((p) => p.lift < 0.045) &&
      poses.some((p) => p.stride > 0.15) &&
      poses.some((p) => p.stride < 0.05)
    )
      return 'legDrive'
  }
  // Approaching home, a jogger's feet may nearly overlap in the image.
  if (
    poses.length >= 5 &&
    h >= 135 &&
    duration >= 540 &&
    Math.abs(last.x - width / 2) < width * 0.32 &&
    Math.abs(last.v - start.v) > 0.17 * h &&
    Math.abs(last.u - start.u) < 0.21 * h &&
    poses.every((p) => p.w < p.h * 0.59) &&
    poses.some((p) => p.lift > 0.085) &&
    poses.some((p) => p.lift < 0.035) &&
    poses.some((p) => p.reach > 0.24) &&
    poses.some((p) => p.stride > 0.12) &&
    poses.some((p) => p.stride < 0.06)
  )
    return 'legDrive'
  if (onScreen < 0.1 * h || d < Math.max(19, h * 0.54)) return
  let travel = 0
  for (let i = 1; i < points.length; i++)
    travel += Math.hypot(points[i].u - points[i - 1].u, points[i].v - points[i - 1].v)
  if (d < travel * 0.54) return
  if (poses.length >= 4 && poses.at(-1).ms - poses[0].ms >= 240) {
    const steps = poses.map((p) => p.stride)
    const widest = Math.max(...steps)
    if (widest > 0.25 && widest - Math.min(...steps) > 0.12 && poses.some((p) => p.w / p.h > 0.4))
      return 'legs'
    const knees = poses.map((p) => p.lift)
    if (
      Math.max(...knees) > 0.16 &&
      Math.max(...knees) - Math.min(...knees) > 0.09 &&
      poses.some((p) => p.reach > 0.25) &&
      d > h * 0.73
    )
      return 'legDrive'
  }
  if (h > 102 || points.length < 6 || d < Math.max(24, h * 0.96) || d / duration < 0.09 || d < travel * 0.72)
    return
  // A cap or a pair of trousers can appear first. Start timing the
  // silhouette once we have comparable body sizes, then allow a slide.
  if (!running && last.ms - points.find((p) => Math.max(p.w, p.h) >= h * 0.65).ms < 240) return
  if (poses.length > 1 && !poses.some((p) => p.stride > 0.135 || p.lift > 0.14)) return
  const shapes = points.map((p) => p.w / p.h)
  if (
    !shapes.some((r) => r < 0.92) ||
    Math.max(...shapes) - Math.min(...shapes) < (d > h * 1.12 ? 0.13 : 0.16)
  )
    return
  if (Math.max(...points.map((p) => p.w)) > h * 1.75) return
  if (!poses.length && !points.some((p) => p.white > 0.25)) return
  return 'silhouette'
}

// Keep the endpoints and the cadence at the bag. When the next pose
// exceeds the 36-point archive limit, first retire visually redundant
// samples from the earlier pan, where the feet had no measured baseline.
export function compactRun(path) {
  if (path.length < 36) return path
  if (!path.some((p) => p.diamond?.length === 7 && p.joints && p.foot != null))
    return path.filter((_, i) => !(i % 2))
  let drop = 1,
    best = Infinity
  for (let i = 1; i < path.length - 1; i++) {
    const p = path[i]
    const calibrated = p.diamond?.length === 7 && p.joints && p.foot != null
    const span = path[i + 1].ms - path[i - 1].ms
    const cost = span * (calibrated ? 4 : p.joints ? 2 : 1)
    if (cost < best) {
      drop = i
      best = cost
    }
  }
  return path.filter((_, i) => i !== drop)
}

// A following camera can pin a runner in place, even as the bag moves
// towards their feet. Require one observed actor making steady progress
// down a calibrated first-base corridor. Starting a run also needs steps.
export function approachingFirst(points) {
  const id = points.at(-1)?.id
  if (!id) return false
  let trail = []
  for (const q of points) {
    if (
      q.id !== id ||
      !q.joints ||
      q.diamond?.length !== 7 ||
      q.foot == null ||
      (trail.length && q.ms - trail.at(-1).ms > 205)
    ) {
      trail = []
      continue
    }
    const { x, z } = fieldPoint(q)
    const along = (x + z - 2 * base) / Math.SQRT2,
      side = (x - z) / Math.SQRT2
    if (along < -11 || along > 2.8 || Math.abs(side) > 0.85) {
      trail = []
      continue
    }
    trail.push({ ms: q.ms, along, side })
  }
  if (trail.length < 6 || trail[0].along > -1.9) return false
  const dt = trail.at(-1).ms - trail[0].ms,
    gain = trail.at(-1).along - trail[0].along
  return (
    dt >= 420 &&
    gain >= 1.8 &&
    gain > dt * 0.002 &&
    gain < dt * 0.012 &&
    trail.filter((s) => Math.abs(s.side) < 0.5).length >= trail.length * 0.75 &&
    trail.every((q, i) => !i || (q.along >= trail[i - 1].along - 0.38 && q.along - trail[i - 1].along < 1.85))
  )
}

// A fielder can wait at first without running. Require several consecutive
// measured poses on the calibrated ground. Neither the throw nor a catch
// is implied by this observation.
export function firstStance(points, now) {
  const last = points.at(-1)
  if (!last?.id || last.ms !== now) return
  const near = []
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]
    if (
      p.id !== last.id ||
      !p.diamond ||
      p.foot == null ||
      !p.joints ||
      Math.max(p.joints[20], p.joints[22]) < 0 ||
      (near.length && near[0].ms - p.ms > 210)
    )
      break
    const q = fieldPoint(p)
    if (Math.hypot(q.x - base, q.z - base) > 2.8) break
    near.unshift(p)
  }
  if (near.length < 4 || now - near[0].ms < 220) return
  const at = fieldPoint(near[0]),
    to = fieldPoint(last)
  if (Math.hypot(at.x - to.x, at.z - to.z) > 2.1) return
  return near
}

// A colour comparison can be unavailable in a dark jersey or a very
// short plate shot. In that case keep only a measured stance by an
// incoming throw. Neither the player's team nor a catch follows from it.
export function besideFirstThrow(path, ball, parent, shot) {
  if (
    !ball ||
    ball.related !== parent.id ||
    ball.shotStart !== shot ||
    ball.kind !== 'throw' ||
    ball.ball.length < 6 ||
    ball.ball.some((q) => q.diamond?.length !== 7)
  )
    return false
  const last = ball.ball.at(-1),
    start = ball.ball[0]
  const distance = (q) => {
    const p = fieldPoint(q)
    return Math.hypot(p.x - base, p.z - base)
  }
  if (
    distance(last) > 3.5 ||
    distance(start) - distance(last) < 5 ||
    last.ms - start.ms < 140 ||
    Math.abs(last.ms - path[0].ms) > 230 ||
    last.ms > path.at(-1).ms + 65
  )
    return false
  return path.some((p) => {
    if (Math.abs(p.ms - last.ms) > 102 || p.diamond?.length !== 7) return false
    const shoulder = p.joints[1] >= 0 ? p.joints[1] : p.joints[3],
      body = p.foot - shoulder
    return (
      shoulder >= 0 &&
      body >= 42 &&
      Math.abs(p.x - last.x) < body * 0.86 &&
      last.y < p.foot + 0.16 * body &&
      last.y > shoulder - 0.62 * body
    )
  })
}
// While the lens zooms, the ground fit may briefly drift. Rejoin only
// continuous measured points of that very same body, with actual ankles.
export function extendStance(t, path) {
  const e = t.event
  if (!e || e.kind !== 'stance' || !e.signals.includes('besideThrow') || path[0].ms - e.endMs > 225) return
  const points = t.points.filter((q) => q.ms > e.endMs)
  if (!points.length || points.at(-1) !== path.at(-1)) return
  if (
    points.some(
      (q, i) =>
        q.id !== path[0].id ||
        q.diamond?.length !== 7 ||
        q.foot == null ||
        !q.joints ||
        Math.max(q.joints[20], q.joints[22]) < 0 ||
        q.ms - (points[i - 1]?.ms ?? e.endMs) > 150
    )
  )
    return
  return points
}

export class FieldPlayers {
  constructor() {
    this.finder = new Silhouettes()
    this.reset()
  }
  reset() {
    this.tracks = []
    this.seq = 0
  }
  isRunning(id, ms) {
    return this.tracks.some((t) => t.actor === id && t.running && ms - t.points.at(-1).ms <= 260)
  }
  update(f, pixels, people, pose, uniforms) {
    const now = f.ms
    this.tracks = this.tracks.filter((t) => now - t.points.at(-1).ms <= (t.actor ? 460 : 190))
    const wide = people.filter((p) => p.h > height * 0.42).length < 2
    const mixedField = f.clay > 0.035 && f.grass > 0.08
    const boxes = wide && f.grass + f.clay > (mixedField ? 0.42 : 0.62) ? this.finder.detect(f, pixels) : []
    const samples = pose ? people.map((p) => ({ box: p, p: measure(p, f) })) : []
    if (uniforms)
      for (const { p } of samples) if (uniforms.reference || p.h >= 210) uniforms.note(pixels, p.joints)
    for (const box of boxes) {
      if (people.some((p) => (pose || p.h > 95) && covers(p, box))) continue
      samples.push({ box, p: sample(box, f) })
    }
    const pairs = []
    for (const s of samples)
      for (const t of this.tracks) {
        const focused = t.focusAt != null && now - t.focusAt <= 210
        if ((f.firstLane || focused) && t.actor && !s.p.id && f.ms - t.points.at(-1).ms <= 140) continue
        const rank =
          cost(t, s.p) -
          ((f.firstLane || focused || s.box.fieldFocus) && s.p.id && t.actor === s.p.id ? 2 : 0)
        if (Number.isFinite(rank)) pairs.push({ rank, t, s })
      }
    for (const { t, s } of pairs.sort((a, b) => a.rank - b.rank)) {
      if (s.t || t.used === now) continue
      t.used = now
      s.t = t
    }
    // Keep a single subject when the jersey and trousers separate into two
    // regions or the pose model momentarily drops a small detection.
    const matched = samples.filter((s) => s.t && s.t.actor)
    const marked = new Map(),
      extra = [],
      movers = []
    for (const { box, p, t: old } of samples) {
      p.foot = Math.max(0, Math.min(height - 1, Math.round(box.y + box.h)))
      if (f.firstLane) p.diamond = f.diamond
      let t = old
      if (!t?.actor && !p.id && people.some((body) => covers(body, box))) continue
      if (!t) {
        if (!p.id && matched.some((s) => dist(s.p, p) < Math.max(s.p.h, p.h) * 0.57)) continue
        if (!p.id && (p.h < 16 || p.w > p.h * 1.15 || p.w * p.h < 110)) continue
        t = { points: [], vx: 0, vy: 0 }
        this.tracks.push(t)
      }
      const points = t.points,
        a = points.at(-1)
      if (a) {
        const dt = now - a.ms
        t.vx = 0.5 * t.vx + (0.5 * (p.u - a.u)) / dt
        t.vy = 0.5 * t.vy + (0.5 * (p.v - a.v)) / dt
      }
      if (p.id) t.actor = p.id
      if (prone(p)) t.lowAt = now
      if (box.fieldFocus) {
        t.focusAt = now
        p.fieldFocus = true
      }
      if (p.white != null) t.white = t.white == null ? p.white : 0.65 * t.white + 0.35 * p.white
      points.push(p)
      if (!p.id && !t.running) p.patch = fieldPatch(p, pixels)
      // Selecting a full-frame pose for the same actor during a brief
      // overlap must not drop the approach just before the next stride.
      const inFocus = p.id && now - t.focusAt <= 210
      const history =
        now - t.lowAt <= 1600 && t.running !== 'fieldRise' ? 2040 : inFocus && !t.running ? 1470 : 850
      if (f.infieldBurst && p.id) t.burstAt = now
      // Keep a short prefix when the field camera zooms. Detect strides
      // on the original time window: extra early samples must not turn
      // the optical zoom itself into a run.
      while (now - points[0].ms > history) {
        const dropped = points.shift()
        if (!t.event && now - t.burstAt < 690 && dropped.id && dropped.id === t.actor) {
          const prior = (t.prefix ??= [])
          if (prior.length && dropped.ms - prior.at(-1).ms > 162) prior.length = 0
          prior.push(dropped)
          while (prior.length && (prior.length > 18 || now - prior[0].ms > 1490)) prior.shift()
        }
      }
      if (!p.id && !t.id && (points.length < 3 || now - points[0].ms < 60)) continue
      if (!p.id && !t.id) {
        // Static isolated white shapes include bags, lines and station logos.
        const varied = points.some((b) => b.w !== p.w || b.h !== p.h)
        const mixed = points.some((b) => b.white > 0.1 && b.white < 0.9)
        if (!mixedField && !mixed) continue
        if (
          !mixed &&
          (!varied ||
            !points.some((b) => b.white > 0.28 && b.h >= 16 && b.w <= b.h) ||
            Math.hypot(p.u - points[0].u, p.v - points[0].v) < 7)
        )
          continue
      }
      t.id ??= t.actor ?? 'F' + ++this.seq
      let signal = movement(points, t.running)
      if (
        f.firstLane &&
        p.id &&
        points.length >= 6 &&
        firstApproach(points, ['legs', 'legDrive', 'firstLane'].includes(signal || t.running))
      )
        signal = 'firstLane'
      else if (f.smallBag && !signal && approachingFirst(points)) {
        if (t.running) t.lastMove = now
        else {
          const steps = points.filter((q) => q.id === p.id && q.joints)
          if (
            steps.some((q) => q.stride > 0.25 && q.lift > 0.05) &&
            steps.some((q) => q.stride < 0.1) &&
            steps.every((q, i) => !i || q.ms - steps[i - 1].ms <= 210)
          )
            signal = 'legs'
        }
      }
      if (!t.running && p.patch && now - points[0].ms >= 160 && followsGround(points, pixels)) t.still = now
      if (signal === 'silhouette' && (now - t.still < 330 || now - t.lowAt <= 1400)) signal = null
      if (signal) {
        t.running = signal
        t.lastMove = now
      }
      if (t.running === 'fieldRise' && p.id && now - t.lowAt <= 1540) t.lastMove = now
      if (t.running && now - t.lastMove > 400) t.running = null
      if (t.running) movers.push(t)
      const display = { ...box, id: t.id, role: t.running ? 'moving' : 'player' }
      if (t.actor) marked.set(t.actor, display)
      else extra.push(display)
    }
    const visible = people.map((p) => {
      if (marked.has(p.id)) return marked.get(p.id)
      const t = this.tracks.find((t) => t.actor === p.id)
      return t ? { ...p, id: t.id, role: t.running ? 'moving' : p.role } : p
    })
    for (const [id, p] of marked) if (!people.some((q) => q.id === id)) extra.push(p)
    return { people: [...visible, ...extra], movers }
  }
}

// In a low side view the runner and a fielder can merge into a single
// low-resolution box. Keep the crop above the same patch of ground as
// the camera pans. It only selects the next input, never a measurement.
export function neighbourPair(people, frame, previous) {
  if (!frame.field || frame.cut || frame.gap) return
  const candidates = people.filter((p) => p.h >= 64 && p.h < 155 && p.y > height * 0.38)
  let area = previous?.until >= frame.ms ? previous : null
  let size = 0
  for (const a of candidates)
    for (const b of candidates) {
      const p = center(a),
        q = center(b)
      if (
        p.x >= q.x ||
        Math.abs(p.y - q.y) > a.h * 0.29 ||
        q.x - p.x > Math.max(a.h, b.h) ||
        q.x - p.x < Math.min(a.h, b.h) * 0.23 ||
        Math.min(a.h, b.h) < 0.68 * Math.max(a.h, b.h) ||
        a.h + b.h <= size
      )
        continue
      size = a.h + b.h
      area = {
        x: (p.x + q.x) * 0.5 - frame.shift.x,
        y: (p.y + q.y) * 0.5 - frame.shift.y,
        until: frame.ms + 710
      }
    }
  if (!area) return
  const scale = 0.37,
    w = width * scale,
    h = height * scale
  const x = area.x + frame.shift.x,
    y = area.y + frame.shift.y
  if (x < 0 || x >= width || y < 0 || y >= height) return
  const left = Math.max(2, Math.min(Math.floor(width - w) - 2, Math.round(x - w / 2)))
  const top = Math.max(2, Math.min(Math.floor(height - h) - 2, Math.round(y - h / 2)))
  return { ...area, crop: { left, top, scale } }
}

// A small fielder may set their feet before the camera follows a throw.
// Preserve the body only as context. Separation from a silhouette does
// not establish that a particular hand released or even touched the ball.
export function besideFlight(ball, tracks, shotStart) {
  if (ball.length < 7) return
  const start = ball[0],
    end = ball.at(-1)
  const travel = Math.hypot(
    end.x - (end.pan?.[0] ?? 0) - start.x + (start.pan?.[0] ?? 0),
    end.y - (end.pan?.[1] ?? 0) - start.y + (start.pan?.[1] ?? 0)
  )
  if (travel < 40 || end.ms - start.ms > 650) return
  let path
  for (const t of tracks) {
    if (!t.id) continue
    const points = t.points.filter((p) => p.ms >= Math.max(shotStart, start.ms - 540) && p.ms <= end.ms)
    const first = points.find((p) => p.ms === start.ms)
    if (!first || first.h < 24 || first.h > 102 || dist(first, start) > first.h * 0.59) continue
    // A nearby runner with their own event or two plausible bodies makes
    // another attribution ambiguous. Keep their independent tracks instead.
    if (t.running || t.event || path) return
    if (
      points.length < 8 ||
      start.ms - points[0].ms < 215 ||
      end.ms - points.at(-1).ms > 68 ||
      points.some((p, i) => i && p.ms - points[i - 1].ms > 125)
    )
      continue
    if (points.filter((p) => p.joints || (p.white > 0.12 && p.white < 0.86 && p.w < p.h * 0.92)).length < 5)
      continue
    const shared = ball
      .map((q) => {
        const p = points.find((p) => p.ms === q.ms)
        return p && dist(p, q)
      })
      .filter(Number.isFinite)
    if (
      shared.length < 5 ||
      shared.at(-1) - shared[0] < Math.max(first.h, travel * 0.67) ||
      shared.some((d, i) => i && d < shared[i - 1] - 3)
    )
      continue
    path = points
    while (path.length > 36) path = path.filter((p, i) => p === first || i === path.length - 1 || !(i % 2))
  }
  return path
}

// A partial silhouette may interrupt the pose model during overlap. It
// never establishes continuity across a new pose ID or unresolved gap.
export function initialRun(t, ms) {
  const { prefix, points, actor } = t
  if (
    t.event ||
    !actor ||
    !prefix?.length ||
    ms - prefix[0].ms > 1500 ||
    points[0].ms - prefix.at(-1).ms > 162 ||
    points[0].id !== actor ||
    points.at(-1).id !== actor ||
    !prefix.every((q) => q.id === actor) ||
    Math.max(...points.map((q) => q.h)) <= prefix[0].h * 1.65 ||
    Math.max(...prefix.map((q) => Math.abs(q.x - points[0].x))) <= prefix[0].h * 0.36
  )
    return points
  let prior = prefix.at(-1).ms
  for (const p of points) {
    if (p.ms - prior > 185 || (p.id && p.id !== actor)) return points
    if (p.id) prior = p.ms
  }
  // Keep the measured poses only for the link across the obstruction.
  return [...prefix, ...points.filter((p) => p.id === actor)].slice(-36)
}
