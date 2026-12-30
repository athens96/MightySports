// Learn only fixed, high-contrast strokes that survive changes to the
// background during confirmed scores. No logo image or font is required.
// Input is the upper-left or upper-right 112 x 44 pixels of a 384 x 216 field of view.
const width = 112,
  height = 44
const distances = [2, 2 * width]
export function markAreas(boxes, area) {
  if (!boxes?.anchor) return []
  const [x, y, w, h] = area ?? [0, 0, 1, 1]
  const cw = (w * width) / 384,
    ch = (h * height) / 216
  // A score bug must never become its own "independent" mark.
  return [x, x + w - cw]
    .filter(
      (left) =>
        !Object.values(boxes).some(
          (box) =>
            box &&
            box[0] + box[2] >= left - w / 64 &&
            box[0] < left + cw + w / 64 &&
            box[1] < y + ch + h / 64 &&
            box[1] + box[3] > y
        )
    )
    .map((left) => [left, y, cw, ch])
}

function background(pixels) {
  const cells = []
  for (let y = 0; y < 40; y += 8)
    for (let x = 0; x < width; x += 8) {
      let sum = 0
      for (let dy = 0; dy < 8; dy += 2)
        for (let dx = 0; dx < 8; dx += 2) sum += pixels[(y + dy) * width + x + dx]
      cells.push(sum / 16)
    }
  return cells
}
function changed(now, before) {
  let total = 0
  for (let j = 0; j < now.length; j++) total += Math.min(70, Math.abs(now[j] - before[j]))
  return total / now.length >= 19
}

function edges(pixels) {
  const pairs = []
  for (let y = 2; y < height - 4; y++)
    for (let x = 2; x < width - 4; x++) {
      const i = y * width + x
      for (const step of distances) {
        const d = pixels[i] - pixels[i + step]
        if (Math.abs(d) >= 48) pairs.push({ i, step, sign: Math.sign(d) })
      }
    }
  return pairs
}

function distinctive(pairs) {
  if (pairs.length < 76 || pairs.length > 1800) return false
  const grid = new Set()
  let left = width,
    right = 0,
    top = height,
    bottom = 0,
    horizontal = 0
  for (const { i, step } of pairs) {
    const x = i % width,
      y = Math.floor(i / width)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    if (step === 2) horizontal++
    grid.add((x >> 2) + 32 * (y >> 2))
  }
  return (
    right - left >= 10 &&
    right - left <= 90 &&
    bottom - top >= 5 &&
    bottom - top <= 26 &&
    horizontal >= 22 &&
    pairs.length - horizontal >= 22 &&
    grid.size >= 8 &&
    grid.size <= 105 &&
    pairs.length / grid.size >= 3
  )
}

function similarity(mark, pixels) {
  let same = 0,
    reverse = 0
  for (const { i, step, sign } of mark) {
    const edge = (pixels[i] - pixels[i + step]) * sign
    if (edge >= 14) same++
    else if (edge <= -14) reverse++
  }
  return (same - reverse) / mark.length
}

export class BroadcastMark {
  constructor() {
    this.reset()
  }
  reset() {
    this.last = -Infinity
    this.next = 0
    this.reference = null
    this.frames = 0
    this.views = []
    this.mark = null
    this.score = null
    this.misses = 0
    this.absence = null
    this.active = false
  }
  sample(pixels) {
    const view = background(pixels)
    if (this.views.length < 5 && this.views.every((v) => changed(view, v))) this.views.push(view)
    if (!this.frames) this.reference = edges(pixels)
    else
      this.reference = this.reference.filter(
        ({ i, step, sign }) => (pixels[i] - pixels[i + step]) * sign >= 21
      )
    this.frames++
    if (this.frames >= 12 && this.views.length >= 5 && distinctive(this.reference)) {
      this.mark = this.reference
      this.reference = null
      this.views = []
    } else if (this.frames >= 45 || this.reference.length < 76) {
      this.reference = null
      this.views = []
      this.frames = 0
    }
  }
  observe(reading, ms, image) {
    if (ms < this.last) this.reset()
    if (ms === this.last) return this.active
    if (ms - this.last > 850) {
      this.absence = null
      this.score = null
      this.active = false
    }
    this.last = ms
    const { kind, away, home, inning } = reading
    if (kind === 'score' && !reading.endCard) {
      this.active = false
      this.absence = null
      const key = [away, home, inning].join(',')
      if (this.score?.key !== key) this.score = { key, first: ms, n: 0 }
      if (++this.score.n >= 3 && ms - this.score.first >= 400 && ms >= this.next) {
        this.next = ms + 900
        const pixels = image()
        if (!this.mark) this.sample(pixels)
        else if (similarity(this.mark, pixels) >= 0.38) this.misses = 0
        else this.misses++
      }
      return false
    }
    this.score = null
    if (!this.mark || this.misses || kind !== 'absent' || reading.rhe || reading.recap || reading.season) {
      this.absence = null
      this.active = false
      return false
    }
    const confidence = similarity(this.mark, image())
    if (confidence >= 0.36 || (!this.active && confidence >= 0.15)) {
      this.absence = null
      this.active = false
    } else if (confidence < 0.15) {
      this.absence ??= { first: ms, n: 0 }
      if (++this.absence.n >= 3 && ms - this.absence.first >= 430) this.active = true
    }
    return this.active
  }
}
// The league logo, clock and live badge may fade separately during play.
// A single visible stroke group or an unreliable reference vetoes a pause.
export class BroadcastMarks {
  constructor(createCanvas) {
    this.createCanvas = createCanvas
    this.reset()
  }
  reset() {
    this.corners = []
    this.shape = null
  }
  observe(ctx, reading, ms, boxes, area) {
    if (!boxes) {
      if (this.shape !== null) this.reset()
      return false
    }
    const areas = markAreas(boxes, area)
    const key = areas.join('|')
    if (this.shape !== key) {
      this.corners = areas.map((box) => ({ box, detector: new BroadcastMark() }))
      this.shape = key
    }
    let ready = 0,
      missing = 0
    for (const { box, detector } of this.corners) {
      const absent = detector.observe(reading, ms, () => this.read(ctx, box))
      if (detector.mark) ready++
      if (absent) missing++
    }
    return ready > 0 && ready === missing
  }
  read(ctx, [x, y, w, h]) {
    this.crop ??= this.createCanvas(width, height).getContext('2d', { willReadFrequently: true })
    const { width: sw, height: sh } = ctx.canvas
    this.crop.drawImage(ctx.canvas, x * sw, y * sh, w * sw, h * sh, 0, 0, width, height)
    const { data } = this.crop.getImageData(0, 0, width, height)
    const pixels = new Uint8Array(width * height)
    for (let i = 0; i < pixels.length; i++) {
      const j = i * 4
      pixels[i] = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2]) >> 8
    }
    return pixels
  }
}
