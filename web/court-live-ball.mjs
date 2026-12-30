import { currentFrame, isTennisDetection } from './court-schema.mjs'
import { onScreen } from './court-math.mjs'

// A shared picture and its annotations use the delayed display clock. Only
// interpolate between adjacent observed centres, never past a miss or cut.
// Keep this result out of CourtHistory and the event/landing calculations.
export function liveTennisBall(frames, t, shown, probe) {
  const index = currentFrame(frames, t)
  const a = frames[index]
  const b = frames[index + 1]
  const visible = (f) => {
    const p = f?.ball
    return (
      (f?.status === 'play' || f?.status === 'unmapped') &&
      isTennisDetection(p) &&
      onScreen(p) &&
      !p.estimated &&
      !p.unstable &&
      p.w > 0 &&
      p.w < 0.1 &&
      p.q >= 0.28 &&
      p.q <= 1
    )
  }
  const connected = (f) => visible(f) && f.status === a.status && f.scene === a.scene && f.attack === a.attack
  if (!visible(a)) return null
  const age = t - a.t
  if (age < -1e-7) return null
  if (age <= 0.001) return a.ball
  if (connected(b)) {
    const gap = b.t - a.t
    const dx = b.ball.u - a.ball.u,
      dy = b.ball.v - a.ball.v
    const aspect = shown?.width && shown?.height && !shown.hidden ? shown.height / shown.width : 9 / 16
    // Reject jumps between unrelated detections. Distances are in picture widths.
    const distance = Math.hypot(dx, dy * aspect)
    if (gap <= 0 || gap > 0.34 || distance > 0.016 + 1.25 * gap) return null
    const f = age / gap
    const estimate = { u: a.ball.u + dx * f, v: a.ball.v + dy * f, w: a.ball.w, estimated: true }
    const aligned = focus(estimate, shown, probe)
    if (aligned) return aligned
    // A long exposure interval or a reversal at impact needs support
    // from the displayed pixels. A straight segment could miss the bounce.
    if (gap > 0.234) return null
    const before = frames[index - 1]
    if (connected(before) && a.t > before.t && a.t - before.t <= 0.34) {
      const scale = gap / (a.t - before.t)
      const px = (a.ball.u - before.ball.u) * scale
      const py = (a.ball.v - before.ball.v) * aspect * scale
      const turnsBack = px * dx + py * dy * aspect < -0.3 * Math.hypot(px, py) * distance
      if (turnsBack && Math.hypot(px - dx, py - dy * aspect) > 0.6 * gap) return null
    }
    return estimate
  }
  // A capture and its matched presentation can differ by one video tick.
  return age <= 0.035 && a.ball.q >= 0.64 ? a.ball : null
}

// Read a small patch of the *displayed* crop only. A fixed reference width
// lets the same spot and line tests run on a 720p buffer and a small tab.
const width = 880
const radius = 14
const center = radius + 5
const side = center * 2 + 1
const axes = [4, 4 * side, 3 * (side + 1), 3 * (side - 1)]

function focus(point, shown, probe) {
  if (!probe || !shown || shown.hidden || !shown.width || !shown.height) return null
  const size = (side * shown.width) / width
  const left = shown.width * point.u - size / 2
  const top = shown.height * point.v - size / 2
  if (left < 0 || top < 0 || left + size > shown.width || top + size > shown.height) return null
  if (probe.width !== side || probe.height !== side) probe.width = probe.height = side
  const ctx = probe.getContext('2d', { willReadFrequently: true })
  if (!ctx?.getImageData) return null
  let pixels
  try {
    ctx.drawImage(shown, left, top, size, size, 0, 0, side, side)
    pixels = ctx.getImageData(0, 0, side, side).data
  } catch {
    // A closing stream may release the picture between paints.
    return null
  }
  const light = new Float32Array(side * side)
  for (let i = 0, j = 0; i < light.length; i++, j += 4) {
    const r = pixels[j],
      g = pixels[j + 1],
      b = pixels[j + 2]
    light[i] = 0.3 * r + 0.6 * g + 0.1 * b + 0.3 * Math.max(0, Math.min(r, g) - b)
  }
  let best = 19,
    match
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d2 = dx * dx + dy * dy
      if (d2 > radius * radius) continue
      const i = (center + dy) * side + center + dx
      const v = light[i]
      if (v < 82 || v < light[i - 1] || v < light[i + 1] || v < light[i - side] || v < light[i + side]) continue
      // A court stripe stays bright along at least one axis. Favour a
      // compact highlight close to the expected path between measurements.
      let weakest = Infinity,
        sum = 0
      for (const offset of axes) {
        const contrast = v - (light[i + offset] + light[i - offset]) / 2
        weakest = Math.min(weakest, contrast)
        sum += contrast
      }
      if (weakest < 8) continue
      const score = (0.7 * weakest + (0.3 * sum) / axes.length) / (1 + 0.06 * d2 ** 0.75)
      if (score > best) {
        best = score
        match = { ...point, u: point.u + dx / width, v: point.v + ((dy / width) * shown.width) / shown.height }
      }
    }
  }
  return match
}
