import { parseTotals } from './lineup.mjs'

// Look for an edge that separates independently composed images over most
// of the screen. A fence, a narrow stat panel or a wipe is not enough.
export function panelEdge(gray, width, height, continuing = false) {
  if (width < 144 || height < 54 || gray.length !== width * height) return
  const lo = Math.ceil(width * 0.3)
  const rows = continuing ? 15 : 21
  let candidate,
    strength = 0
  for (let x = lo; x < width - lo; x++) {
    let count = 0,
      contrast = 0
    for (let j = 0; j < 27; j++) {
      const y = Math.floor((height * (j + 0.5)) / 27)
      const i = x + y * width
      const d = Math.abs(gray[i + 1] - gray[i - 2])
      const around = Math.max(Math.abs(gray[i + 3] - gray[i + 1]), Math.abs(gray[i - 2] - gray[i - 4]))
      const inner = Math.max(
        Math.abs(gray[i] - gray[i - 1]),
        Math.abs(gray[i] - gray[i + 1]),
        Math.abs(gray[i - 1] - gray[i - 2])
      )
      if (d >= 13 && d > around * 1.3 && inner >= d * 0.41) {
        contrast += Math.min(d, 80)
        count++
      }
      if (j - count >= 27 - rows) break
    }
    if (count >= rows && contrast >= (continuing ? 570 : 1100) && contrast > strength) {
      strength = contrast
      candidate = x / width
    }
  }
  return candidate
}

export class PanelBreak {
  constructor() {
    this.reset()
  }
  reset() {
    this.streak = 0
    this.last = -Infinity
    this.edge = null
    this.until = -Infinity
  }
  step(edge, ms) {
    if (ms <= this.last || ms - this.last > 850) this.reset()
    if (edge != null) {
      const continuing = ms <= this.until
      if (!this.streak || Math.abs(this.edge - edge) > 0.017) {
        this.first = ms
        this.streak = 0
      }
      this.last = ms
      this.edge = edge
      this.streak++
      // A split screen can shift from two columns to three. Short cuts
      // within that sequence do not restart the detector. A real score
      // caption clears the whole state immediately in InputProbe.
      if (continuing || (this.streak >= 3 && ms - this.first >= 400)) this.until = ms + 770
    }
    return ms <= this.until
  }
}

// The return shot can precede the score bug. Compare the arrangement of
// turf and clay and the colours of the stands to recent *scored* views.
// Retain only small aggregate measurements in memory, never image crops.
export function plateLayout({ data, width, height }) {
  const ground = []
  let runs = ''
  for (let y = 0; y < 34; y++) {
    let green = 0,
      clay = 0
    for (let x = 0; x < 72; x++) {
      const i =
        4 * (Math.floor((0.38 + y * 0.015) * height) * width + Math.floor((0.05 + x * 0.0125) * width))
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2]
      if (g >= 51 && g - b > 16 && g - r > 3 && g > r * 1.035 && g > b * 1.14) green++
      if (r > 70 && r > g * 1.105 && r > b * 1.19 && g > b * 0.96 && g > 48 && r - g < 130 && g - b < 100)
        clay++
    }
    ground.push(green, clay)
    runs += green >= 25 ? 'G' : clay >= 25 ? 'C' : '.'
  }
  if (!/CC.{0,6}GG.{0,7}CC.{0,6}GG/.test(runs)) return
  const stands = []
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 8; x++) {
      let luma = 0,
        greenRed = 0,
        greenBlue = 0
      for (let hy = 0; hy < 5; hy++)
        for (let hx = 0; hx < 8; hx++) {
          const i =
            4 *
            (Math.floor((0.06 + 0.012 * (y * 5 + hy)) * height) * width +
              Math.floor((0.052 + 0.014 * (x * 8 + hx)) * width))
          const r = data[i],
            g = data[i + 1],
            b = data[i + 2]
          luma += (r + 2 * g + b) / 4
          greenRed += g - r
          greenBlue += g - b
        }
      stands.push(luma / 40, greenRed / 40, greenBlue / 40)
    }
  }
  return { ground, stands }
}
export function samePark(a, b) {
  if (!a || !b) return false
  let field = 0,
    background = 0
  for (let i = 0; i < a.ground.length; i++) field += Math.abs(a.ground[i] - b.ground[i])
  field /= a.ground.length
  if (field > 10) return false
  for (let i = 0; i < a.stands.length; i++)
    background += Math.min(Math.abs(a.stands[i] - b.stands[i]), i % 3 === 0 ? 50 : 40)
  return field + background / a.stands.length < 18
}

export class InningBreak {
  constructor() {
    this.reset()
  }
  reset() {
    this.layouts = []
    this.sampled = -Infinity
    this.last = -Infinity
    this.score = null
    this.candidate = null
    this.active = false
  }

  // Three readings at distinct times are needed for both the last game
  // score and the matching summary. An old score in a highlight reel or
  // the absence of the usual caption cannot start a new break.
  confirmed(key, ms) {
    const prev = this.candidate
    if (prev?.key !== key || ms - this.last > 850) this.candidate = { key, since: ms, samples: 0 }
    return ++this.candidate.samples >= 3 && ms - this.candidate.since >= 400
  }
  observe(reading, ms, thumbnail) {
    if (ms < this.last) this.reset()
    if (ms === this.last) return
    const { kind, away, home, endCard, rhe } = reading
    if (kind === 'score') {
      this.active = false
      if (!endCard && this.confirmed('score' + away + ',' + home, ms)) {
        this.score = [away, home]
        if (ms - this.sampled >= 900) {
          this.sampled = ms
          const layout = plateLayout(thumbnail())
          if (layout) {
            this.layouts.push(layout)
            if (this.layouts.length > 48) this.layouts.shift()
          }
        }
      }
    } else if (kind === 'absent' && rhe && this.score) {
      const rows = parseTotals(rhe)
      if (rows && rows.every((row, i) => row[0] === this.score[i])) {
        if (this.confirmed('totals' + rhe, ms)) this.active = true
      } else this.candidate = null
    } else this.candidate = null
    this.last = ms
  }
  resume(image) {
    if (!this.active || !this.layouts.length) return false
    const candidate = plateLayout(image)
    if (!candidate || !this.layouts.some((reference) => samePark(reference, candidate))) return false
    this.active = false
    return true
  }
}
