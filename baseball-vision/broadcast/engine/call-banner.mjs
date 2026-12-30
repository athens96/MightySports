// Stroke skeletons for the few baseball words shown in large lower
// thirds. These are vector primitives, not crops from a broadcaster.
// Different sizes and slants use the same 20 by 20 design grid.
const strokes = {
  볼: [
    [3, 1, 3, 6, 17, 6, 17, 1],
    [3, 2.5, 17, 2.5],
    [10, 6, 10, 9],
    [1, 9, 19, 9],
    [3, 12, 17, 12, 17, 15, 3, 15, 3, 18, 17, 18]
  ],
  넷: [
    [2, 1, 2, 9, 9, 9],
    [8, 4, 12, 4],
    [12, 1, 12, 11],
    [17, 1, 17, 12],
    [10, 12, 8, 16, 2, 18],
    [9, 14, 13, 17, 18, 18]
  ],
  얻: [
    [7, 1.5, 4, 2, 2, 5, 4, 8, 8, 9, 11, 7, 11, 4, 9, 2, 7, 1.5],
    [12, 5, 17, 5],
    [17, 1, 17, 10],
    [17, 13, 4, 13, 4, 18, 17, 18]
  ],
  어: [
    [7, 2, 4, 3, 2, 7, 2, 13, 4, 17, 7, 18, 10, 17, 12, 13, 12, 7, 10, 3, 7, 2],
    [12, 9, 17, 9],
    [17, 1, 17, 19]
  ],
  골: [
    [3, 2, 17, 2, 17, 7],
    [9, 5, 9, 9],
    [1, 9, 19, 9],
    [3, 12, 17, 12, 17, 15, 3, 15, 3, 18, 17, 18]
  ],
  낸: [
    [2, 1, 2, 10, 9, 10],
    [12, 1, 12, 12],
    [12, 6, 17, 6],
    [17, 1, 17, 13],
    [4, 13, 4, 18, 18, 18]
  ],
  brushFirst: [
    [6, 1, 4, 4],
    [0, 7, 11, 5],
    [6, 8, 4, 8, 3, 10, 4, 11, 7, 10, 6, 8],
    [11, 8, 15, 7],
    [18, 1, 14, 12],
    [17, 11, 1, 19],
    [12, 14, 16, 19]
  ],
  brushS: [
    [12, 4, 1, 12],
    [9, 6, 18, 10],
    [1, 17, 18, 14]
  ],
  brushEnd: [
    [10, 4, 9, 3, 6, 4, 4, 7, 6, 8, 10, 6, 10, 4],
    [1, 12, 13, 10],
    [5, 12, 4, 17],
    [19, 3, 15, 13],
    [14, 14, 11, 15, 10, 18, 12, 19, 15, 17, 14, 14]
  ],
  스: [
    [10, 2, 10, 5, 2, 12],
    [10, 5, 18, 12],
    [1, 18, 19, 18]
  ],
  트: [
    [18, 2, 3, 2, 3, 12, 18, 12],
    [3, 7, 17, 7],
    [1, 18, 19, 18]
  ],
  라: [
    [2, 3, 10, 3, 10, 10, 3, 10, 3, 17, 11, 17],
    [15, 1, 15, 19],
    [15, 10, 19, 10]
  ],
  이: [
    [3, 6, 5, 3, 9, 3, 11, 6, 11, 14, 9, 17, 5, 17, 3, 14, 3, 6],
    [17, 1, 17, 19]
  ],
  크: [
    [2, 2, 17, 2, 17, 14],
    [2, 9, 17, 9],
    [1, 18, 19, 18]
  ],
  헛: [
    [4, 1, 8, 1],
    [1, 4, 12, 4],
    [3, 8, 5, 7, 8, 7, 10, 8, 10, 10, 8, 12, 5, 12, 3, 10, 3, 8],
    [13, 8, 17, 8],
    [17, 1, 17, 12],
    [10, 13, 10, 15, 2, 19],
    [10, 15, 18, 19]
  ],
  윙: [
    [3, 4, 5, 2, 10, 2, 12, 4, 10, 7, 5, 7, 3, 4],
    [1, 10, 14, 10],
    [8, 10, 8, 12],
    [17, 1, 17, 12],
    [4, 16, 7, 14, 14, 14, 17, 16, 14, 19, 7, 19, 4, 16]
  ],
  삼: [
    [6, 2, 6, 5, 1, 11],
    [6, 5, 11, 11],
    [14, 1, 14, 11],
    [14, 6, 19, 6],
    [4, 13, 17, 13, 17, 19, 4, 19, 4, 13]
  ],
  진: [
    [1, 3, 11, 3],
    [6, 3, 6, 6, 1, 12],
    [6, 6, 11, 12],
    [17, 1, 17, 14],
    [4, 13, 4, 18, 18, 18]
  ],
  루: [
    [3, 2, 17, 2, 17, 6, 3, 6, 3, 10, 17, 10],
    [1, 14, 19, 14],
    [10, 14, 10, 19]
  ],
  킹: [
    [1, 2, 11, 2, 11, 11],
    [1, 7, 11, 7],
    [17, 1, 17, 12],
    [4, 16, 7, 13, 14, 13, 17, 16, 14, 19, 7, 19, 4, 16]
  ],
  K: [
    [3, 1, 3, 19],
    [17, 1, 3, 13],
    [9, 8, 17, 19]
  ],
  0: [[3, 6, 5, 3, 10, 2, 15, 3, 17, 6, 17, 14, 15, 17, 10, 18, 5, 17, 3, 14, 3, 6]],
  1: [[3, 5, 14, 2, 14, 19]],
  2: [[2, 5, 6, 2, 14, 2, 17, 5, 15, 9, 3, 18, 18, 18]],
  3: [
    [2, 4, 8, 2, 15, 2, 17, 6, 13, 10, 7, 10],
    [13, 10, 17, 13, 15, 17, 8, 18, 2, 16]
  ],
  4: [[14, 18, 14, 2, 10, 2, 2, 13, 18, 13]],
  5: [[17, 2, 4, 2, 3, 10, 11, 8, 17, 11, 17, 15, 12, 18, 5, 18, 2, 16]],
  6: [[16, 3, 11, 2, 5, 4, 3, 9, 3, 15, 7, 18, 13, 18, 17, 15, 17, 11, 13, 9, 8, 9, 3, 12]],
  7: [[2, 2, 18, 2, 7, 19]],
  8: [
    [3, 6, 6, 2, 14, 2, 17, 6, 13, 10, 7, 10, 3, 6],
    [7, 10, 3, 14, 6, 18, 14, 18, 17, 14, 13, 10]
  ],
  9: [[4, 17, 10, 18, 15, 16, 17, 12, 17, 6, 13, 2, 7, 2, 3, 6, 3, 9, 7, 11, 12, 11, 17, 8]]
}
const scale = 16
const strokeMemo = new Map()
function normal(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const size = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0))
  if (size < 1e-6) return
  return values.map((v) => (v - mean) / size)
}
function template(label) {
  let result = strokeMemo.get(label)
  if (result) return result
  const values = new Float32Array(scale * scale)
  for (let y = 0, k = 0; y < scale; y++)
    for (let x = 0; x < scale; x++, k++) {
      const px = ((x + 0.5) * 20) / scale,
        py = ((y + 0.5) * 20) / scale
      let dist = 100
      for (const line of strokes[label])
        for (let i = 2; i < line.length; i += 2) {
          const u = line[i - 2],
            v = line[i - 1],
            dx = line[i] - u,
            dy = line[i + 1] - v
          const t = Math.max(0, Math.min(1, ((px - u) * dx + (py - v) * dy) / (dx * dx + dy * dy)))
          dist = Math.min(dist, Math.hypot(px - u - t * dx, py - v - t * dy))
        }
      values[k] = Math.max(0, Math.min(1, (label === 'K' || label === '1' ? 3.6 : 2.6) - dist))
    }
  result = normal(values)
  strokeMemo.set(label, result)
  return result
}
function similarity(sample, key) {
  if (!sample) return -1
  const data = template(key)
  let score = 0
  for (let k = 0; k < data.length; k++) score += data[k] * sample[k]
  return score
}

function spans(row, limit, min, gap) {
  let from = -1,
    last = -1
  const out = []
  for (let i = 0; i < row.length; i++) {
    if (row[i] < limit) continue
    if (last < 0 || i > last + gap + 1) {
      if (last - from + 1 >= min) out.push([from, last])
      from = i
    }
    last = i
  }
  if (last - from + 1 >= min) out.push([from, last])
  return out
}
const width = 960,
  start = 352,
  end = 515,
  cols = 1000
// Reverse the slant for projection only. Left and right below are
// coordinates in the rectified mask, never coordinates on the field.
function ink(rgba, white = false, slant = 0.153) {
  const data = new Uint8Array(cols * (end - start))
  const totals = new Uint16Array(cols)
  let count = 0
  for (let y = start; y < end; y++) {
    const shift = Math.round((y - start) * slant)
    let j = (y * width + 20) * 4,
      k = (y - start) * cols + 20 + shift
    for (let x = 20; x < 931; x++, j += 4, k++) {
      const r = rgba[j],
        g = rgba[j + 1],
        b = rgba[j + 2]
      if (
        white
          ? Math.min(r, g, b) > 192 && Math.max(r, g, b) - Math.min(r, g, b) < 62
          : (r > 159 && r > g + 29 && r > b + 58 && g < 209) || (r > 213 && g > 150 && g <= r + 8 && b < 119)
      ) {
        data[k] = 1
        totals[x + shift]++
        count++
      }
    }
  }
  return { data, totals, count }
}

function readCell(mask, l, t, w, h, columns = scale) {
  const values = new Float32Array(columns * scale)
  for (let y = 0, k = 0; y < scale; y++)
    for (let x = 0; x < columns; x++, k++) {
      let n = 0
      for (let v = 1; v < 6; v += 2)
        for (let u = 1; u < 6; u += 2)
          n +=
            mask[
              (Math.floor(t + ((y + v / 6) * h) / scale) - start) * cols +
                Math.floor(l + ((x + u / 6) * w) / columns)
            ] || 0
      values[k] = n
    }
  return normal(values)
}

function boxes({ data, totals, count }) {
  if (count < 1110) return []
  const out = []
  for (const [l, r] of spans(totals, 6, 59, 28)) {
    const rows = new Uint16Array(end)
    for (let y = start; y < end; y++) {
      let s = 0
      for (let x = l, k = (y - start) * cols + l; x <= r; x++, k++) s += data[k]
      rows[y] = s
    }
    for (const [t, b] of spans(rows, Math.max(9, (r - l) * 0.063), 39, 6)) {
      const line = new Uint16Array(cols)
      for (let y = t; y <= b; y++)
        for (let x = l, k = (y - start) * cols + l; x <= r; x++, k++) line[x] += data[k]
      const chars = spans(line, 6, 8, 2)
      if (!chars.length) continue
      const x = chars[0][0],
        last = chars.at(-1)[1]
      const h = b - t + 1,
        w = last - x + 1
      if (w < 70 || w / h < 1.03 || w / h > 6.79) continue
      out.push({ x, t, w, h, chars })
    }
  }
  return out
}
function word(mask, { x, t, w, h }, text) {
  const scores = []
  const units = text.length + (text.includes(' ') ? -0.73 : 0)
  const size = w / units
  let pos = x
  for (const label of text) {
    if (label === ' ') {
      pos += size * 0.27
      continue
    }
    const cell = readCell(mask, pos, t, size, h)
    scores.push(similarity(cell, label))
    pos += size
  }
  return scores
}
const digitKeys = '0123456789'.split('')
function digitScores(m, b, a) {
  const cell = readCell(m, a[0], b.t, a[1] - a[0] + 1, b.h)
  const scores = [...digitKeys, 'K'].map((c) => [c, similarity(cell, c)]).sort((a, b) => b[1] - a[1])
  return scores
}
const average = (v) => v.reduce((a, b) => a + b, 0) / v.length
function matches(mask, b, text, avg, min) {
  const s = word(mask, b, text)
  return Math.min(...s) > min && average(s) > avg
}
function redText(rgba, mask, b) {
  const ratio = b.w / b.h
  if (ratio > 4.42 && ratio < 5.9) {
    if (matches(mask, b, '스트라이크', 0.63, 0.41)) return { code: 'strike' }
    if (matches(mask, b, '헛스윙 삼진', 0.544, 0.34)) return { code: 'swingK' }
  }
  if (ratio > 2.65 && ratio < 3.39 && matches(mask, b, '헛스윙', 0.57, 0.38)) return { code: 'miss' }
  if (ratio > 1.77 && ratio < 2.22 && matches(mask, b, '삼진', 0.453, 0.37)) {
    const white = ink(rgba, true)
    const prefix = boxes(white).find(
      (p) =>
        Math.abs(p.x + p.w - b.x) < b.h * 0.2 &&
        Math.abs(p.t - b.t) < b.h * 0.12 &&
        Math.abs(p.h - b.h) < b.h * 0.15 &&
        Math.abs(p.w - b.w) < b.w * 0.15
    )
    if (prefix && matches(white.data, prefix, '루킹', 0.52, 0.4)) return { code: 'calledK' }
    return { code: 'K' }
  }
  if (b.h < 66 || b.chars.length < 2 || b.chars.length > 3 || ratio > 2.65) return
  const last = b.chars.at(-1)
  const [letter, best] = digitScores(mask, b, last)[0]
  if (letter !== 'K' || best < 0.66) return
  let count = 0
  for (const p of b.chars.slice(0, -1)) {
    const [[c, d], [, other]] = digitScores(mask, b, p)
    if (
      d < 0.535 ||
      d - other < 0.07 ||
      c === 'K' ||
      (!count && c === '0') ||
      (p[1] - p[0]) / b.h > (c === '1' ? 0.63 : 0.995)
    )
      return
    count = 10 * count + Number(c)
  }
  if (count > 0 && count <= 99) return { code: 'totalK', count }
}
function brushMiss(m) {
  for (const b of boxes(m)) {
    if (b.w / b.h < 1.85 || b.w / b.h > 2.48 || b.chars.length !== 3) continue
    const samples = b.chars.map(([l, r]) => readCell(m.data, l, b.t, r - l + 1, b.h))
    const keys = ['brushFirst', 'brushS', 'brushEnd']
    const scores = samples.map((a, i) => similarity(a, keys[i]))
    if (
      Math.min(...scores) < 0.393 ||
      average(scores) < 0.502 ||
      samples.some((a, i) => keys.some((key, j) => i !== j && similarity(a, key) > scores[i] - 0.12))
    )
      continue
    return true
  }
  return false
}
// The last syllable needs both vertical stems of ㅐ and the inside
// corner of ㄴ. In particular "얻어낼" can ask about a future walk.
function completedVerb(mask, b) {
  const w = b.w / 3
  const cell = readCell(mask, b.x + 2 * w, b.t, w, b.h)
  if (!cell) return false
  const filled = (y, x) => cell[y * scale + x] > 0
  const pair = [1, 2, 3, 7, 8, 9].filter(
    (y) => [8, 9, 10].some((x) => filled(y, x)) && [14, 15].some((x) => filled(y, x))
  )
  const gap = [11, 12, 13].some(
    (y) => [2, 3, 4, 5].some((x) => filled(y, x)) && [7, 8, 9, 10, 11].every((x) => !filled(y, x))
  )
  return pair.length >= 3 && gap
}
// Only accept a complete clause describing how a hitter reached first.
// A stand-alone count, season stat, or "not a walk" has no such structure.
// Measure the words independently after undoing the lower-third slant.
function walkText({ data, count }) {
  if (count < 1550) return
  const rows = new Uint16Array(end)
  for (let y = start, k = 0; y < end; y++) {
    let sum = 0
    for (let x = 0; x < cols; x++) sum += data[k++]
    rows[y] = sum
  }
  let result
  for (const [top, last] of spans(rows, 48, 22, 2)) {
    const h = last - top + 1
    if (h > 56) continue
    const line = new Uint16Array(cols)
    for (let y = top; y <= last; y++)
      for (let x = 0, k = (y - start) * cols; x < cols; x++) line[x] += data[k++]
    const words = spans(line, Math.max(2, Math.round(h * 0.055)), Math.round(h * 0.8), Math.round(h * 0.18))
    if (words.length !== 3) continue
    const [a, b, c] = words.map(([x, r]) => ({ x, t: top, w: r - x + 1, h }))
    const advance = (a.w + b.w) / 5
    const letters = Math.round(c.w / advance)
    if (
      advance < 0.8 * h ||
      advance > 1.28 * h ||
      Math.abs(a.w / 2 - b.w / 3) > 0.1 * advance ||
      letters < 2 ||
      letters > 4 ||
      Math.abs(c.w / advance - letters) > 0.17 ||
      [b.x - a.x - a.w, c.x - b.x - b.w].some((gap) => gap < 0.2 * h || gap > 0.82 * h)
    )
      continue
    if (!completedVerb(data, b)) continue
    const title = word(data, a, '볼넷')
    if (title[0] < 0.43 || title[1] < 0.25 || average(title) < 0.4) continue
    if (
      !['얻어낸', '골라낸'].some((verb) => {
        const s = word(data, b, verb)
        return s[0] > 0.47 && Math.min(...s) > 0.32 && average(s) > 0.456
      })
    )
      continue
    // Preserve thin caps above the common baseline, not the entire frame.
    let y = top,
      z = last
    const coverage = (r) => {
      let n = 0
      for (let x = c.x; x < c.x + c.w; x++) n += data[(r - start) * cols + x]
      return n
    }
    if (y > start && coverage(y - 1) > 0.05 * c.w) y--
    if (z + 1 < end && coverage(z + 1) > 0.05 * c.w) z++
    const shape = readCell(data, c.x, y, c.w, z - y + 1, 52)
    if (!shape || result) return
    result = { code: 'BB', outline: { shape, ratio: c.w / (z - y + 1), letters } }
  }
  return result
}
export function bannerText(rgba) {
  const m = ink(rgba)
  let text
  for (const b of boxes(m)) {
    const match = redText(rgba, m.data, b)
    if (!match) continue
    if (text) return
    text = match
  }
  if (text) return text
  const white = ink(rgba, true)
  return brushMiss(white) ? { code: 'miss' } : walkText(white)
}

// Keep the transcription on its own clock. It must never move detection
// time, extend a flight or turn an estimated pitch into an official out.
export class CallBanner {
  reset() {
    this.pending = null
    this.sent = null
    this.last = -Infinity
  }
  constructor() {
    this.reset()
  }
  read(ms, pixels, pitch, shotStart) {
    if (
      !pixels ||
      pitch?.kind !== 'pitch' ||
      pitch.view !== 'plate' ||
      pitch.shotStart !== shotStart ||
      pitch.ball.length < 4 ||
      !pitch.platePlayers?.batter?.length ||
      !pitch.platePlayers?.catcher?.length ||
      ms - pitch.ms < 310 ||
      ms - pitch.ms > 1570 ||
      this.sent === pitch.id
    )
      return
    if (ms - this.last < 62) return
    this.last = ms
    const hit = bannerText(pixels)
    if (!hit) return
    const { outline, ...reading } = hit
    const old = this.pending
    if (
      !old ||
      old.pitchId !== pitch.id ||
      ms - old.confirmed > 203 ||
      old.code !== hit.code ||
      old.count !== hit.count
    ) {
      this.pending = {
        pitchId: pitch.id,
        at: ms,
        confirmed: ms,
        readings: 1,
        ...reading,
        ...(outline ? { outlines: [outline] } : {})
      }
      return
    }
    if (outline) old.outlines.push(outline)
    old.confirmed = ms
    old.readings++
    if (old.readings < 3 || ms - old.at < 122) return
    this.sent = pitch.id
    return { ...old }
  }
}
