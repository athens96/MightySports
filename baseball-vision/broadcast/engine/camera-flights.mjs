import { width, height, movingHighlights, dist, companion, rigidPair, onLine } from './field.mjs'
import { ZoomBall } from './zoom-ball.mjs'

const ring = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)])
function playingSurface(pixels, j) {
  const r = pixels[j],
    g = pixels[j + 1],
    b = pixels[j + 2]
  return (g > b + 14 && g > r + 3) || (r > g + 14 && g > b + 3 && g > 48)
}

function features(p, frame, sampler, pixels) {
  const { x, y, w, h, area, sum, delta, xx, xy, yy, bright } = p
  const { exposure, ms, shift } = frame
  const mean = sum / area / exposure,
    rise = delta / area / exposure
  if (
    area < 4 ||
    area > 2350 ||
    w > 70 ||
    h > 59 ||
    area / (w * h) < 0.32 ||
    bright < 173 * exposure ||
    mean < 158 ||
    rise < 35
  )
    return
  let surface = 0,
    dirt = 0,
    sumBg = 0,
    count = 0,
    square = 0,
    isolated = 0
  for (const [rx, ry] of ring) {
    const u = Math.round(x + rx * (w * 0.68 + 6)),
      v = Math.round(y + ry * (h * 0.68 + 6))
    if (u < 0 || v < 0 || u >= width || v >= height) continue
    const k = u + v * width,
      j = k * 4
    if (playingSurface(pixels, j)) surface++
    if (pixels[j] > pixels[j + 1] + 12 && pixels[j + 1] > pixels[j + 2] + 3) dirt++
    const l = sampler.previous[k]
    if (l / exposure < mean - 26) isolated++
    count++
    sumBg += l
    square += l * l
  }
  if (count < 11) return
  const bg = sumBg / count
  const contrast = mean - bg / exposure
  const spread = Math.sqrt(Math.max(0, square / count - bg * bg)) / exposure
  const open = frame.field && surface >= count * 0.75 && spread < 22 && contrast > 26
  const center = Math.round(x) + Math.round(y) * width
  const j = center * 4
  const plain =
    !open &&
    surface < count * 0.25 &&
    area >= 6 &&
    area < 175 &&
    contrast > 78 &&
    spread < 12 &&
    rise > 64 &&
    isolated === count &&
    Math.abs(pixels[j] - pixels[j + 1]) + Math.abs(pixels[j + 1] - pixels[j + 2]) < 52
  if (!open && !plain && (area < 70 || mean < 176 || contrast < 36 || rise < 53)) return
  // Principal axis of the measured highlight. Motion blur is long in the
  // direction of travel, while a runner's legs move across their long axis.
  const diff = Math.hypot(xx - yy, 2 * xy)
  const ellipse = Math.sqrt((xx + yy + diff + 1) / (xx + yy - diff + 1))
  if (ellipse > 6.5) return
  const axis = 0.5 * Math.atan2(2 * xy, xx - yy)
  const quality =
    Math.min(1, contrast / 80) * 0.35 +
    Math.min(1, rise / 90) * 0.25 +
    Math.min(1, mean / 215) * 0.22 +
    Math.min(1, area / 15) * 0.18
  const length = Math.sqrt(6 * (xx + yy + diff))
  const iso = isolated / count
  return {
    ms,
    x,
    y,
    u: x - shift.x,
    v: y - shift.y,
    area,
    mean,
    axis,
    ellipse,
    length,
    iso,
    open,
    dirt: dirt / count,
    plain,
    quality,
    light: sampler.previous[center]
  }
}

// At wide zoom a distant player's white pants can form a smooth, bright
// four-pixel spot. Look for a narrow dark jersey moving just above it.
// Compare both sides on each scanline so a horizontal dirt edge is harmless.
function jerseyAbove(p, light, exposure) {
  const x = Math.round(p.x),
    y = Math.round(p.y)
  if (x < 11 || x >= width - 11 || y < 10 || p.length > 15 || p.area > 85) return false
  let streak = 0
  for (let j = 4; j <= Math.min(y, 13); j++) {
    const at = (y - j) * width + x
    const center = (light[at - 2] + light[at] + light[at + 2]) / 3
    const limit = Math.min(light[at - 10], light[at + 10]) - 19 * exposure
    streak = center < limit ? streak + 1 : 0
    if (streak >= 4) return true
  }
  return false
}

// Sample rings outside the component. Foul lines and white uniforms
// tend to have other bright edges nearby, even if their centers look round.
function surround(p, pixels, light, exposure) {
  const radius = Math.max(9, 0.61 * p.length + 3)
  let support = 0,
    n = 0,
    sum = 0,
    squares = 0,
    nearby = 0
  for (const r of [radius, radius + 8, radius + 16]) {
    for (const [rx, ry] of ring) {
      const x = Math.round(p.x + rx * r),
        y = Math.round(p.y + ry * r)
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const k = y * width + x,
        l = light[k],
        j = k * 4
      if (playingSurface(pixels, j)) support++
      if (l > p.light - 22 * exposure) nearby++
      n++
      sum += l
      squares += l * l
    }
  }
  const bg = sum / n
  p.lift = (p.light - bg) / exposure
  p.spread = Math.sqrt(Math.max(0, squares / n - bg * bg)) / exposure
  p.clean = support / n
  p.clutter = nearby / n
  p.jersey = p.open && jerseyAbove(p, light, exposure)
}

// If aligning the spot also aligns its surroundings, the motion is more
// likely to be from the camera, or from a player carrying a white patch.
function carried(t, sampler, frame, pixels, tint) {
  const a = t.points.at(-2),
    b = t.points.at(-1)
  if (!a || b.seq !== a.seq + 1) return
  const r = Math.max(14, 0.59 * b.length + 6)
  let mobile = 0,
    fixed = 0,
    n = 0,
    color = 0,
    samples = 0
  for (const [rx, ry] of ring) {
    for (const size of [r, r + 9, r + 19, r + 34, r + 56, r + 84]) {
      const x = Math.round(b.x + rx * size),
        y = Math.round(b.y + ry * size)
      const u = Math.round(a.x + rx * size),
        v = Math.round(a.y + ry * size)
      const px = x - frame.dx,
        py = y - frame.dy
      if (
        Math.min(x, u, px) < 0 ||
        Math.max(x, u, px) >= width ||
        Math.min(y, v, py) < 0 ||
        Math.max(y, v, py) >= height ||
        Math.hypot(px - a.x, py - a.y) < Math.max(6, 0.61 * a.length)
      )
        continue
      // Clay and green turf can have the same luminance. Compare red minus
      // green over a wider patch to catch a base moving with the infield.
      const k = (x + width * y) * 4
      const c = pixels[k] - pixels[k + 1]
      const still = tint[(px >> 2) + (py >> 2) * (width / 4)]
      const attached = tint[(u >> 2) + (v >> 2) * (width / 4)]
      color += Math.min(55, Math.abs(c - still)) - Math.min(55, Math.abs(c - attached))
      samples++
      if (size > r + 19) continue
      const l = sampler.previous[x + y * width]
      fixed += Math.min(50, Math.abs(l - sampler.gray[px + py * width]))
      mobile += Math.min(50, Math.abs(l - sampler.gray[u + v * width]))
      n++
    }
  }
  if (n > 14) t.affinity += (fixed - mobile) / n
  if (samples > 32) t.colorAffinity += color / samples
}

// In a tight side view a fast pitch can leave only two faint, long exposures.
// Match both the blur axes and the direction of travel, with the releasing
// player's stride and arm extension as independent evidence.
function motionStreaks(frame, sampler, pixels, pitcher) {
  const { exposure, ms, shift } = frame
  const high = Math.max(48, pitcher.y - pitcher.h * 0.3)
  const low = Math.min(height * 0.77, pitcher.y + pitcher.h * 0.72)
  const box = {
    left: Math.max(3, frame.dx + 2),
    right: width + Math.min(-3, frame.dx - 2),
    top: Math.floor(high),
    bottom: Math.ceil(low)
  }
  const list = []
  movingHighlights(sampler, frame, box, 101 * exposure, 20 * exposure, (p) => {
    const { x, y, w, h, area, xx, yy, xy } = p
    if (area < 160 || area > 3000 || Math.max(w, h) < 46 || Math.max(w, h) > 180) return
    const diff = Math.hypot(xx - yy, 2 * xy)
    if (xx + yy + diff < 38 * (xx + yy - diff + 1)) return
    const axis = 0.5 * Math.atan2(2 * xy, xx - yy)
    const length = Math.sqrt(6 * (xx + yy + diff))
    if (area / length < 3 || area / length > 21) return
    // A line painted on the grass continues beyond the ends of a moving streak.
    const spot = { ms, x, y, u: x - shift.x, v: y - shift.y, area, length, axis, light: p.sum / area }
    let grass = 0
    for (const dx of [-0.75, -0.3, 0, 0.3, 0.75])
      for (const side of [-1, 1]) {
        const dw = (area / length) * 0.8 + 6
        const u = Math.round(x + Math.cos(axis) * dx * length - side * Math.sin(axis) * dw)
        const v = Math.round(y + Math.sin(axis) * dx * length + side * Math.cos(axis) * dw)
        if (u < 0 || u >= width || v < 0 || v >= height) continue
        const j = (v * width + u) * 4
        if (pixels[j + 1] > pixels[j] + 4 && pixels[j + 1] > pixels[j + 2] + 17) grass++
      }
    if (grass >= 7) list.push(spot)
  })
  return list
}

function streakPair(before, now, player) {
  for (const b of now)
    for (const a of before) {
      const dt = b.ms - a.ms,
        dx = b.u - a.u,
        dy = b.v - a.v,
        distance = Math.hypot(dx, dy)
      if (
        dt < 12 ||
        dt > 82 ||
        distance < a.length * 0.85 ||
        distance > a.length * 3.6 ||
        Math.abs(Math.log(b.length / a.length)) > 0.26 ||
        Math.abs(a.light - b.light) > 20 ||
        Math.abs(Math.log(a.area / b.area)) > 0.45
      )
        continue
      if ([a, b].some((p) => Math.abs(Math.sin(p.axis - Math.atan2(dy, dx))) > 0.135)) continue
      const shoulder = { x: player.x + player.w / 2, y: player.y + player.h * 0.25 }
      if (dist(shoulder, a) > player.h * 1.25 || dist(shoulder, b) - dist(shoulder, a) < 0.74 * distance)
        continue
      return { signal: 'pitchStreak', points: [a, b], distance }
    }
}

function collect(frame, sampler, pixels) {
  const spots = []
  const { dx, dy, exposure } = frame
  const box = {
    left: Math.max(6, dx + 2),
    right: width + Math.min(-6, dx - 2),
    top: Math.max(7, dy + 2),
    bottom: Math.min(height - 8 + dy, Math.round(height * 0.875))
  }
  movingHighlights(sampler, frame, box, 151 * exposure, 30 * exposure, (p) => {
    const spot = features(p, frame, sampler, pixels)
    if (spot) spots.push(spot)
  })
  if (spots.length > 42) {
    // Bright spectators and ad lettering can crowd out a smaller ball.
    const priority = (p) => p.quality + (p.plain || p.open ? 0.12 : 0)
    spots.sort((a, b) => priority(b) - priority(a))
    spots.length = 42
  }
  for (const p of spots) {
    surround(p, pixels, sampler.previous, exposure)
    if (p.open && p.length <= 14) p.companion = companion(sampler.previous, p, exposure)
  }
  return spots.filter((p) => {
    if (p.plain) return p.spread < 30
    return !p.open || p.area > 160 || !onLine(p, sampler.previous, (p.mean - 17) * exposure)
  })
}

function fits(axis, dx, dy, step) {
  return Math.abs(Math.cos(axis) * dx + Math.sin(axis) * dy) / step > 0.8
}

function append(t, b) {
  const ps = t.points,
    a = ps.at(-1)
  const dt = b.ms - a.ms
  if (dt < 8 || dt > 150 || b.seq - a.seq > 2 || ps.length >= 34) return
  if (ps.length === 1 && b.seq - a.seq > 1 && dt > 100) return
  const dx = b.u - a.u,
    dy = b.v - a.v
  const step = Math.hypot(dx, dy)
  const scale = Math.abs(Math.log(b.area / a.area))
  const frames = Math.max(0.56, dt / 33.333)
  if (step < 2 || step < Math.sqrt(b.area) * 0.32 || step > Math.min(330, 154 * frames + 4) || scale > 0.86)
    return
  if (Math.abs(a.mean - b.mean) > 53) return
  if (b.ellipse > 2.25 && !fits(b.axis, dx, dy, step)) return
  const speed = step / frames
  if (ps.length > 1) {
    const similarity = (t.dx * dx + t.dy * dy) / (step * t.step)
    // Broadcast slow motion and frame conversion can alternate one and two
    // source intervals. Allow this for aligned segments of the same ball.
    if (similarity < 0.57) return
    const ratio = Math.max(speed, t.speed) / Math.min(speed, t.speed)
    // A skipped step can pair a shoe or a cap with the actual ball.
    // Let the next pair start its own path if velocity is inconsistent.
    if (ps.length <= 3 && a.seq - ps.at(-2).seq > 1 && (similarity < 0.88 || ratio > 2)) return
    // Both timestamps were rounded to whole milliseconds. Two adjacent
    // 30 fps intervals may read 33 and 34 ms. For an already confirmed,
    // aligned close-up, reject only if the speed jump exceeds that uncertainty.
    const priorDt = a.ms - ps.at(-2).ms
    const rounding = t.signal === 'closeFlight' && similarity > 0.98 ? 1 / dt + 1 / priorDt : 0
    if (ratio > 2.65 * (1 + rounding) && Math.max(step, t.step) > Math.min(step, t.step) * 1.9) return
    if (similarity < 0.9 && ratio > 1.9) return
  }
  const small = Math.min(t.small ?? a.area, b.area)
  const large = Math.max(t.large ?? a.area, b.area)
  if (large > small * 4.6) return
  return {
    points: [...ps, b],
    dx,
    dy,
    speed,
    step,
    small,
    large,
    affinity: t.affinity ?? 0,
    colorAffinity: t.colorAffinity ?? 0,
    score: t.score + b.quality + 0.32 - 0.44 * scale - (b.seq - a.seq > 1 ? 0.65 : 0)
  }
}

function qualify(t) {
  const ps = t.points,
    n = ps.length
  if (n < 4 || t.affinity > 1.5 * (n - 1) || rigidPair(ps)) return false
  const a = ps[0],
    b = ps.at(-1)
  const dx = b.u - a.u,
    dy = b.v - a.v
  const d = Math.hypot(dx, dy)
  const screenTravel = dist(a, b)
  // During a tracking pan, most of the displacement is in field coordinates.
  // Still require screen movement so a fixed logo cannot qualify.
  const following = d > 125 && n >= 6 && screenTravel < d * 0.2
  if (t.colorAffinity > (following ? 3 : 2) * (n - 1) && t.affinity > -(n - 1)) return false
  if (d < 34 || d / (b.ms - a.ms) < 0.118 || b.ms - a.ms > 1100 || screenTravel < (following ? 7 : 16))
    return false
  // A bag can appear to move across bare dirt when the pan has too
  // few landmarks. Its broad horizontal shape stays level even while its
  // centre moves diagonally. A streak follows the ball's direction.
  const flatOnDirt = ps.filter(
    (p) => p.dirt >= 0.8 && p.area >= 50 && p.ellipse > 1.95 && Math.abs(p.axis) < 0.15
  )
  if (
    flatOnDirt.length >= Math.max(4, n * 0.78) &&
    Math.abs(dy) > 0.16 * d &&
    Math.abs(b.y - a.y) > screenTravel * 0.16
  )
    return false
  let cleared = 0,
    quality = 0,
    open = 0,
    aligned = 0,
    travel = 0,
    iso = 0,
    size = 0,
    flat = 0
  for (let i = 0; i < n; i++) {
    const p = ps[i]
    if (p.gone) cleared++
    if (p.open) open++
    iso += p.iso
    size += p.length
    if (p.ellipse > 2.35) flat++
    if (p.ellipse < 1.8 || fits(p.axis, dx, dy, d)) aligned++
    quality += p.quality
    if (i) travel += Math.hypot(p.u - ps[i - 1].u, p.v - ps[i - 1].v)
  }
  if (cleared < Math.max(3, (n - 1) * 0.74) || aligned < n * 0.74 || travel > d * 1.13) return false
  const avg = (key) => ps.reduce((sum, p) => sum + p[key], 0) / n
  // A ball crossing netting or the edge of the mound loses its smooth
  // background. Only relax the texture check when both color and brightness
  // show that the surrounding scene moves independently of the ball.
  const independent = t.affinity < -2 * (n - 1) && t.colorAffinity < -2 * (n - 1)
  const boundary =
    independent &&
    n >= 6 &&
    open > 0 &&
    t.small >= 36 &&
    t.large < t.small * 2.1 &&
    quality / n > 0.85 &&
    travel < d * 1.05 &&
    avg('clean') >= 0.66 &&
    avg('clutter') < 0.009 &&
    avg('lift') > 85
  const wide = open >= n * 0.76 || boundary
  // Low-rate input may contain only four or five original images. Require
  // consecutive observations spanning enough time and a clean trajectory.
  const sparse =
    b.seq - a.seq === n - 1 &&
    b.ms - a.ms >= (n - 1) * 55 &&
    d > 60 &&
    aligned === n &&
    travel < d * 1.045 &&
    avg('clutter') < 0.009 &&
    avg('lift') > 81 &&
    t.large <= t.small * 3.2 &&
    quality / n > 0.82
  // A fly ball can cross a dark wall or a clear sky. Require a longer
  // isolated run with vertical motion to reject scrolling titles.
  const plain =
    (n >= 7 || (sparse && n >= 5)) &&
    ps.every((p) => p.plain) &&
    d > 65 &&
    Math.abs(dy) > 20 &&
    Math.abs(b.y - a.y) > 10 &&
    travel < d * 1.055 &&
    t.large < 3.2 * t.small &&
    avg('clutter') < 0.012 &&
    avg('spread') < 15 &&
    avg('lift') > 90 &&
    quality / n > 0.84
  const pan = Math.hypot(b.x - a.x - dx, b.y - a.y - dy)
  if (pan > d * 0.55 && screenTravel > d * 0.34) return false
  if (wide) {
    if (ps.filter((p) => p.jersey).length >= Math.max(3, n * 0.62)) return false
    // A white base crossing a dirt strip during a fast pan stays wide,
    // flat and nearly level. A moving ball can traverse the same strip but
    // should not also carry the ground pattern for the whole observation.
    if (
      !independent &&
      t.colorAffinity >= -0.25 * (n - 1) &&
      Math.abs(dy) < d * 0.23 &&
      Math.abs(b.y - a.y) < screenTravel * 0.23 &&
      avg('dirt') > 0.73 &&
      avg('ellipse') > 2.15 &&
      avg('length') > 7 &&
      ps.filter((p) => Math.abs(p.axis) < 0.16).length >= n * 0.8
    )
      return false
    if (
      (n < 5 && !(sparse && open === n && avg('spread') < 9)) ||
      d < Math.sqrt(t.large) * 3 ||
      iso / n < 0.959 ||
      t.large > 560
    )
      return false
    if (t.small < 10 && (n < 6 || d < 61 || d / (b.ms - a.ms) < 0.32)) return false
    // Downscaling dulls a small ball. A sustained path over clean, even turf
    // still has high local contrast compared with the background noise.
    const smooth =
      n >= 6 &&
      d > 80 &&
      avg('spread') < 9 &&
      avg('clean') > 0.95 &&
      t.small >= 8 &&
      t.large <= 60 &&
      t.affinity <= 0
    if (
      quality / n < (smooth ? 0.68 : 0.74) ||
      avg('clutter') > 0.015 ||
      avg('spread') > (boundary ? 30 : independent ? 22 : 13) ||
      avg('lift') < (smooth ? 55 : 72) ||
      (!boundary && avg('clean') < 0.9)
    )
      return false
    if (flat / n > 0.32 && d < size * 1.12) return false
    // At lower capture rates a moving base can travel farther between samples
    // than its own length. Check elongation against elapsed time as well.
    const speed = d / (b.ms - a.ms)
    if (!independent && avg('ellipse') > 1.6 && speed < (size / n) * 0.03) return false
    if (speed < 0.235 && (avg('lift') < 90 || avg('ellipse') > 1.8)) return false
    if (t.large / t.small > 3.6 && quality / n < 0.83) return false
  } else if (!plain) {
    if (
      d < 130 ||
      d / (b.ms - a.ms) < 0.72 ||
      t.small < 194 ||
      t.large > t.small * 1.53 ||
      quality / n < 0.91 ||
      travel > d * 1.012 ||
      d < size * 1.1 ||
      iso / n < 0.91 ||
      b.seq - a.seq >= n ||
      Math.min(a.y, b.y) < 42 ||
      Math.max(a.y, b.y) > height * 0.82
    )
      return false
  }
  t.signal = wide ? 'openField' : plain ? 'plainFlight' : 'closeFlight'
  t.distance = Math.round(d)
  return true
}

// A close, missed throw can pass directly in front of a fielder.
// The normal background and box tests reject the middle of the arc.
// Use only measured round highlights crossing the field at high speed,
// with an aligned trajectory before and after the changing background.
export function acrossUniform(frames) {
  if (frames.length < 6) return
  const end = frames.at(-1)
  for (const point of end) {
    for (const old of frames.slice(-3, -1).reverse()) {
      for (const pen of old) {
        const dt = point.ms - pen.ms,
          dx = pen.x - point.x,
          dy = pen.y - point.y
        const speed = Math.hypot(dx, dy) / dt
        if (dt < 16 || dt > 86 || speed < 0.68 || speed > 2.8) continue
        const ps = [point, pen]
        let first = pen,
          vx = dx / dt,
          vy = dy / dt
        for (let i = frames.indexOf(old) - 1; i >= 0; i--) {
          const gap = first.ms - frames[i][0]?.ms
          if (!gap) continue
          if (gap < 12 || gap > 90) break
          let best,
            err = 4 + gap * 0.21
          for (const p of frames[i]) {
            const x = p.x - first.x,
              y = p.y - first.y
            const dis = Math.hypot(x, y)
            const delta = Math.hypot(x - vx * gap, y - vy * gap)
            if (
              delta >= err ||
              dis < 0.66 * gap ||
              dis > 2.8 * gap ||
              x * dx + y * dy < 0.973 * dis * Math.hypot(dx, dy) ||
              Math.abs(Math.log(p.area / first.area)) > 0.62
            )
              continue
            err = delta
            best = p
          }
          if (!best) continue
          vx = (best.x - first.x) / gap
          vy = (best.y - first.y) / gap
          first = best
          ps.push(best)
        }
        if (ps.length < 6) continue
        const distance = dist(first, point)
        if (
          distance < 208 ||
          point.ms - first.ms < 158 ||
          Math.abs(first.y - point.y) < 90 ||
          Math.max(...ps.map((p) => p.area)) > 2.15 * Math.min(...ps.map((p) => p.area)) ||
          ps.filter((p) => p.clean > 0.65).length < 3 ||
          !ps.some((p) => p.clean < 0.42) ||
          ps.filter((p) => p.quality > 0.9).length < ps.length * 0.78
        )
          continue
        return { signal: 'openField', points: ps.reverse(), distance }
      }
    }
  }
}

export class CameraFlights {
  constructor() {
    this.tint = new Int16Array((width * height) / 16)
    this.zoomBall = new ZoomBall()
    this.reset()
  }
  reset() {
    this.zoomBall.reset()
    this.crossing = []
    this.seq = 0
    this.recent = []
    this.tracks = []
    this.streaks = []
  }
  update(f, sampler, pixels, pitcher = null) {
    if (f.cut) this.reset()
    const round = this.zoomBall.update(f, sampler, pixels)
    if (f.cut) return
    const { ms, shift } = f
    const streaks = pitcher ? motionStreaks(f, sampler, pixels, pitcher) : []
    const pair = pitcher && streakPair(this.streaks, streaks, pitcher)
    this.streaks = streaks
    this.recent = this.recent.filter((p) => ms - p.ms <= 170)
    for (const p of this.recent) {
      if (p.gone) continue
      const x = Math.round(p.u + shift.x),
        y = Math.round(p.v + shift.y)
      if (
        x >= 0 &&
        x < width &&
        y >= 0 &&
        y < height &&
        p.light - sampler.previous[x + y * width] > 31 * f.exposure
      )
        p.gone = true
    }
    const now = collect(f, sampler, pixels)
    this.crossing.push(
      f.field
        ? now.filter(
            (p) =>
              p.area >= 68 &&
              p.area <= 360 &&
              p.quality > 0.83 &&
              p.ellipse < 1.95 &&
              p.lift > 65 &&
              p.iso > 0.76
          )
        : []
    )
    if (this.crossing.length > 12) this.crossing.shift()
    const crossing = this.crossing.at(-1).length && acrossUniform(this.crossing)
    if (now.length || f.delta > 0.5) this.seq++
    const prior = this.tracks.filter((t) => ms - t.points.at(-1).ms <= 150 && ms - t.points[0].ms <= 1100)
    const next = []
    for (const p of now) {
      p.seq = this.seq
      let best, pair
      for (const path of prior) {
        const branch = append(path, p)
        if (!branch) continue
        if (path.points.length === 1) {
          if (!pair || pair.score < branch.score) pair = branch
        } else if (!best || best.score < branch.score) best = branch
      }
      if (best) {
        carried(best, sampler, f, pixels, this.tint)
        next.push(best)
      }
      if (pair) {
        carried(pair, sampler, f, pixels, this.tint)
        next.push(pair)
      }
      next.push({ points: [p], score: p.quality })
    }
    this.recent.push(...now)
    let index = 0
    for (let y = 2; y < height; y += 4)
      for (let x = 2; x < width; x += 4) {
        const i = (y * width + x) * 4
        this.tint[index++] = pixels[i] - pixels[i + 1]
      }
    // Keep every possible start for two frame changes, including a ball
    // which briefly overlaps a glove. collect() bounds each frame to 42 spots.
    this.tracks = next.concat(prior.filter((t) => this.seq - t.points.at(-1).seq < 2))
    return round || pair || crossing || next.filter(qualify).sort((a, b) => b.score - a.score)[0]
  }
}
