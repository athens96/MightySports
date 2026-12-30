// Normalize the torso to a 48-pixel shoulder-to-hip span. Each row covers
// a different angle, scale, colour channel, aspect and optional shear.
// Only alternative digit readings, centres, weights and times leave the
// worker. The original image is never retained as a player identifier.
import { tailHorizon, tailSamples } from '../public/pitcher-tail.mjs'
const w = 72,
  h = 56,
  plane = w * h
const views = [
  [0, 0.85, 0],
  [0, 1.1, 0, 0.72],
  [0.15, 1.18, 0, 0.8],
  [0, 0.86, 0, 1.28],
  [0, 1, 0, 0.82, 0.2],
  [0, 1, 1],
  [0, 0.85, 0, 0.9, 0.2]
]
// Batters face across the plate. Foreshortening compresses the digits
// horizontally and the visible part of the back is off the body axis.
// Use the same model and batch size for both roles, never mirror the text.
const battingViews = [
  [0, 0.86, 0, 1.35],
  [0, 0.82, 0, 1.85],
  [0, 0.95, 0, 1.6],
  [0.11, 0.8, 0, 1.6],
  [0.06, 0.78, 0, 1.25, 0.14],
  [-0.12, 0.82, 0, 1.65],
  [0.04, 0.8, 0, 2.1, 0.1]
]
export const jerseySize = [views.length, 1, h, w]
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))

function torso(q, batter) {
  if (!q || [0, 1, 2, 3, 12, 13, 14, 15].some((i) => !(q[i] > 0))) return
  const dx = q[2] - q[0],
    dy = q[3] - q[1]
  const x = q[0] + dx / 2,
    y = q[1] + dy / 2
  const vx = (q[12] + q[14]) / 2 - x,
    vy = (q[13] + q[15]) / 2 - y
  const len = Math.hypot(vx, vy)
  if (batter) {
    if (len < 26 || len > 105 || vy < len * 0.65) return
    const sign = Math.sign(vx) || 1
    const theta = Math.atan2(vx, vy) * 0.76 + sign * 0.11
    const shift = 0.21 * len * sign
    return {
      x: x + shift * Math.cos(theta),
      y: y - shift * Math.sin(theta),
      len,
      theta,
      sign,
      turn: dx / len
    }
  }
  if (len < 29 || len > 120 || vy < len * 0.48 || dx < len * -0.45 || dx > len * 1.3) return
  const roll = Math.atan2(vx, vy)
  const theta = dx > len * 0.26 ? clamp(0.75 * roll + 0.25 * Math.atan2(-dy, dx), -0.85, 0.85) : roll
  return { x, y, len, theta, turn: dx / len }
}

function affine({ x, y, len, theta }, [angle, scale, channel, aspect = 1, shear = 0]) {
  const u = (Math.cos(theta + angle) * len) / 48 / scale,
    v = (Math.sin(theta + angle) * len) / 48 / scale
  return { x, y, i: u / aspect, j: -v / aspect, k: v + u * shear, l: u - v * shear, channel }
}
function reflected(x, n) {
  return x < 0 ? -x : x >= n ? 2 * (n - 1) - x : x
}
function normalize(gray, values, target, at) {
  // A 15×15 local mean removes broad folds and lighting gradients.
  for (let j = 0; j < h; j++) {
    const off = j * w
    let sum = 0
    for (let i = -7; i <= 7; i++) sum += gray[off + Math.abs(i)]
    for (let i = 0; i < w; i++) {
      values[off + i] = sum
      sum += gray[off + reflected(i + 8, w)] - gray[off + reflected(i - 7, w)]
    }
  }
  for (let i = 0; i < w; i++) {
    let sum = 0
    for (let j = -7; j <= 7; j++) sum += values[Math.abs(j) * w + i]
    for (let j = 0; j < h; j++) {
      const k = j * w + i
      target[at + k] = clamp((gray[k] - sum / 225) / 42, -1.75, 1.75)
      sum += values[reflected(j + 8, h) * w + i] - values[reflected(j - 7, h) * w + i]
    }
  }
}

function patch(gray, pixels, width, height, a) {
  let k = 0
  for (let y = 0; y < h; y++) {
    let fx = a.x - 36 * a.i + (y - 6) * a.k
    let fy = a.y - 36 * a.j + (y - 6) * a.l
    for (let x = 0; x < w; x++) {
      const i = Math.floor(fx),
        j = Math.floor(fy)
      const u = Math.round((fx - i) * 32),
        v = Math.round((fy - j) * 32)
      const left = clamp(i, 0, width - 1),
        right = clamp(i + 1, 0, width - 1)
      const top = clamp(j, 0, height - 1) * width,
        bottom = clamp(j + 1, 0, height - 1) * width
      const p = (top + left) * 4,
        p1 = (top + right) * 4,
        p2 = (bottom + left) * 4,
        p3 = (bottom + right) * 4
      const c = (n) =>
        Math.round(
          ((32 - v) * ((32 - u) * pixels[p + n] + u * pixels[p1 + n]) +
            v * ((32 - u) * pixels[p2 + n] + u * pixels[p3 + n])) /
            1024
        )
      const r = c(0),
        g = c(1)
      const lum = (r + 3 * g + c(2)) * 0.2
      gray[k++] = a.channel === 1 ? 0.6 * lum + 1.7 * (g - r) : lum
      fx += a.i
      fy += a.j
    }
  }
}
// 24 by 24 receptive field at stride 4. Each cell votes independently
// on 0..9/background and on left/right/single/background. A single visible
// digit cannot distinguish a one-digit number from an occluded pair.
const cells = 9 * 13
function category(logits, offset, count, output) {
  let best = -Infinity,
    idx = 0
  for (let k = 0; k < count; k++) {
    const v = logits[offset + k * cells]
    if (v > best) {
      best = v
      idx = k
    }
  }
  let sum = 0
  for (let k = 0; k < count; k++) {
    output[k] = Math.exp(0.92 * (logits[offset + k * cells] - best))
    sum += output[k]
  }
  for (let k = 0; k < count; k++) output[k] /= sum
  return idx
}
function digits(values, index) {
  const hits = []
  const digit = new Float32Array(11),
    place = new Float32Array(4)
  for (let j = 0; j < 8; j++)
    for (let i = 1; i <= 11; i++) {
      const pos = index * cells * 15 + j * 13 + i
      const n = category(values, pos, 11, digit)
      if (n === 10 || digit[n] < 0.28) continue
      const role = category(values, pos + 11 * cells, 4, place)
      if (role === 3) continue
      hits.push({ n, p: digit[n], left: place[0], right: place[1], x: i * 4 + 12, y: j * 4 + 12 })
    }
  return hits
}

function pairs(values, projections, width, height) {
  const choices = new Map()
  for (const [t, m] of projections.entries()) {
    const hits = digits(values, t)
    for (const a of hits)
      for (const b of hits) {
        const dx = b.x - a.x,
          x = (b.x + a.x) / 2 - 36,
          y = (b.y + a.y) / 2 - 6
        if (a.left < 0.4 || b.right < 0.4 || dx < 8 || dx > 16 || Math.abs(b.y - a.y) > 4 || Math.abs(x) > 13)
          continue
        const score =
          a.p * b.p * Math.sqrt(a.left * b.right) * (dx === 16 ? 0.82 : 1) * (a.y !== b.y ? 0.76 : 1)
        if (score <= 0.15) continue
        const no = '' + a.n + b.n
        const item = choices.get(no) ?? { no, score: 0, views: 0, last: -1 }
        if (item.last !== t) {
          item.views++
          item.last = t
        }
        if (score > item.score) {
          item.score = score
          item.x = clamp(Math.round(m.x + x * m.i + y * m.k), 0, width - 1)
          item.y = clamp(Math.round(m.y + x * m.j + y * m.l), 0, height - 1)
        }
        choices.set(no, item)
      }
  }
  // Several projections of one pose still count as just one observation.
  return [...choices.values()].map(({ no, score, x, y, views }) => ({
    no,
    x,
    y,
    weight: Math.round(1000 * score * score * (1 + 0.33 * Math.min(3, views - 1)))
  }))
}

export function makeJerseyReader(infer, width, height) {
  const input = new Float32Array(plane * views.length)
  const gray = new Float32Array(plane)
  const temp = new Float32Array(plane)
  return async (pixels, q, batter = false) => {
    const pose = torso(q, batter)
    if (!pose) return
    const projections = batter
      ? battingViews.map(([angle, scale, channel, aspect, shear = 0]) =>
          affine(pose, [angle * pose.sign, scale, channel, aspect, shear * pose.sign])
        )
      : views.map((v) => affine(pose, v))
    for (let i = 0; i < views.length; i++) {
      patch(gray, pixels, width, height, projections[i])
      normalize(gray, temp, input, i * plane)
    }
    let result
    try {
      result = await infer(input)
      const matches = pairs(result.data, projections, width, height)
      if (matches.length) return { turn: pose.turn, matches }
    } finally {
      result?.dispose()
      gray.fill(0)
      temp.fill(0)
      input.fill(0)
    }
  }
}

// Ignore the front of the shirt during the wind-up and any old actor
// which occupies the same place after an edit. Keep raw alternatives
// separate from the later lookup against the active fielding roster.
export function jerseyReadings(event, frames, batter = false, tail = false) {
  const byNumber = new Map()
  const track = tail ? event.pitcherTail : batter ? (event.platePlayers?.batter ?? []) : event.player
  for (const p of track) {
    if (!p.joints || p.ms < event.shotStart || p.ms > event.ms + (tail ? tailHorizon : batter ? 350 : 700))
      continue
    const seen = frames.get(p.ms)
    if (!seen || seen.joints !== p.joints || (!batter && seen.turn < 0.18 && p.ms < event.ms - 450)) continue
    for (const { no, x, y, weight } of seen.matches) {
      const item = byNumber.get(no) ?? { no, points: [], sum: 0 }
      item.points.push({ ms: p.ms, x, y, weight })
      item.sum += weight
      byNumber.set(no, item)
    }
  }
  return [...byNumber.values()]
    .filter((r) => r.sum >= 200)
    .sort((a, b) => b.sum - a.sum || Number(a.no) - Number(b.no))
    .slice(0, 10)
    .map(({ no, points }) => ({ no, points }))
}

// A pitcher often shows the number most clearly as they recover from
// release. Check the current pose against the last measurement on the
// exact ID. Never substitute the closest player when a camera changes.
export function continuePitcher(e, p, frames) {
  if (
    !p ||
    e.kind !== 'pitch' ||
    e.shotStart == null ||
    e.view !== 'plate' ||
    e.ball.length < 4 ||
    p.ms <= e.endMs ||
    p.ms > e.ms + tailHorizon ||
    !p.joints ||
    p.joints[0] < 0 ||
    p.joints[2] < 0 ||
    p.close ||
    !['pitcher', 'mound', 'player'].includes(p.role) ||
    !e.player.length ||
    e.pitcherTail?.length >= tailSamples
  )
    return false
  const a = e.pitcherTail?.at(-1) ?? e.player.at(-1)
  if (p.ms <= a.ms || p.ms - a.ms > 310 || Math.hypot(a.x - p.x, a.y - p.y) > Math.max(42, p.h * 0.54))
    return false
  if (!e.pitcherTail) e.pitcherTail = []
  const sample = { ms: p.ms, x: p.x, y: p.y, joints: p.joints }
  const dx = p.x - Math.round(p.u),
    dy = p.y - Math.round(p.v)
  if (Number.isFinite(dx) && Number.isFinite(dy) && (dx || dy)) sample.pan = [dx, dy]
  e.pitcherTail.push(sample)
  const reads = jerseyReadings(e, frames, false, true)
  if (reads.length) e.tailJerseys = reads
  return true
}
