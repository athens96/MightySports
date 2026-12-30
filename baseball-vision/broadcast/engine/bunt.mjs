// Bunt posture: measure the shaft across the plate for multiple
// successive frames. Work in the same shot as a measured delivery.
import { width } from './field.mjs'

const median = (a) => a.slice().sort((p, q) => p - q)[Math.floor(a.length / 2)]
function hitter(pitch) {
  const near = (path) => path?.filter((p) => p.ms >= pitch.ms - 365 && p.ms < pitch.ms + 190) ?? []
  const poses = near(pitch.platePlayers?.batter)
  const catcher = near(pitch.platePlayers?.catcher)
  if (poses.length < 2 || !catcher.length) return
  const h = median(
    poses
      .map((p) => {
        const q = p.joints
        if (!q || q[1] < 0 || q[3] < 0) return 0
        const shoulder = (q[1] + q[3]) / 2
        return Math.round(
          Math.max(q[21], q[23]) > shoulder
            ? (Math.max(q[21], q[23]) - shoulder) * 1.32
            : ((q[13] + q[15]) / 2 - shoulder) * 3.42
        )
      })
      .filter((t) => t >= 94 && t < 296)
  )
  if (!h) return
  const x = median(poses.map((p) => p.x)),
    y = median(poses.map((p) => p.y))
  const a = median(catcher.map((p) => p.x)),
    s = Math.sign(a - x)
  if (Math.abs(x - a) < h * 0.17 || Math.abs(x - a) > 1.2 * h) return
  return { x, y, h, s, poses }
}
// Chroma is helpful when a tinted barrel crosses a dark uniform.
// Keep only the color difference in the plate crop, in a reusable ring.
const left = 168,
  top = 84,
  wide = 624,
  high = 264
export function plateTint(rgba, out = new Uint8ClampedArray(wide * high)) {
  for (let y = top, j = 0; y < top + high; y++) {
    let k = (y * width + left) * 4
    for (let i = 0; i < wide; i++, k += 4) out[j++] = 100 + rgba[k] - ((rgba[k + 1] + rgba[k + 2]) >> 1)
  }
  return out
}

const paths = [0.12, 0.19, 0.26],
  tinted = [0.19, 0.26, 0.33, 0.4, 0.47]
// Scan for a long narrow section with a consistent contrast on both
// sides. Compare with the same patch 1/6 s ago, allowing for camera pan.
// The endpoints describe only the measured portion, never the whole bat.
function segment(f, prior, offset, b, color) {
  const { x, y, h, s } = b
  const stride = color ? wide : width,
    row = color ? top : offset,
    col = color ? left : 0
  const img = color ? f.tint : f.pixels,
    prev = color ? prior.tint : prior.pixels
  if (!img || !prev) return
  const r = Math.round(h * (color ? 0.055 : 0.035)),
    gap = r * stride
  const dx = Math.round(prior.x - f.x),
    dy = Math.round(prior.y - f.y)
  const diff = dx + dy * stride
  const l = Math.round(h * (color ? 0.175 : 0.21)),
    edge = color ? 13 : 17
  let best
  for (const start of color ? tinted : paths) {
    const x0 = x + s * Math.round(start * h)
    const x2 = x0 + s * l
    if (Math.min(x0, x2) < col + Math.abs(dx) || Math.max(x0, x2) >= col + stride - Math.abs(dx)) continue
    for (let cy = Math.round(y - h * 0.29); cy <= Math.round(y + h * 0.11); cy += 2)
      for (let fall = -Math.round(l * 0.65); fall <= l * 0.51; fall += 2) {
        if (
          Math.min(cy, cy + fall) < row + Math.max(r, -dy) ||
          Math.max(cy, cy + fall) >= row + img.length / stride - Math.max(r, dy)
        )
          continue
        let light = 0,
          dark = 0,
          up = 0,
          positive = 0
        for (let i = 0; i <= 10; i++) {
          const k =
            x0 - col + s * Math.round((l * i) / 10) + (cy + Math.round((fall * i) / 10) - row) * stride
          const a = img[k],
            lo = img[k - gap],
            hi = img[k + gap],
            change = a - prev[k + diff]
          const bright = Math.min(color ? Math.min(75, a - 111) : 90, a - lo, a - hi)
          const dim = Math.min(90, lo - a, hi - a)
          if (bright > edge) {
            light += bright
            up++
            if (change >= (color ? 16 : 18)) positive++
          }
          if (dim > edge) {
            dark += dim
          }
        }
        // Dark edges are common on catcher masks. Only follow a bright
        // or colored shaft, with movement on the shaft itself.
        if (up < 8 || positive < 3) continue
        const score = Math.round((light + dark) / 10 + positive * 2)
        if (score < (color ? 30 : 40) || score <= (best?.score ?? 0)) continue
        const slope = fall / l
        const ref = Math.round(cy + (0.32 - start) * h * slope)
        best = { ms: f.ms, score, ref, slope, start, motion: positive, x: x0, y: cy, x2, y2: cy + fall }
      }
  }
  return best
}

// A scrolling LED sign can cross the exact height of the batter's arms.
// Probe the band beyond the barrel for the same broad image change.
function changingBackdrop(b, p, f, prior, offset) {
  const r = Math.round(b.h * 0.035)
  const diff = Math.round(prior.x - f.x) + Math.round(prior.y - f.y) * width
  let changed = 0,
    visible = 0
  for (let j = 0; j < 24; j++) {
    const x = b.x + b.s * Math.round(b.h * (0.6 + (0.42 * j) / 23))
    if (x < 16 || x >= width - 16) continue
    for (let y = p.y - 2 * r; y <= p.y + 2 * r; y += r) {
      const k = x + (y - offset) * width
      if (k + diff < 0 || k + diff >= prior.pixels.length || k < 0 || k >= f.pixels.length) continue
      if (Math.abs(f.pixels[k] - prior.pixels[k + diff]) > 40) changed++
      visible++
    }
  }
  return visible >= 60 && changed > visible * 0.45
}

// A dark barrel across a catcher's helmet can resemble the rim of the
// mask. Require the batter to move toward home and lower both shoulders
// in the same shot. Remove camera motion using the pose pan coordinates.
function lowering(pitch, b) {
  const sample = pitch.platePlayers.batter.flatMap((p) => {
    const j = p.joints
    if (p.ms < pitch.ms - 240 || p.ms > pitch.ms + 480 || !j || j.slice(0, 4).some((k) => k < 0)) return []
    return [{ ms: p.ms, x: (j[0] + j[2]) / 2 - (p.pan?.[0] ?? 0), y: (j[1] + j[3]) / 2 - (p.pan?.[1] ?? 0) }]
  })
  const first = sample.filter((p) => p.ms <= pitch.ms + 50)
  if (first.length < 2) return false
  const x = median(first.map((p) => p.x)),
    y = median(first.map((p) => p.y))
  const toward = sample.filter(
    (p) =>
      p.ms > pitch.ms + 95 &&
      p.ms <= pitch.ms + 480 &&
      (p.x - x) * b.s >= 0.075 * b.h &&
      p.y - y > 0.082 * b.h
  )
  return (
    toward.length >= 2 &&
    toward.at(-1).ms - toward[0].ms >= 80 &&
    toward.some((p) => (p.x - x) * b.s >= 0.135 * b.h && p.y - y >= 0.115 * b.h)
  )
}
function handAt(p, q, b) {
  if (Math.abs(p.ms - q.ms) > 42) return false
  const j = p.joints
  if (!j) return false
  return [8, 10].some((k) => {
    if (j[k] < 0 || j[k + 1] < 0) return false
    const dx = (j[k] - q.x) * b.s
    return (
      dx < 0.05 * b.h &&
      dx > -0.2 * b.h &&
      Math.abs(j[k + 1] - q.y - ((q.y2 - q.y) / Math.abs(q.x2 - q.x)) * dx) < 0.08 * b.h
    )
  })
}

// A horizontal edge on a mask may move as the hitter swings in front
// of it. Reject that edge if visible wrists close to its handle stay
// on a different line. A hidden wrist or a far barrel isn't a mismatch.
function missesGrip(bat, b) {
  let apart = 0
  for (const p of b.poses) {
    if (!p.joints) continue
    let near = false
    for (const q of bat) {
      if (Math.abs(p.ms - q.ms) > 42) continue
      for (const j of [8, 10]) {
        const x = p.joints[j],
          y = p.joints[j + 1]
        if (x < 0 || y < 0 || Math.abs(x - q.x) > 0.16 * b.h) continue
        near = true
        const height = q.y + ((x - q.x) * (q.y2 - q.y)) / (q.x2 - q.x)
        if (Math.abs(height - y) <= 0.08 * b.h) return false
      }
    }
    if (near) apart++
  }
  return apart >= 2
}
function shadow(f, prior, offset, b, anchor) {
  const { x, y, h, s } = b,
    l = Math.round(h * 0.285),
    r = Math.round(h * 0.039) * width
  const img = f.pixels,
    prev = prior.pixels
  const diff = Math.round(prior.x - f.x) + Math.round(prior.y - f.y) * width
  if (
    x - h * 0.53 < 20 ||
    x + h * 0.53 >= width - 20 ||
    y - 0.33 * h <= offset + 6 ||
    y + 0.2 * h >= offset + img.length / width - 6
  )
    return
  let best
  for (const start of [0.15, 0.19, 0.24]) {
    const x0 = x + s * Math.round(start * h)
    for (let cy = Math.round(y - h * 0.16); cy <= y + h * 0.03; cy += 1)
      for (let fall = -Math.round(0.36 * l); fall <= 0.24 * l; fall += 2) {
        let motion = 0,
          low = 0,
          edge = 0,
          both = 0,
          weight = 0,
          left = 0,
          right = 0
        for (let i = 0; i <= 16; i++) {
          const k = x0 + s * Math.round((l * i) / 16) + width * (cy - offset + Math.round((fall * i) / 16))
          const a = img[k],
            u = img[k - r],
            d = img[k + r]
          if (a > 110) continue
          if (a < 78) low++
          if (Math.max(u, d) - a >= 20) {
            edge++
            if (i < 5) left++
            if (i > 11) right++
          }
          if (Math.min(u, d) - a >= 14) both++
          if (prev[k + diff] - a >= 18) motion++
          const val = Math.min(83, Math.min(u, d) - a) + 0.35 * Math.min(112, Math.max(u, d) - a)
          weight += val
        }
        if (edge < 12 || both < 5 || !left || !right || low < 12 || motion < 3) continue
        const score = Math.round(weight / 14 + motion * 2 + edge)
        const slope = fall / l,
          ref0 = cy + (0.32 - start) * h * slope
        const rank =
          score - (anchor ? Math.abs(ref0 - anchor.ref) * 2.5 + 20 * Math.abs(fall / l - anchor.slope) : 0)
        if (score < 48 || rank <= (best?.rank ?? 0)) continue
        const ref = Math.round(ref0)
        best = {
          ms: f.ms,
          rank,
          score,
          ref,
          slope,
          start,
          motion,
          y: cy,
          y2: cy + fall,
          x: x0,
          x2: x0 + s * l
        }
      }
  }
  return best
}
function held(lines, b, color, shade = false) {
  let best = []
  for (const [i, p] of lines.entries()) {
    const seq = [p]
    for (let j = i + 1; j < lines.length; j++) {
      const q = lines[j],
        last = seq.at(-1),
        dt = q.ms - last.ms
      if (dt > 106) break
      if (
        (color && (q.start < last.start - 0.09 || q.start > last.start + 0.17)) ||
        Math.abs(q.slope - last.slope) > (color ? 0.28 : 0.24) ||
        Math.abs(q.slope - p.slope) > (color ? 0.6 : 0.28) ||
        Math.abs(q.ref - last.ref) > b.h * (0.05 + 0.00045 * dt) ||
        Math.abs(q.ref - p.ref) > b.h * (color ? 0.3 : 0.17)
      )
        continue
      seq.push(q)
    }
    if (seq.length > best.length) best = seq
  }
  const a = best[0],
    z = best.at(-1)
  if (best.length < 6 || z.ms - a.ms < 164 || a.ms > b.at + 280 || z.ms < b.at + 183) return
  const mean = (key) => best.reduce((s, q) => s + q[key], 0) / best.length
  const score = mean('score'),
    motion = mean('motion')
  if (mean('ref') > b.y - 0.045 * b.h) return
  if (shade) {
    if (
      best.length < 9 ||
      z.ms - a.ms < 249 ||
      score < 72 ||
      motion < 5 ||
      Math.max(...best.map((q) => q.ref)) - Math.min(...best.map((q) => q.ref)) < b.h * 0.048
    )
      return
  } else if (color) {
    // The barrel extends toward the plate, levels off and drops. A
    // uniform moving en bloc or a single passing glove is insufficient.
    if (
      score < 46 ||
      motion < 7 ||
      z.start - a.start < 0.1 ||
      z.ref - a.ref < 0.08 * b.h ||
      Math.abs(z.slope) > 0.25 ||
      a.slope > -0.25
    )
      return
  } else {
    const refs = best.map((p) => p.ref)
    if (
      score < 59 ||
      motion < 4.95 ||
      (Math.max(...refs) - Math.min(...refs) < 0.045 * b.h && (score < 85 || motion < 6.3))
    )
      return
  }
  return best.map(({ ms, x, y, x2, y2 }) => ({ ms, x, y, x2, y2 }))
}

// A hitter can square up well before the ball leaves the hand.
// Look for a separated grip, then a short moving dark shaft with
// the highlight along its upper edge. A motionless mask rim fails.
function splitGrip(pitch, b, samples, offset) {
  const { h, s } = b
  const grips = b.poses.flatMap((p) => {
    const j = p.joints
    if (!j || j.slice(8, 12).some((n) => n < 0) || Math.abs(j[9] - j[11]) > h * 0.14) return []
    const w = Math.abs(j[8] - j[10])
    if (w < 0.145 * h || w > 0.54 * h) return []
    const k = s * (j[8] - j[10]) > 0 ? 8 : 10
    return [{ ms: p.ms, x: j[k], y: j[k + 1], w }]
  })
  if (grips.length < 2 || grips.at(-1).ms - grips[0].ms < 74 || !grips.some((g) => g.w >= h * 0.232)) return
  const x = median(grips.map((q) => q.x)),
    y = median(grips.map((q) => q.y))
  if (Math.abs(x - b.x) > 0.49 * h || Math.abs(y - b.y) > 0.32 * h || h < 108 || h > 265) return
  const length = Math.round(h * 0.205)
  if (
    x - h * 0.42 < 16 ||
    x + h * 0.42 >= width - 16 ||
    y - h * 0.28 <= offset + 9 ||
    y + h * 0.3 >= offset + samples[0][0].pixels.length / width - 9
  )
    return
  const lines = []
  for (const [f, prior] of samples) {
    const old = lines.at(-1)
    const u = f.pixels,
      v = prior.pixels
    const shift = prior.x - f.x + (prior.y - f.y) * width
    let best
    for (const start of [0.04, 0.094, 0.146]) {
      const x0 = x + s * Math.round(start * h)
      for (let y0 = Math.round(y - 0.12 * h); y0 <= y + 0.17 * h; y0++)
        for (let fall = -Math.round(0.49 * length); fall <= 0.24 * length; fall += 1) {
          let up = 0,
            down = 0,
            motion = 0,
            light = 0,
            strength = 0
          for (let k = 0; k <= 12; k++) {
            const p =
              x0 + s * Math.round((k * length) / 12) + (y0 - offset + Math.round((k * fall) / 12)) * width
            const d = u[p],
              high = Math.max(u[p - width * 3], u[p - width * 4], u[p - width * 5])
            const bg = u[p + width * 5]
            if (high - d >= 28) up++
            if (bg - d >= 13) down++
            if (v[p + shift] - d >= 17) motion++
            if (high >= 122 && high - d >= 34) light++
            strength += Math.min(87, high - d) + Math.min(34, bg - d)
          }
          if (up < 7 || down < 5 || motion < 4 || strength < 420) continue
          const slope = fall / length,
            ref = Math.round(y0 + (0.164 - start) * h * slope)
          if (old && (Math.abs(old.ref - ref) > 6 || ref < old.ref - 2 || Math.abs(old.slope - slope) > 0.16))
            continue
          const score = strength / 13 + up + down + motion
          if (score < 78 || light < 5) continue
          const rank = score - (old ? 1.75 * Math.abs(old.ref - ref) + 18 * Math.abs(old.slope - slope) : 0)
          if (rank > (best?.rank ?? -1))
            best = {
              ms: f.ms,
              x: x0,
              y: y0,
              x2: x0 + s * length,
              y2: y0 + fall,
              start,
              ref,
              slope,
              score,
              motion,
              light,
              rank
            }
        }
    }
    if (best && !changingBackdrop(b, best, f, prior, offset)) lines.push(best)
  }
  if (
    lines.length < 7 ||
    lines.at(-1).ref - lines[0].ref < 0.055 * h ||
    lines.filter((q) => q.light >= 7 && q.score >= 93).length < 5
  )
    return
  const bat = held(lines, b, false)
  if (!bat) return
  const peak = closestSample(bat, pitch)
  if (!peak || Math.abs(peak.ms - pitch.ball.at(-1).ms) > 237) return
  return { ms: peak.ms, bat, track: b.poses }
}

function closestSample(bat, pitch) {
  const last = pitch.ball.at(-1).ms
  return bat.filter((q) => q.ms >= pitch.ms).sort((p, q) => Math.abs(p.ms - last) - Math.abs(q.ms - last))[0]
}

export function heldBat(pitch, frames, offset) {
  if (pitch?.kind !== 'pitch' || pitch.view !== 'plate' || pitch.ball.length < 3 || frames.length < 10) return
  const b = hitter(pitch)
  if (!b) return
  b.at = pitch.ms
  const samples = []
  for (const [i, f] of frames.entries()) {
    const dt = f.ms - pitch.ms
    if (dt < -82 || dt > 516 || (f.clock != null && f.clock === frames[i - 1]?.clock)) continue
    const prior = frames.findLast((q) => q.ms <= f.ms - 145)
    if (prior && f.ms - prior.ms <= 205) samples.push([f, prior])
  }
  if (samples.length < 6) return
  if (lowering(pitch, b)) {
    const lines = []
    for (const [f, prior] of samples) {
      if (f.ms < pitch.ms + 48) continue
      const q = shadow(f, prior, offset, b, lines.at(-1))
      if (q) lines.push(q)
    }
    const bat = held(lines, b, false, true)
    if (bat) {
      const track = pitch.platePlayers.batter.filter((q) => q.ms >= pitch.ms - 360 && q.ms <= pitch.ms + 480)
      const hands = track.filter((p) => bat.some((q) => handAt(p, q, b)))
      if (
        hands.length >= 2 &&
        hands.at(-1).ms - hands[0].ms >= 80 &&
        Math.abs(closestSample(bat, pitch).ms - pitch.ball.at(-1).ms) <= 185
      )
        return { ms: closestSample(bat, pitch).ms, bat, track }
    }
  }
  for (const color of [false, true]) {
    const lines = []
    for (const [f, prior] of samples) {
      const p = segment(f, prior, offset, b, color)
      if (p && !changingBackdrop(b, p, f, prior, offset)) lines.push(p)
    }
    const bat = held(lines, b, color)
    if (!bat || missesGrip(bat, b)) continue
    const last = pitch.ball.at(-1).ms
    const peak = closestSample(bat, pitch)
    if (!peak || Math.abs(peak.ms - last) > 245) continue
    return { ms: peak.ms, bat, track: b.poses }
  }
  return splitGrip(pitch, b, samples, offset)
}
