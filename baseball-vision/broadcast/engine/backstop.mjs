import { backstopFit } from './diamond.mjs'
import { measure } from './actors.mjs'
import { width, height } from './field.mjs'

// The backstop camera sees a 25–50 px pitcher. A few missing wrists or
// ankles are common. Use the contour near a *measured* mound as another
// observation. Do not estimate joints or connect ball paths over the cut.
function contour(data, { x, y, w }, ms) {
  const height = w * 0.29
  const half = Math.round(height * 0.63)
  const rows = []
  for (let v = y - Math.round(height * 1.29); v <= y; v++) {
    let l = half,
      r = -half,
      n = 0
    for (let dx = -half; dx <= half; dx++) {
      const k = 4 * (v * width + x + dx)
      if (data[k + 1] > data[k + 2] + 18 && Math.max(data[k], data[k + 1]) > 64) continue
      l = Math.min(l, dx)
      r = Math.max(r, dx)
      n++
    }
    if (n >= 2) rows.push({ l, r, v })
  }
  if (rows.length < 0.46 * height) return
  const top = rows[0].v
  const h = y - top
  if (h < 0.53 * height || h > 1.25 * height) return
  const span = (a, b) => {
    const band = rows.filter((q) => q.v - top >= h * a && q.v - top < h * b)
    return band.length > 1 ? Math.max(...band.map((q) => q.r)) - Math.min(...band.map((q) => q.l)) : 0
  }
  return { ms, h, top: span(0, 0.18), middle: span(0.18, 0.62), feet: span(0.75, 1) }
}

const near = (r, ms, a, b) => r.ms >= ms + a && r.ms <= ms + b
// Separate the first horizontal stretch from the backswing of the
// trailing leg. Require the contracted torso, an overhead extension,
// the next drop and a narrow plant foot in that order.
export function backstopRelease(rows, width, cut) {
  if (rows.length < 16 || cut - rows.at(-1).ms > 94 || rows.some((r, i) => i && r.ms - rows[i - 1].ms > 110))
    return
  const h = width * 0.29
  const extensions = rows.filter((r) => near(r, cut, -1270, -520) && r.middle >= 0.49 * h)
  if (extensions.length < 2) return
  const stretch = extensions.reduce((a, b) => (b.middle > a.middle ? b : a))
  const set = rows.filter((r) => near(r, stretch.ms, -1080, -155) && r.h > h * 0.95 && r.middle < h * 0.43)
  if (set.length < 3) return
  const upright = Math.max(...set.map((r) => r.h))
  const lifted = rows.filter(
    (r) =>
      near(r, cut, -700, -210) &&
      near(r, stretch.ms, 150, 538) &&
      r.top >= 0.26 * h &&
      r.top > r.middle &&
      r.middle <= h * 0.4 &&
      r.h < 0.93 * upright
  )
  for (const a of lifted.sort((a, b) => b.top - a.top)) {
    const rotation = rows.some(
      (r) => near(r, a.ms, -220, -50) && r.ms > stretch.ms && r.top < 0.24 * h && r.middle <= 0.37 * h
    )
    const bent = rows.filter(
      (r) => near(r, a.ms, 26, 225) && r.h < 0.81 * upright && r.middle < 0.43 * h && r.top < 0.29 * h
    )
    const leg = rows.filter(
      (r) =>
        near(r, a.ms, 166, 635) &&
        near(r, cut, -310, -1) &&
        r.h < 0.88 * upright &&
        r.middle > 0.49 * h &&
        r.feet < 0.24 * h
    )
    if (rotation && bent.length >= 2 && leg.length >= 2 && bent[0].ms < leg[0].ms) return a.ms
  }
}
function region(x, y, w) {
  const scale = w / width
  return {
    scale,
    left: Math.max(1, Math.round(Math.min(width - w - 2, x - w / 2))),
    top: Math.max(1, Math.round(Math.min(height - scale * height - 2, y - (scale * height) / 2)))
  }
}

export class Backstop {
  rows = []
  mound = []
  bat = []
  checked = -Infinity
  fitted = -Infinity
  homeRead = -Infinity
  // Keep only the latest detections for the live overlay. They must not
  // feed back into tracking, the normal center-field classifier or stats.
  latest = new Map()
  clearTracks() {
    this.rows.length = this.mound.length = this.bat.length = 0
    this.latest.clear()
    this.homeRead = -Infinity
  }
  record(person, role, frame) {
    const track = role === 'pitcher' ? this.mound : this.bat
    const body = { ...person, role, id: 'backstop-' + role, backstopHome: this.fit.home }
    track.push(measure(body, frame))
    this.latest.set(role, body)
  }
  display(ms, people) {
    if (!this.fit || ms - this.fitted > 350) return people
    for (const [role, body] of this.latest) {
      const pitcher = role === 'pitcher'
      const track = pitcher ? this.mound : this.bat
      const p = track.at(-1)
      const earlier = track.at(pitcher ? -3 : -2)
      if (!earlier || ms < p.ms || ms - p.ms > (pitcher ? 180 : 240) || ms - earlier.ms > 510) continue
      if (!pitcher && (track.at(-2).x - body.backstopHome) * (p.x - body.backstopHome) <= 0) continue
      people = people.filter((q) => {
        if (q.role === role || (pitcher && q.role === 'mound')) return false
        // A small full-frame box may have covered only a torso.
        const overlapX = Math.min(q.x + q.w, body.x + body.w) - Math.max(q.x, body.x)
        const overlapY = Math.min(q.y + q.h, body.y + body.h) - Math.max(q.y, body.y)
        return overlapX < 0.49 * Math.min(q.w, body.w) || overlapY < 0.44 * Math.min(q.h, body.h)
      })
      people.push(body)
    }
    return people
  }
  async observe(frame, pixels, poseFrame, detail) {
    const { ms } = frame
    if (poseFrame && ms - this.checked >= (this.fit ? 95 : 185)) {
      this.checked = ms
      const next = backstopFit(pixels)
      if (next) {
        const old = this.fit
        if (
          old &&
          (Math.hypot(old.x - next.x, old.y - next.y) > next.w * 0.09 ||
            Math.abs(old.w - next.w) > 0.14 * next.w ||
            Math.abs(old.home - next.home) > next.w * 0.095)
        ) {
          this.clearTracks()
        }
        this.fit = next
        this.fitted = ms
      }
    }
    if (!this.fit || ms - this.fitted > 350) return
    const { x, y, w, home, yHome } = this.fit
    if (this.rows.length && ms - this.rows.at(-1).ms > 110) {
      this.clearTracks()
    }
    for (const list of [this.rows, this.mound, this.bat])
      while (list.length && list[0].ms < ms - 2300) list.shift()
    const shape = contour(pixels, this.fit, ms)
    if (!shape) return
    this.rows.push(shape)
    if (!poseFrame) return
    const bodies = await detail(pixels, region(x, y - 0.17 * w, 1.18 * w))
    const arms = bodies.filter(
      (a) =>
        Math.abs(a.x + a.w * 0.5 - x) < w * 0.15 &&
        Math.abs(a.y + a.h - y) < 0.105 * w &&
        a.h > w * 0.16 &&
        a.h < w * 0.427 &&
        a.w < 0.39 * w
    )
    if (arms.length === 1) this.record(arms[0], 'pitcher', frame)
    if (ms - this.homeRead < 169) return
    this.homeRead = ms
    const plate = await detail(pixels, region(home, yHome - w * 0.12, w * 1.65))
    const hitters = plate.filter(
      (p) =>
        p.h >= 0.32 * w &&
        p.h < 0.62 * w &&
        Math.abs(p.y + p.h - yHome) < w * 0.13 &&
        Math.abs(p.x + p.w / 2 - home) < 0.34 * w &&
        Math.abs(p.x + p.w / 2 - home) > 0.075 * w
    )
    if (hitters.length === 1) this.record(hitters[0], 'batter', frame)
  }
  beforeCut(cut, shotStart) {
    const { rows, mound, bat, fit } = this
    if (!fit || cut - this.fitted > 352 || mound.length < 7 || bat.length < 3) return
    const at = backstopRelease(rows, fit.w, cut)
    if (
      at == null ||
      !mound.some((r) => Math.abs(r.ms - at) <= 138) ||
      !mound.some((r) => near(r, at, -1170, -362)) ||
      !mound.some((r) => near(r, at, 110, 508)) ||
      !bat.some((r) => Math.abs(r.ms - at) <= 240) ||
      !bat.every((p) => (p.x - fit.home) * (bat[0].x - fit.home) > 0)
    )
      return
    const pitch = mound.filter((r) => r.ms >= at - 1440)
    const batter = bat.filter((r) => r.ms >= at - 1440)
    if (pitch.length < 7 || batter.length < 3) return
    return { pitch, batter, at, shotStart, home: fit.home, end: rows.at(-1).ms }
  }
}
