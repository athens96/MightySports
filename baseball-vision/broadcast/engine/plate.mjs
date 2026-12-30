import { center, bottom } from './actors.mjs'
import { dist, width, height, movingHighlights } from './field.mjs'

// A center-field camera projects a pitch onto a very small part of the
// image. The batter and catcher's detection boxes often cover the whole
// flight. Look for bright, transient objects in that area in camera-stabilized
// coordinates. Box overlap and a textured background are allowed here.
function core(gray, x, y) {
  const k = Math.round(x) + Math.round(y) * width
  return (gray[k] * 2 + gray[k - 1] + gray[k + 1] + gray[k - width] + gray[k + width]) / 6
}

function zone(roles, frame) {
  const { pitcher, catcher, batter } = roles
  if (roles.view !== 'plate' || !pitcher || !catcher || !batter) return
  const pc = center(pitcher),
    home = center(catcher)
  if (
    bottom(pitcher) - bottom(catcher) < (roles.compressed ? 18 : 45) ||
    bottom(pitcher) - bottom(batter) < (roles.compressed ? 18 : 40) ||
    Math.abs(pc.x - home.x) > width * (batter.h > catcher.h * 1.32 ? 0.43 : 0.36) ||
    Math.abs(center(batter).x - home.x) > width * 0.23
  )
    return
  const radius = Math.max(78, Math.min(176, catcher.h))
  const sign = Math.sign(home.x - pc.x)
  const front = (home.x - center(batter).x) * sign
  const lane = Math.abs(home.x - pc.x)
  return {
    ms: frame.ms,
    pc,
    home,
    radius,
    pitcher: pitcher.id,
    sign,
    inFront: front > radius * 0.54 && front < lane * 0.77,
    box: pitcher,
    batter
  }
}

// A white ball can merge into a jersey, a chalk line, or the bright turf.
// Segment just the change in illumination. Reuse the sampler's
// empty work buffers after its full-frame pass. No extra video frames are kept.
function transientPeaks(sampler, frame, z, spots) {
  const { home, pc, radius } = z
  const { exposure } = frame
  const left = Math.max(10, Math.floor(Math.min(pc.x, home.x) - radius * 0.38))
  const right = Math.min(width - 10, Math.ceil(Math.max(pc.x, home.x) + radius * 0.38))
  const top = Math.max(12, Math.floor(home.y - radius * 1.15))
  const bottom = Math.min(height - 12, Math.ceil(home.y + radius * 0.93))
  movingHighlights(
    sampler,
    frame,
    { left, right, top, bottom },
    169 * exposure,
    38 * exposure,
    ({ x, y, w, h, area, sum, delta, bright }) => {
      if (
        area < 9 ||
        area > 205 ||
        Math.max(w, h) > 21 ||
        Math.min(w, h) < Math.max(3, 0.36 * Math.max(w, h)) ||
        area / (w * h) < 0.43 ||
        bright < 192 * exposure
      )
        return
      if (
        spots.some(
          (p) => Math.abs(x - p.x) < Math.max(4, p.w * 0.55) && Math.abs(y - p.y) < Math.max(4, p.h * 0.55)
        )
      )
        return
      const lift = delta / area / exposure
      const quality =
        0.36 * Math.min(1, lift / 104) +
        0.28 * Math.min(1, area / 32) +
        0.18 * Math.min(1, area / (w * h) / 0.68) +
        0.18 * Math.min(1, sum / area / (218 * exposure))
      spots.push({ x, y, w, h, area, quality, lift })
    }
  )
}

// Compare the texture around the spot against two hypotheses. On a moving
// shin guard or uniform, the surrounding pattern travels with the white patch.
// A flying ball instead leaves most of the surrounding pattern in place.
function surroundingMotion(t, sampler, frame) {
  const b = t.points.at(-1),
    a = t.points.at(-2)
  if (b.index !== a.index + 1) return
  const { previous: now, gray: prior } = sampler
  const x = Math.round(b.x),
    y = Math.round(b.y)
  const fx = Math.round(a.x),
    fy = Math.round(a.y)
  if (Math.min(x, fx, y, fy, width - x, width - fx, height - y, height - fy) < 26) return
  let mobile = 0,
    fixed = 0,
    count = 0
  for (let py = -18; py <= 18; py += 3)
    for (let px = -18; px <= 18; px += 3) {
      const d = px * px + py * py
      if (d < 100 || d > 355) continue
      const ax = x + px - frame.dx,
        ay = y + py - frame.dy
      if ((ax - fx) ** 2 + (ay - fy) ** 2 < 60) continue
      const k = now[x + px + (y + py) * width]
      mobile += Math.min(70, Math.abs(k - prior[fx + px + (fy + py) * width]))
      fixed += Math.min(70, Math.abs(k - prior[ax + ay * width]))
      count++
    }
  if (count) t.relative += (mobile - fixed) / count
}

function extend(t, p, sign, occluder) {
  const a = t.points.at(-1)
  const dt = p.ms - a.ms
  const gap = p.index - a.index > 1
  if (dt <= 0 || dt > 140) return
  // The ball can disappear against a jersey. Cross one short occlusion
  // only over a measured batter, with an independent delivery cue. Keep
  // the hole in the coordinates and require three sightings on exit.
  const hidden = p.index - a.index > 2 || (gap && dt > 96)
  if (hidden) {
    if (
      !occluder ||
      t.bridge ||
      t.points.length < 4 ||
      p.index - a.index > 4 ||
      t.vx * sign < 3 ||
      t.relative < 0 ||
      p.quality < 0.84 ||
      p.rise < 32 ||
      t.points.some((q) => q.quality < 0.8 || q.onPitcher)
    )
      return
    const x = (a.x + p.x) / 2,
      y = (a.y + p.y) / 2
    if (x < occluder.x || x > occluder.x + occluder.w || y < occluder.y || y > bottom(occluder)) return
  }
  const dx = p.u - a.u,
    dy = p.v - a.v
  const step = Math.hypot(dx, dy)
  const frames = Math.max(0.55, dt / 33.333)
  const maxStep = hidden && t.arrived ? 84 : 70
  if (step < 1.45 || step > Math.min(maxStep, 20 * frames + 5) || dx * sign < -2 * frames) return
  if (step > Math.sqrt(p.area) * 0.95 && p.rise < 19) return
  const scale = Math.abs(Math.log(p.area / a.area))
  // A ball against a white sleeve can expose only part of its area. Accept
  // a smaller bright component or another one-frame gap only on a flight
  // already seen entering the plate, close to its stabilized velocity.
  const supported =
    t.arrived &&
    t.points.length >= 6 &&
    dt <= 75 &&
    p.quality >= 0.9 &&
    p.rise >= 60 &&
    !p.onPitcher &&
    t.speed >= 3 &&
    Math.hypot(dx / frames - t.vx, dy / frames - t.vy) <= 3.7
  if (gap && t.gap && !(supported && t.points.length >= 8 && !t.secondGap)) return
  const partial =
    supported &&
    !gap &&
    !t.partial &&
    p.area >= 0.35 * a.area &&
    p.area >= 0.23 * t.large &&
    p.area < 0.6 * t.large &&
    (scale > 0.69 || p.area * 2.6 < t.large)
  if (scale > 0.69 && !partial && !(t.partial && p.area >= t.small && p.area <= t.large)) return
  // Discard an incompatible branch before it can outscore a valid shorter
  // sequence that starts just after a blurred release.
  const small = partial ? t.small : Math.min(t.small ?? a.area, p.area)
  const large = Math.max(t.large ?? a.area, p.area)
  if (large > small * 2.6) return
  const vx = dx / frames,
    vy = dy / frames,
    speed = step / frames
  let cost = 0
  if (t.points.length > 1) {
    const cosine = (vx * t.vx + vy * t.vy) / (speed * t.speed)
    if (cosine < 0.35 || (t.points.length >= 4 && dt >= 90 && cosine < 0.78)) return
    const error = Math.hypot(vx - t.vx, vy - t.vy)
    if (hidden && (cosine < 0.94 || error > t.speed * 0.4)) return
    const limit = 3.3 + 0.54 * Math.min(speed, t.speed)
    const jitter = cosine > 0.88 && Math.abs(step - t.step) < Math.min(step, t.step) * 0.8 && dt < 85
    if (error > limit && !jitter) return
    cost = Math.min(1, error / limit) * 0.55
  }
  return {
    points: [...t.points, p],
    vx,
    vy,
    speed,
    step,
    gap,
    secondGap: t.secondGap || (gap && t.gap),
    partial,
    bridge: hidden ? t.points.length : t.bridge,
    small,
    large,
    relative: t.relative ?? 0,
    score: t.score + p.quality + 0.45 - scale * 0.7 - cost - Math.max(0, dt - 55) * 0.006
  }
}

// A pitch heading almost straight into the lens can curve down with hardly
// any horizontal progress. Require the pitcher's arm extension and follow-
// through, plus an independent, compact track toward the lower catch zone.
function dropping(t, z, cue) {
  const ps = t.points,
    first = ps[0],
    last = ps.at(-1)
  const down = last.v - first.v
  if (
    !cue ||
    ps.length < 6 ||
    down < 22 ||
    Math.abs(last.u - first.u) > 0.36 * down ||
    t.relative < 0 ||
    t.large > t.small * 1.55
  )
    return false
  const target = { x: z.home.x, y: z.home.y + z.radius * 0.27 }
  return (
    dist(first, target) - dist(last, target) > down * 0.4 &&
    ps.every((p, i) => !p.onPitcher && p.quality > 0.82 && (!i || p.v > ps[i - 1].v))
  )
}

// Some center-field cameras align with the path to home. A delivery
// can have very little horizontal travel even over a long visible drop.
// Rescue only an already tracked arc after a matching pitcher movement.
export function steepPitch(points, delivery, pitch) {
  if (
    !delivery ||
    !pitch ||
    pitch.kind !== 'pitch' ||
    pitch.view !== 'plate' ||
    pitch.ball.length ||
    !pitch.signals.includes('followThrough') ||
    points.length < 8
  )
    return false
  const { home, pitcher } = delivery
  if (!home || !pitcher) return false
  const first = points[0],
    last = points.at(-1)
  const dt = last.ms - first.ms,
    sign = Math.sign(home.x - pitcher.x)
  const dx = sign * (last.u - first.u),
    dy = last.v - first.v
  if (
    Math.abs(first.ms - pitch.ms) > 510 ||
    dt < 230 ||
    dt > 560 ||
    dx < 4 ||
    dx > 45 ||
    dy < 42 ||
    dy > 125 ||
    first.y > home.y - 45 ||
    dist(last, home) > 85 ||
    dist(first, home) - dist(last, home) < 36 ||
    (first.x - pitcher.x) * sign < 35 ||
    (last.x - home.x) * sign > 15 ||
    Math.abs(last.x - last.u - first.x + first.u) + Math.abs(last.y - last.v - first.y + first.v) > 9
  )
    return false
  const areas = points.map((p) => p.area)
  if (Math.min(...areas) < 8 || Math.max(...areas) > 4 * Math.min(...areas)) return false
  const half = points[points.length >> 1]
  if (last.v - half.v < dy * 0.56 || last.v - half.v < 32) return false
  return points.every((p, i) => {
    if (!i) return true
    const prev = points[i - 1]
    return (
      p.ms > prev.ms &&
      p.ms - prev.ms <= 105 &&
      (p.u - prev.u) * sign >= -1 &&
      p.v - prev.v >= -5 &&
      p.v - prev.v <= (p.ms - prev.ms) * 0.39
    )
  })
}

function arrival(t, zone, { pitch, motion, extension }) {
  const ps = t.points,
    n = ps.length
  if (n < 3 || (t.bridge && (n - t.bridge < 3 || t.relative < 0))) return false
  const first = ps[0],
    last = ps.at(-1),
    span = last.ms - first.ms
  const drop = dropping(t, zone, extension || pitch)
  const delivered = pitch || drop || (motion && span >= 54 * (n - 1))
  if (!delivered && n < 5) return false
  if (span < 75 || span > 570 || t.score / n < 0.77 || t.relative < -1.5 * (n - 1)) return false
  const { home, sign, radius } = zone
  const d = Math.hypot(last.u - first.u, last.v - first.v)
  // A low crouch puts a high release near the top of the search area.
  // Keep that extra strip only for a compact track closing on the catcher
  // independently of nearby players. An upward leg swing below the mitt can
  // otherwise preempt the pitch before the ball leaves the hand.
  if (first.y > home.y + radius * 0.25 && last.v < first.v - 6) {
    // A sidearm or submarine delivery can climb from below the mitt. A
    // short patch moving up with the pitcher's leg is ambiguous until it
    // travels far enough up and inward at ball speed.
    if (
      n < 5 ||
      first.v - last.v < radius * 0.2 ||
      d / span < 0.18 ||
      dist(home, first) - dist(home, last) < d * 0.52
    )
      return false
  }
  const highArc =
    delivered &&
    n >= 9 &&
    last.v > ps[Math.floor(n / 2)].v + 10 &&
    (last.u - first.u) * sign > radius * 0.55 &&
    ps.every((p) => p.quality >= 0.84)
  if (
    first.y < home.y - radius * 0.73 &&
    (n < 5 ||
      t.relative < 0 ||
      t.large > t.small * 2 ||
      ps.some((p) => p.quality < 0.76) ||
      dist(home, first) - dist(home, last) < d * (highArc ? 0.32 : 0.56))
  )
    return false
  const dx = (last.u - first.u) * sign
  // Near a hitter's helmet, a bright glove can follow the same vertical
  // arc as the ball. A steep short segment needs repeated new highlights.
  if (
    dx < 9 &&
    last.v - first.v > 18 &&
    n <= 8 &&
    first.y < center(zone.batter).y - zone.batter.h * 0.16 &&
    ps.filter((p) => p.rise < 58).length >= 2 &&
    dist(first, center(zone.batter)) <= zone.batter.h * 0.52
  )
    return false
  // The front cleat of a left-handed batter can rise toward the
  // catcher while still above the dirt. A ball coming off the mound
  // needs evidence outside the hitter's lower body.
  if (
    zone.inFront &&
    first.y > home.y &&
    last.y < first.y - 6 &&
    ps.every(
      (p) => p.y >= center(zone.batter).y && Math.abs(p.x - center(zone.batter).x) < zone.batter.h * 0.34
    )
  )
    return false
  const progress = Math.abs(first.x - home.x) - Math.abs(last.x - home.x)
  const shift = Math.hypot(last.x - last.u - (first.x - first.u), last.y - last.v - (first.y - first.v))
  if (shift > Math.max(6, d * 0.25) || d < 16 || d / span < 0.084 || d / span > 0.59) return false
  const approaching = delivered && dx > radius * 0.42 && d / span > 0.31
  // On a bunt a measured flight may disappear in front of the batter.
  // The catcher still sets the direction. Accept only a fast, compact
  // approach to the batter with an independent delivery cue.
  const atBatter =
    zone.inFront &&
    approaching &&
    n >= 4 &&
    t.relative >= 0 &&
    dist(last, center(zone.batter)) <= zone.batter.h * 0.45 &&
    dist(home, first) - dist(home, last) > d * 0.82 &&
    ps.every((p) => p.quality >= 0.78)
  if (
    (!atBatter && dist(home, last) > radius * (approaching || drop ? 1.12 : 0.84)) ||
    (last.x - home.x) * sign > radius * 0.18
  )
    return false
  if (last.onPitcher || ps.filter((p) => p.onPitcher).length > n * 0.4) return false
  if (!drop && first.nearHome && (!delivered || dx < 18)) return false
  // At 10-12 fps require a separate delivery cue, a narrow range of sizes
  // and three independently measured centers progressing toward home.
  if (
    n === 3 &&
    (span < 140 ||
      ps[1].ms - first.ms < 56 ||
      last.ms - ps[1].ms < 56 ||
      dx < 14 ||
      progress < 12 ||
      d < 21 ||
      t.large > t.small * 1.85 ||
      t.small < 14 ||
      ps.some((p) => p.quality < 0.81 || p.rise < 32 || p.onPitcher) ||
      t.relative < 0 ||
      first.nearHome)
  )
    return false
  // An arm, a bat or a glove may stop or turn at the plate. A pitch should
  // still be moving across the frame as it gets closer to the catcher.
  const middle = ps[Math.floor(n / 2)]
  const early = ((middle.u - first.u) * sign) / (middle.ms - first.ms)
  const late = ((last.u - middle.u) * sign) / (last.ms - middle.ms)
  if (early > 0.13 && late < early * 0.42) return false
  if (!drop && (dx < 8 || progress < 6)) {
    if (!delivered || dx < -2 || dist(home, first) - dist(home, last) < 16 || n < 5) return false
  }
  let flashed = 0,
    quality = 0,
    travel = 0
  for (let i = 0; i < n; i++) {
    const p = ps[i]
    if (p.left) flashed++
    quality += p.quality
    if (i) travel += dist(p, ps[i - 1])
  }
  if (travel > d * 1.65 || flashed < Math.max(2, Math.floor(n * 0.44))) return false
  if (quality / n < 0.76 || (n < 5 && quality / n < 0.86)) return false
  if (!delivered && (d < 24 || quality / n < 0.84 || dx < 11)) return false
  t.distance = Math.round(d)
  return true
}

// A high pitch can clear the catcher's mask, or cross a sign with only a
// short, unobscured segment. For an independently seen delivery, test the
// general tracker's observations as well. Fit in pan-corrected image space.
// The fit is a rejection test only. Never emit a fitted or predicted point.
export function deliveryArc(points, pc, home) {
  if (points.length < 5 || points.length > 18) return false
  const a = points[0],
    b = points.at(-1),
    sign = Math.sign(home.x - pc.x)
  const dx = b.u - a.u,
    dy = b.v - a.v,
    span = b.ms - a.ms
  if (
    !sign ||
    span < 125 ||
    span > 520 ||
    dx * sign < 38 ||
    (dx * sign) / span < 0.12 ||
    (dx * sign) / span > 0.65 ||
    (a.x - pc.x) * sign < 12 ||
    (home.x - a.x) * sign < 31 ||
    (b.x - home.x) * sign > 56 ||
    Math.abs(home.x - b.x) > 106 ||
    a.y > home.y - 36 ||
    a.y < home.y - 168 ||
    b.y > home.y + 32 ||
    b.y < home.y - 151 ||
    Math.hypot(b.x - a.x - dx, b.y - a.y - dy) > 9
  )
    return false
  const area = points.map((p) => p.area)
  if (
    Math.min(...area) < 10 ||
    Math.max(...area) > 152 ||
    Math.max(...area) > Math.min(...area) * 2.8 ||
    points.filter((p) => p.inside || p.onPitcher).length > points.length * 0.4 ||
    points.some((p) => p.quality < 0.58 || p.lift < 42) ||
    points.filter((p) => p.quality < 0.76).length > 1 ||
    points.reduce((n, p) => n + p.quality, 0) < points.length * 0.83
  )
    return false
  let total = 0,
    weight = 0
  for (const [i, p] of points.entries()) {
    const s = (p.ms - a.ms) / span,
      w = s * (1 - s)
    if (
      i &&
      (p.ms <= points[i - 1].ms || p.ms - points[i - 1].ms > 101 || (p.u - points[i - 1].u) * sign < 0.5)
    )
      return false
    if (Math.abs(p.u - a.u - dx * s) > Math.max(4, Math.abs(dx) * 0.085)) return false
    total += w * (a.v + dy * s - p.v)
    weight += w * w
  }
  const curve = total / weight
  if (curve < -13 || curve > 155) return false
  return points.every((p) => {
    const s = (p.ms - a.ms) / span
    return Math.abs(p.v - a.v - dy * s + curve * s * (1 - s)) < 5
  })
}

// A compact ball can disappear into the batter or a white sign as its
// projection drops almost vertically. Require a delivery, a series of
// high-contrast transients and actual measurements on the far side of any
// gap. Do not extend a short horizontal drift on the jersey itself.
export function fallingSegment(segments, spots, z, release, now) {
  const { pc, home, sign } = z
  for (const t of segments) {
    const ps = t.points
    if (ps.length < 4 || ps.length > 11 || t.relative < 0) continue
    const a = ps[0],
      b = ps.at(-1),
      dt = b.ms - a.ms
    const dx = (b.u - a.u) * sign,
      dy = b.v - a.v
    // Sometimes only four clean frames remain between the jersey and the
    // dirt. A uniform or batting glove usually stays lit in the same area.
    // Require four bright, vacated patches with consistent downward speed.
    if (ps.length === 4) {
      if (
        b.ms !== now ||
        Math.abs(a.ms - release) > 570 ||
        dt < 85 ||
        dt > 138 ||
        dx < 3 ||
        dx > 18 ||
        dy < 24 ||
        dy > 52 ||
        dy < dx * 1.8 ||
        (a.x - pc.x) * sign < 33 ||
        (home.x - b.x) * sign < 6 ||
        (home.x - b.x) * sign > 118 ||
        home.y - a.y < 24 ||
        home.y - a.y > 105 ||
        Math.abs(home.y - b.y) > 65 ||
        dist(home, a) - dist(home, b) < 8 ||
        t.small < 12 ||
        t.large > 59 ||
        t.large > t.small * 1.52 ||
        !ps.every((p, i) => {
          if (p.onPitcher || !(p.quality >= 0.87 && p.rise >= 82 && p.lift >= 78) || (i < 3 && !p.left))
            return false
          if (!i) return true
          const dt1 = p.ms - ps[i - 1].ms
          return (
            dt1 > 0 &&
            dt1 <= 49 &&
            (p.u - ps[i - 1].u) * sign > 0 &&
            Math.abs((p.v - ps[i - 1].v) / dt1 - dy / dt) < 0.073
          )
        })
      )
        continue
      return t
    }
    if (
      Math.abs(a.ms - release) > 520 ||
      dt < 118 ||
      dt > 315 ||
      now - b.ms > 140 ||
      dx < 6 ||
      dx > 28 ||
      dy < 1 ||
      dy > 62 ||
      (a.x - pc.x) * sign < 30 ||
      (home.x - b.x) * sign < 14 ||
      (home.x - b.x) * sign > 145 ||
      home.y - a.y < 46 ||
      home.y - a.y > 122 ||
      t.large > t.small * 1.65 ||
      t.small < 12 ||
      t.large > 70 ||
      ps.some(
        (p, i) =>
          p.onPitcher ||
          p.quality < 0.9 ||
          p.lift < 72 ||
          (i > 0 && (p.v < ps[i - 1].v - 1.5 || (p.u - ps[i - 1].u) * sign < 0.4))
      ) ||
      ps.filter((p) => p.left).length < ps.length - 1
    )
      continue
    if (dy >= 21 && dy > dx && dist(a, home) - dist(b, home) > 15 && b.ms === now) return t
    if (dy >= 12 || dx < 9 || !ps.every((p) => p.left)) continue
    // During a short occlusion the measured center can merge with the
    // background. Ignore the larger merged blob. Reacquire in two frames.
    const tail = spots.filter(
      (p) =>
        p.ms - b.ms >= 60 &&
        p.ms - b.ms <= 140 &&
        p.rise >= 60 &&
        p.quality >= 0.84 &&
        !p.onPitcher &&
        p.area >= t.small * 0.65 &&
        p.area <= t.large * 1.35 &&
        p.v - b.v > 10 &&
        p.v - b.v < 43 &&
        (p.u - b.u) * sign >= -1 &&
        (p.u - b.u) * sign <= 13
    )
    if (
      tail.length !== 2 ||
      tail[1].ms !== now ||
      tail[1].ms - tail[0].ms < 29 ||
      !tail[0].left ||
      Math.abs(tail[0].u - tail[1].u) > 5 ||
      tail[1].v - tail[0].v < 4 ||
      dist(a, home) - dist(tail[1], home) < 20
    )
      continue
    return { points: [...ps, ...tail], distance: dist(a, tail[1]), falling: true }
  }
}

export class PlateFlights {
  constructor() {
    this.reset()
  }
  reset() {
    this.zone = null
    this.tracks = []
    this.recent = []
    this.index = 0
  }
  update(frame, sampler, roles, cues = {}) {
    if (frame.cut || !frame.field || Math.abs(frame.dx) > 6 || Math.abs(frame.dy) > 5) {
      this.reset()
      if (!frame.field || !frame.cut) return
    }
    const next = zone(roles, frame)
    if (next) {
      if (this.zone && dist(this.zone.home, next.home) > 95) this.reset()
      this.zone = next
    }
    const z = this.zone
    if (!z || frame.ms - z.ms > 500) {
      this.reset()
      return
    }
    if (frame.cut) return
    const { ms, shift } = frame
    const { home, radius, pc, sign, box } = z
    const light = sampler.previous
    this.recent = this.recent.filter((p) => ms - p.ms <= 145)
    // An object in flight brightens a spot and then vacates it. A persistent
    // white patch on a uniform or an LED sign fails this second observation.
    for (const p of this.recent) {
      if (p.left) continue
      const x = p.u + shift.x,
        y = p.v + shift.y
      if (
        x >= 2 &&
        x < width - 2 &&
        y >= 2 &&
        y < height - 2 &&
        p.peak - core(light, x, y) > 31 * frame.exposure
      )
        p.left = true
    }
    const peaks = [...sampler.compact]
    transientPeaks(sampler, frame, z, peaks)
    if (frame.delta > 0.35 || peaks.length) this.index++
    const spots = []
    for (const p of peaks) {
      if (p.quality < 0.58 || p.lift < 29 || p.area < 7 || Math.max(p.w, p.h) > 19) continue
      if (
        (p.x - pc.x) * sign < -30 ||
        (p.x - home.x) * sign > radius * 0.38 ||
        home.y - p.y > radius * 1.15 ||
        p.y - home.y > radius * 0.93 ||
        (Math.abs(p.x - home.x) > radius * 1.44 && !z.inFront)
      )
        continue
      const onPitcher = Math.abs(p.x - pc.x) < box.w * 0.45 && p.y > box.y && p.y < bottom(box)
      const nearHome = (home.x - p.x) * sign < Math.min(radius * 0.29, Math.abs(pc.x - home.x) * 0.29)
      const peak = core(light, p.x, p.y)
      const rise = (peak - core(sampler.gray, p.x - frame.dx, p.y - frame.dy)) / frame.exposure
      spots.push({
        ...p,
        ms,
        index: this.index,
        onPitcher,
        nearHome,
        u: p.x - shift.x,
        v: p.y - shift.y,
        peak,
        rise,
        left: false
      })
    }
    if (spots.length > 42) {
      spots.sort((a, b) => b.quality - a.quality)
      spots.length = 42
    }
    this.recent.push(...spots)
    const prior = this.tracks.filter((t) => ms - t.points.at(-1).ms <= 140 && ms - t.points[0].ms <= 570)
    const added = []
    for (const p of spots) {
      let best, pair
      for (const t of prior) {
        if (t.points.length >= 24) continue
        const branch = extend(t, p, sign, cues.pitch || cues.motion ? z.batter : null)
        if (!branch) continue
        if (t.points.length === 1) {
          if (!pair || branch.score > pair.score) pair = branch
        } else if (!best || branch.score > best.score) best = branch
      }
      if (best) {
        surroundingMotion(best, sampler, frame)
        added.push(best)
      }
      if (pair) {
        surroundingMotion(pair, sampler, frame)
        added.push(pair)
      }
      added.push({ points: [p], score: p.quality })
    }
    added.sort((a, b) => b.score - a.score)
    this.tracks = [...added, ...prior].slice(0, 235)
    const delivery = added.find((t) => arrival(t, z, cues))
    if (delivery) delivery.arrived = true
    else if (cues.release != null) {
      const segment = fallingSegment(this.tracks, this.recent, z, cues.release, ms)
      if (segment) return { ...segment, falling: true }
    }
    return delivery
  }
}
