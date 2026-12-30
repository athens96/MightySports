// Score graphic with a vertical inning column, the bases to its right,
// and one row of lamps below both team scores. Units in this drawing
// are relative to the connected white panel, not to the video edges.
const parts = {
  anchor: [35.5, 9, 28, 25],
  away: [68, 8.7, 14, 12.5],
  home: [68, 21.9, 14, 12.2],
  inning: [0.5, 21.5, 7.6, 8.5],
  side: [1.3, 13.4, 7.9, 24.4],
  bases: [11.5, 10, 20.9, 13.9],
  balls: [16.7, 36.25, 16.9, 5.4],
  strikes: [45.84, 36.25, 11.5, 5.4],
  outs: [68.65, 36.25, 11.5, 5.4],
  pitcher: [13, 44.2, 19.5, 8.6],
  slot: [12.3, 54.25, 5.5, 8.9],
  batter: [18.5, 54.6, 19.5, 8.3],
  pitchTally: [65.8, 44, 15.7, 8.7],
  kmh: [53, 44.5, 16, 8.6]
}
const left = 312,
  top = 222
function possible(x, y, w, h) {
  return (
    x >= 7 &&
    x + w < left - 1 &&
    y >= 4 &&
    y + h < top - 1 &&
    w >= 142 &&
    w <= 216 &&
    h >= 110 &&
    h <= 184 &&
    w / h >= 1.04 &&
    w / h <= 1.5
  )
}
export function stackBoxes(x, y, w, h) {
  if (!possible(x, y, w, h)) return
  return Object.fromEntries(
    Object.entries(parts).map(([field, [u, v, a, b]]) => [
      field,
      [(x + (u * w) / 83.5) / 1280, (y + (v * h) / 64.3) / 720, (a * w) / 83.5 / 1280, (b * h) / 64.3 / 720]
    ])
  )
}
// A saved file must describe one valid drawing. Do not trust individually
// substituted regions or accept a crop outside the detection area.
export function stackReference(boxes) {
  const anchor = boxes?.anchor
  if (!Array.isArray(anchor) || anchor.length !== 4 || !anchor.every(Number.isFinite)) return
  const [u, v, a, b] = parts.anchor
  const w = Math.round((anchor[2] * 1280 * 83.5) / a),
    h = Math.round((anchor[3] * 720 * 64.3) / b)
  return stackBoxes(
    Math.round(anchor[0] * 1280 - (u * w) / 83.5),
    Math.round(anchor[1] * 720 - (v * h) / 64.3),
    w,
    h
  )
}

export function findStack(ctx) {
  const { data } = ctx.getImageData(0, 0, left, top)
  const bright = new Uint8Array(left * top)
  let white = 0
  for (let i = left; i < bright.length - left; i++) {
    const j = i * 4
    if (data[j] > 150 && data[j + 1] > 150 && data[j + 2] > 150) {
      bright[i] = 1
      white++
    }
  }
  if (white < 7400) return
  for (let i = 0; i < bright.length; i += left) bright[i] = bright[i + left - 1] = 0
  const queue = new Uint32Array(bright.length)
  let found
  for (let i = left + 1; i < bright.length - left; i++) {
    if (!bright[i]) continue
    let x = left,
      y = top,
      right = 0,
      bottom = 0,
      start = 0,
      end = 1
    queue[0] = i
    bright[i] = 0
    while (start < end) {
      const k = queue[start++],
        xx = k % left,
        yy = Math.floor(k / left)
      x = Math.min(x, xx)
      y = Math.min(y, yy)
      right = Math.max(right, xx + 1)
      bottom = Math.max(bottom, yy + 1)
      if (bright[k - 1]) {
        bright[k - 1] = 0
        queue[end++] = k - 1
      }
      if (bright[k + 1]) {
        bright[k + 1] = 0
        queue[end++] = k + 1
      }
      if (bright[k - left]) {
        bright[k - left] = 0
        queue[end++] = k - left
      }
      if (bright[k + left]) {
        bright[k + left] = 0
        queue[end++] = k + left
      }
    }
    const w = right - x,
      h = bottom - y,
      fraction = end / (w * h)
    if (!possible(x, y, w, h) || fraction < 0.48 || fraction > 0.74) continue
    // The top strip, the side column and the name strip are light,
    // with a darker two-row block between them. Reject plain overlays.
    const light = (u, v) => {
      let hits = 0
      for (let j = -3; j <= 3; j++)
        for (let i = -3; i <= 3; i++) {
          const k = 4 * ((y + Math.round(v * h) + j) * left + x + Math.round(u * w) + i)
          if (Math.min(data[k], data[k + 1], data[k + 2]) > 150) hits++
        }
      return hits / 49
    }
    if (
      light(0.06, 0.059) < 0.8 ||
      light(0.055, 0.58) < 0.62 ||
      light(0.63, 0.74) < 0.72 ||
      light(0.8, 0.23) > 0.32 ||
      light(0.8, 0.43) > 0.32
    )
      continue
    if (found) return
    found = stackBoxes(x, y, w, h)
  }
  return found
}

// A pale inactive arrow remains visible on the other side of the inning.
export function stackHalf({ width: w, height: h, data }) {
  if (w < 10 || h < 28 || h / w < 2 || h / w > 4.5) return null
  function ink(y0, y1) {
    let count = 0,
      sum = 0
    for (let y = Math.round(h * y0); y < Math.round(h * y1); y++)
      for (let x = Math.round(0.26 * w); x < Math.round(0.74 * w); x++) {
        const k = 4 * (y * w + x)
        sum += (data[k] + 2 * data[k + 1] + data[k + 2]) / 4
        count++
      }
    return sum / count
  }
  const up = ink(0.07, 0.23),
    down = ink(0.78, 0.92)
  if (Math.abs(up - down) < 55 || Math.min(up, down) > 156 || Math.max(up, down) < 161) return null
  return up < down ? 'away' : 'home'
}

// The name strip and its digits are often only six or seven source
// pixels tall. Test two sharpening radii and several contrast levels.
// Only use this on the identified pale strip and coloured score panels.
function sharpen({ width: w, height: h, data }, field, amount, radius) {
  const pixels = new Float32Array(w * h),
    out = new Uint8ClampedArray(data.length)
  const light = field === 'away' || field === 'home'
  for (let i = 0; i < pixels.length; i++) {
    const k = i * 4
    pixels[i] = light ? Math.min(data[k], data[k + 1]) : (data[k] + 2 * data[k + 1] + data[k + 2]) / 4
  }
  const d = Math.max(1, Math.round(h * radius))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = w * y + x
      const avg =
        (pixels[w * Math.min(h - 1, y + d) + x] +
          pixels[w * Math.max(0, y - d) + x] +
          pixels[w * y + Math.min(w - 1, x + d)] +
          pixels[w * y + Math.max(0, x - d)]) *
        0.25
      out[4 * p] = out[4 * p + 1] = out[4 * p + 2] = pixels[p] + amount * (pixels[p] - avg)
    }
  return { width: w, height: h, data: out }
}
const kernels = {
  kmh: [
    [0.15, 1.25],
    [0.15, 2.25]
  ],
  slot: [
    [0.17, 2],
    [0.21, 1.65]
  ],
  inning: [
    [0.1, 1.65],
    [0.1, 2.25],
    [0.15, 2.15]
  ]
}
const ordinary = [
  [0.09, 1.55],
  [0.11, 1.6]
]
const thresholds = [0.35, 0.38, 0.41, 0.44, 0.47, 0.5, 0.53, 0.56, 0.59, 0.62, 0.65, 0.68, 0.71]
export function stackDigits(image, field, read) {
  const votes = new Map()
  if (image.width * image.height > 5200) return null
  for (const [radius, amount] of kernels[field] ?? ordinary) {
    const sample = sharpen(image, field, amount, radius)
    for (const q of thresholds) {
      const s = read(sample, q)
      if (!s || (s.length > 1 && s[0] === '0') || ((field === 'slot' || field === 'inning') && s === '0'))
        continue
      votes.set(s, (votes.get(s) ?? 0) + 1)
    }
  }
  const sorted = [...votes].sort((a, b) => b[1] - a[1])
  const best = sorted[0]
  if (!best || best[1] < 2 || sorted.slice(1).reduce((s, r) => s + r[1], 0) * 5 > best[1]) return null
  return best[0]
}
