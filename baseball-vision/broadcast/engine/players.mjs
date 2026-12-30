import { height, width } from './field.mjs'

// RTMO-s, one-stage multi-person pose. Input is 640x640 BGR 0..255 with the
// picture at the top left and grey padding; outputs are COCO keypoints.
export const side = 640
const grey = 114
// Below this the stands and the dugout start to appear as players.
export const minScore = 0.3
const overlap = 0.45

function iou(a, b) {
  const x = Math.min(a[2], b[2]) - Math.max(a[0], b[0]),
    y = Math.min(a[3], b[3]) - Math.max(a[1], b[1])
  if (x <= 0 || y <= 0) return 0
  const area = (r) => (r[2] - r[0]) * (r[3] - r[1])
  return (x * y) / (area(a) + area(b) - x * y)
}

// dets: n x [x0,y0,x1,y1,score], points: n x 17 x [x,y,score], both in
// input pixels. Returns people in 960x540 coordinates for the given crop.
export function people(dets, points, { scale = 1, left = 0, top = 0 } = {}, least = minScore) {
  const unit = (width * scale) / side
  const rows = []
  for (let i = 0; i * 5 < dets.length; i++) {
    const r = dets.subarray(i * 5, i * 5 + 5)
    if (r[4] >= least) rows.push({ i, r })
  }
  rows.sort((a, b) => b.r[4] - a.r[4])
  const kept = []
  for (const row of rows) if (!kept.some((k) => iou(k.r, row.r) > overlap)) kept.push(row)
  const fit = (v, max) => Math.min(max, Math.max(0, v))
  const found = []
  for (const { i, r } of kept) {
    const x0 = Math.round(fit(left + r[0] * unit, width)),
      y0 = Math.round(fit(top + r[1] * unit, height)),
      x1 = Math.round(fit(left + r[2] * unit, width)),
      y1 = Math.round(fit(top + r[3] * unit, height))
    const w = x1 - x0,
      h = y1 - y0
    if (h < 26 || w < 9 || y1 < height * 0.29) continue
    const joints = Array.from({ length: 17 }, (_, j) => {
      const k = (i * 17 + j) * 3
      const x = left + points[k] * unit,
        y = top + points[k + 1] * unit
      const outside = x < 0 || y < 0 || x >= width || y >= height
      return {
        x: Math.round(fit(x, width - 1)),
        y: Math.round(fit(y, height - 1)),
        c: outside ? 0 : Math.round(100 * fit(points[k + 2], 1)) / 100
      }
    })
    if (joints.filter((p) => p.c >= 0.16).length < 5) continue
    // Spectators and dugout benches show no legs and score low. A player cut
    // off by the picture edge or hidden by a team-mate still scores high.
    const legs = joints.slice(13).filter((p) => p.c >= 0.3).length
    if (r[4] < 0.75 && legs < 2 && y1 < height - 6) continue
    found.push({ x: x0, y: y0, w, h, score: Math.round(r[4] * 100) / 100, joints })
  }
  return found
}

// Team trousers are white, grey or cream. Umpires wear dark ones, whatever
// the colour of their shirt. Compare within the picture, because the same
// cloth looks very different in sunlight and under floodlights.
function trousers(p, pixels) {
  const light = []
  for (const [i, j] of [
    [11, 13],
    [12, 14],
    [13, 15],
    [14, 16]
  ]) {
    const a = p.joints[i],
      b = p.joints[j]
    if (a.c < 0.3 || b.c < 0.3) continue
    for (let k = 1; k < 8; k++) {
      const x = Math.round(a.x + ((b.x - a.x) * k) / 8),
        y = Math.round(a.y + ((b.y - a.y) * k) / 8)
      const at = (y * width + x) * 4
      light.push(0.3 * pixels[at] + 0.59 * pixels[at + 1] + 0.11 * pixels[at + 2])
    }
  }
  if (light.length >= 14) return light.sort((a, b) => a - b)[light.length >> 1]
}
// undefined when the knees are hidden: a caption can cover them.
function standing(p) {
  if ([11, 12, 13, 14].some((i) => p.joints[i].c < 0.3)) return
  const y = (i) => (p.joints[i].y + p.joints[i + 1].y) / 2
  return p.h >= p.w * 1.45 && y(13) - y(11) > p.h * 0.15
}
export function markOfficials(found, pixels) {
  // A crouching catcher wears dark guards over light trousers and often
  // overlaps the plate umpire. The posture alone rules an umpire out.
  for (const p of found) if (standing(p) === false) p.official = false
  const seen = found
    .filter((p) => p.h >= 90)
    .map((p) => ({ p, light: trousers(p, pixels) }))
    .filter((r) => r.light !== undefined)
  if (seen.length < 2) return found
  const brightest = Math.max(...seen.map((r) => r.light))
  for (const { p, light } of seen)
    if (standing(p)) p.official = light < 80 && light < brightest * 0.55
  return found
}

// Bilinear resize of a 16:9 part of the 960x540 RGBA frame.
export function fill(input, pixels, { scale = 1, left = 0, top = 0 } = {}) {
  const rows = (side * height) / width,
    plane = side * side
  const step = (width * scale) / side
  for (let y = 0; y < rows; y++) {
    const v = Math.min(height - 1.001, Math.max(0, top + (y + 0.5) * step - 0.5))
    const y0 = Math.floor(v),
      a = v - y0
    for (let x = 0; x < side; x++) {
      const u = Math.min(width - 1.001, Math.max(0, left + (x + 0.5) * step - 0.5))
      const x0 = Math.floor(u),
        b = u - x0
      const k = (y0 * width + x0) * 4,
        n = k + width * 4,
        at = y * side + x
      for (let c = 0; c < 3; c++)
        input[at + (2 - c) * plane] =
          (pixels[k + c] * (1 - b) + pixels[k + 4 + c] * b) * (1 - a) +
          (pixels[n + c] * (1 - b) + pixels[n + 4 + c] * b) * a
    }
  }
}

// run(input) resolves to {dets, keypoints}, whichever runtime executes it.
export function playerDetector(run) {
  const input = new Float32Array(3 * side * side).fill(grey)
  const look = async (pixels, crop) => {
    fill(input, pixels, crop)
    const { dets, keypoints } = await run(input)
    return markOfficials(people(dets, keypoints, crop), pixels)
  }
  const detect = (pixels) => look(pixels)
  detect.detail = (pixels, { scale = 0.6, left = 192, top = 144 } = {}) => look(pixels, { scale, left, top })
  return detect
}
