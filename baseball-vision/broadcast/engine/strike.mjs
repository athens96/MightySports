import { width, height } from './field.mjs'
import { flashes } from './release.mjs'
import { arrivalTail, dissolveTail, deflectedTail } from './plate-arrival.mjs'
import { lowApproach } from './low-approach.mjs'
import { panelTail } from './moving-panel.mjs'
import {
  acrossJersey,
  addShades,
  ballLight,
  crossingArc,
  isolated,
  nearArc,
  plateApproach,
  shadeSpots
} from './zone-arc.mjs'

// An optional translucent outline can orient the search. Its position is not
// a ball hit and must not be mistaken for a player's body.
export function strikeOutline(light) {
  const columns = []
  for (let x = Math.round(0.265 * width); x < 0.735 * width; x++) {
    let n = 0,
      last = -1,
      start = 0
    for (let y = Math.round(0.23 * height); y < 0.66 * height; y++) {
      const k = y * width + x,
        z = light[k]
      if (z < 82 || z - Math.max(light[k - 2], light[k + 2]) < 18) continue
      if (y - last > 6) {
        if (n >= 14 && last - start >= 19) columns.push({ x, start, last, n })
        start = y
        n = 0
      }
      n++
      last = y
    }
    if (n >= 14 && last - start >= 19) columns.push({ x, start, last, n })
    if (columns.length > 64) return
  }
  let best
  for (let i = 0; i < columns.length; i++) {
    const a = columns[i]
    for (let j = i + 1; j < columns.length; j++) {
      const b = columns[j],
        w = b.x - a.x
      if (w < 24) continue
      if (w > 73) break
      if (Math.max(a.start, b.start) > Math.min(a.last, b.last) - 13) continue
      const topStart = Math.min(a.start, b.start),
        btmEnd = Math.max(a.last, b.last)
      const hi = Math.min(a.start, b.start) + 16,
        lo = Math.max(a.last, b.last) - 16
      const horizontal = (y) => {
        let n = 0
        for (let x = a.x + 1; x < b.x; x++) {
          const k = x + y * width,
            z = light[k]
          if (z >= 73 && z - Math.max(light[k + width * 2], light[k - width * 2]) > 17) n++
        }
        return n / (w - 1)
      }
      for (let y = Math.max(110, topStart - 14); y <= hi; y++) {
        const t = horizontal(y)
        if (t < 0.28) continue
        for (let end = lo; end <= Math.min(btmEnd + 14, 380); end++) {
          const h = end - y
          if (h < 30 || h > 95 || w / h < 0.53 || w / h > 1.02 || Math.min(a.n, b.n) < h * 0.27) continue
          const f = horizontal(end)
          if (f < 0.28 || t + f < 0.9) continue
          const score = t + f + Math.min(2, (a.n + b.n) / h)
          if (score >= 2.11 && (!best || score > best.score))
            best = { x: Math.round((a.x + b.x) / 2), y: Math.round((y + end) / 2), w, h, score }
        }
      }
    }
  }
  return best
}
const cx = (p) => p.x + p.w * 0.5,
  feet = (p) => p.y + p.h
function pitcherAt(list, z, previous) {
  const pick = list.filter(
    (p) =>
      Math.abs(cx(p) - z.x) > z.w * 1.25 &&
      Math.abs(cx(p) - z.x) < Math.min(z.w * 4.45, width * 0.193) &&
      feet(p) - z.y > 1.83 * z.h &&
      feet(p) - z.y < z.h * 3.64 &&
      p.h >= z.h * 1.85 &&
      p.h < z.h * 4.8 &&
      feet(p) > height * 0.57
  )
  return pick.sort((p, q) =>
    previous ? Math.abs(cx(p) - previous.x) - Math.abs(cx(q) - previous.x) : q.h - p.h
  )[0]
}
function bestInBox(list, z, batter) {
  let best,
    bestScore = -Infinity
  for (const p of list) {
    const level = (feet(p) - z.y) / z.h,
      dx = Math.abs(cx(p) - z.x) / z.w,
      h = p.h / z.h
    if (level < 0.57 || level > 1.63 || h < 0.94 || h > 3.7) continue
    if (batter ? dx < 0.83 || dx > 2.72 || h < 2.04 : dx > 1.19 || h > 2.25 || (h > 1.99 && dx > 0.93))
      continue
    const val =
      p.score -
      Math.abs(level - 1.13) * 0.48 -
      Math.abs(dx - (batter ? 1.7 : 0)) * 0.18 -
      Math.abs(h - (batter ? 2.87 : 1.68)) * 0.19
    if (val > bestScore) {
      bestScore = val
      best = p
    }
  }
  return best
}
function crop(z, h, offset = 0.55) {
  const scale = Math.min(0.69, (h * z.h) / height)
  return {
    scale,
    left: Math.round(Math.max(2, Math.min(width * (1 - scale) - 2, z.x - (scale * width) / 2))),
    top: Math.round(Math.max(2, Math.min(height * (1 - scale) - 2, z.y - scale * height * offset)))
  }
}

// A center-field shot often starts before the outline fades in. The wide
// dirt strip at home, grass beyond it and a narrower mound are a reason to
// retain this shot's first frames. Soil alone can never create a pitch.
export function plateGround(pixels, f) {
  if (!f.field || f.grass < 0.095 || f.clay < 0.075 || f.clay + f.grass > 0.58) return
  const rows = []
  const n = 100
  for (let y = (height * 0.44) | 0; y <= height * 0.79; y += 4) {
    let sum = 0,
      clay = 0,
      grass = 0,
      mid = 0,
      out = 0
    for (let j = 0; j < n; j++) {
      const x = 80 + j * 8,
        k = (y * width + x) * 4,
        r = pixels[k],
        g = pixels[k + 1],
        b = pixels[k + 2]
      if (r > 70 && r > 1.105 * g && r > 1.19 * b && g > b * 0.96 && g > 48 && r - g < 130 && g - b < 100) {
        clay++
        sum += x
        if (j >= 20 && j < 80) mid++
      } else if (g > 51 && g - b > 16 && g - r > 3 && g > r * 1.035 && g > b * 1.14) {
        grass++
        if (j < 20 || j >= 80) out++
      }
    }
    rows.push({ y, clay, grass, mid, out, sum })
  }
  const end = rows.findLast((p) => p.clay >= 67 && p.y <= height * 0.6)
  if (!end) return
  const home = rows.filter((p) => p.clay >= 64 && p.y <= end.y && p.y > end.y - 30)
  if (home.length < 3 || home.length > 7) return
  const center = home.reduce((s, p) => s + p.y, 0) / home.length
  if (home.at(-1).y - home[0].y > home.length * 4 || center < height * 0.49) return
  const gap = rows.filter((p) => p.y >= center + 21 && p.y <= center + 66 && p.grass >= 44 && p.out >= 19)
  const mound = rows.filter((p) => p.y >= center + 64 && p.y <= center + 122 && p.mid >= 26 && p.out >= 10)
  if (
    gap.length < 4 ||
    mound.length < 4 ||
    !rows.some((p) => p.y < center - 17 && p.y > center - 52 && p.grass >= 21)
  )
    return
  const h = Math.round((mound.reduce((s, p) => s + p.y, 0) / mound.length - center) * 0.58)
  if (h < 39 || h > 70) return
  const peak = mound.filter((p) => p.mid > 43)
  if (peak.length < 3) return
  const origin = peak.reduce((s, p) => s + p.sum, 0) / peak.reduce((s, p) => s + p.clay, 0)
  return { home: center, h, origin }
}

// As the catcher stands, bright shoulder pads and short white sleeve
// movements can fit a small arc. A pitcher walking back onto the mound can
// move just as far as in a delivery, but lacks the stance or forward bend.
export function supportsArc(arm, points, z) {
  if (arm.some((p) => p.stride >= 0.2 || p.w >= p.h * 0.7 || p.lean >= 0.175)) return true
  const extent = (key) => {
    const values = points.map((p) => p[key])
    return Math.max(...values) - Math.min(...values)
  }
  return Math.hypot(extent('u'), extent('v')) > z.h * 0.7
}

export class StrikeView {
  reset() {
    this.cutMs = this.groundMs = this.lastGround = -Infinity
    this.ground = null
    this.streak = 0
    this.checkedArrival = false
    this.fade = null
    this.hint = null
    this.zone = this.prior = this.lastPitcher = this.lastBatter = null
    this.windows = []
    this.next = this.known = this.lastScan = this.lastCrop = this.latest = -Infinity
    this.rows = new WeakMap()
    this.tighter = false
    this.crouch = this.time = -Infinity
  }
  constructor() {
    this.reset()
  }
  enter(f, pixels) {
    if (!f.field || Math.abs(f.dx) + Math.abs(f.dy) > 6) return
    const jump = f.delta >= 26 && f.moving > 0.51
    // During a dissolve the first grass bands can appear one frame
    // before the mound. Retry the geometry while the image is changing,
    // without copying people or ball coordinates from the studio shot.
    const fade = !this.ground && !this.zone && f.plateBands && f.delta >= 11 && f.moving > 0.26
    if (f.cut || jump || fade || (!this.zone && f.ms - this.lastGround >= 220)) {
      this.lastGround = f.ms
      const info = plateGround(pixels, f)
      if (info) {
        f.moundLayout = info
        if (fade && !jump) f.dissolve = true
        if (!this.ground && !this.zone && (jump || fade)) f.cut = true
      }
    }
  }
  observe(f, light) {
    if (!f.field || Math.abs(f.dx) + Math.abs(f.dy) > 6) {
      this.reset()
      return
    }
    this.time = f.ms
    if (f.dissolve) this.fade = f.ms
    if (f.moundLayout) {
      const a = this.ground,
        b = f.moundLayout
      this.streak =
        a && Math.abs(a.origin - b.origin) < 13 && Math.abs(a.home - b.home) + Math.abs(a.h - b.h) < 10
          ? this.streak + 1
          : 1
      this.ground = b
      this.groundMs = this.lastGround = f.ms
    } else if (f.ms - this.groundMs > 720) this.ground = null
    if (f.ms - this.latest > 1450) this.zone = null
    if (f.ms < this.next || f.grass < 0.06 || f.clay < 0.035 || f.grass + f.clay > 0.59) return
    this.next = f.ms + (this.ground && !this.zone ? 50 : 110)
    const hit = strikeOutline(light)
    if (!hit) return
    const prev = this.prior
    this.prior = { ...hit, ms: f.ms }
    if (
      !prev ||
      f.ms - prev.ms > 560 ||
      Math.abs(hit.x - prev.x) + Math.abs(hit.y - prev.y) > 4 ||
      Math.abs(hit.h - prev.h) > 4
    )
      return
    // The catcher can hide a portion of the rectangle. A shorter box
    // sharing its top or base is a partial reading of the same zone.
    const z = this.zone
    const nested =
      z &&
      Math.abs(z.x - hit.x) < 4 &&
      Math.abs(z.w - hit.w) < 4 &&
      Math.abs(z.y - hit.y) < z.h * 0.32 &&
      hit.h < z.h * 0.84
    if (!nested) {
      this.zone = hit
      if (Math.abs(prev.w - hit.w) <= 3 && prev.ms < f.ms) {
        const { x, y, w, h } = hit
        this.windows.push({ x, y, w, h, first: prev.ms, at: f.ms })
        if (this.windows.length > 24) this.windows.shift()
      }
    }
    this.latest = f.ms
  }
  cutArc(frames, poses, ms) {
    if (!this.zone || !this.side || frames.length < 12 || frames[0].ms !== this.cutMs) return
    const group = (role) => poses.filter((p) => p.role === role && p.ms >= this.cutMs)
    const pc = group('pitcher'),
      c = group('catcher')
    const track = pc.filter((p) => p.id === pc.at(-1)?.id)
    if (
      track.length < 3 ||
      !track.some((p) => p.ms - this.cutMs <= 365 && p.lean > 0.12 && p.reach > 0.24) ||
      c.length < 2 ||
      c[0].ms - this.cutMs > 290
    )
      return
    const early = c.filter((p) => p.ms - this.cutMs <= 315 && p.id === c[0].id).sort((a, b) => a.x - b.x)
    const points = highArrival(frames, this.zone, early[early.length >> 1])
    if (points) return { points, track }
  }
  lateArrival(frames, poses, start) {
    if (this.checkedArrival || !this.ready || frames.length < 13 || frames[0].ms !== start) return
    const z = this.zone ?? this.seed
    const early = poses.filter((p) => p.ms >= start && p.ms <= start + 545)
    const pitchers = early.filter((p) => p.role === 'pitcher')
    const track = pitchers.filter((p) => p.id === pitchers[0].id)
    const receivers = early.filter((p) => p.role === 'catcher' && p.ms <= start + 365)
    const bats = early.filter((p) => p.role === 'batter')
    if (track.length < 3 || track[0].ms > start + 176 || receivers.length < 2 || bats.length < 2) return
    // In warm-ups a second box can belong to the pitcher himself. Require
    // a repeat observation and feet at the catcher's depth in the same image.
    const paired = bats.some(
      (b) =>
        b.ms <= start + 275 &&
        bats.some((other) => other.id === b.id && other.ms > b.ms) &&
        receivers.some(
          (c) =>
            c.ms === b.ms &&
            c.id !== b.id &&
            Math.abs(c.y + c.h * 0.5 - b.y - b.h * 0.5) < z.h * 0.34 &&
            Math.abs(b.x - c.x) > 0.62 * z.w
        )
    )
    if (!paired) return
    const first = track[0]
    const planted = track.some((p) => p.stride > 0.31 || p.lift > 0.14)
    const folded = track.some((p) => p.lean > 0.085 || p.w > p.h * 0.85)
    if (
      !planted ||
      !folded ||
      !track.some(
        (p) =>
          Math.abs(p.x - first.x) > z.w * 0.27 ||
          Math.abs(p.head - first.head) > z.h * 0.16 ||
          Math.abs(p.reach - first.reach) > 0.19
      )
    )
      return
    this.checkedArrival = true
    const c = receivers.sort((a, b) => a.x - b.x)[Math.floor(receivers.length / 2)]
    const points = arrivalTail(frames, z, c, Math.sign(z.x - first.x))
    if (points) return { track, points }
    if (this.fade === start) {
      const tail = dissolveTail(frames, z, first, c)
      if (tail) return { track, points: tail, fade: true }
    }
    const short = deflectedTail(frames, z, c, bats)
    if (short) return { track, points: short, deflection: true }
    const panel = panelTail(frames, z, first, c)
    if (panel) return { track, points: panel, panel: true }
  }
  get side() {
    return this.time - this.cutMs <= 920 && this.time >= this.cutMs
  }
  align(people, ms) {
    if (!this.side || ms - this.cutMs > 350) return
    const crouched = people.filter(
      (p) =>
        Math.abs(cx(p) - 0.5 * width) < 0.19 * width &&
        p.h >= 0.13 * height &&
        p.h <= 0.218 * height &&
        feet(p) > 0.5 * height &&
        feet(p) < 0.58 * height &&
        p.w < p.h * 1.1
    )
    if (crouched.length === 1) {
      const p = crouched[0]
      const h = Math.round(p.h * 0.52)
      this.hint = { x: Math.round(cx(p)), y: Math.round(feet(p) - 1.21 * h), w: Math.round(h * 0.73), h }
    }
  }
  get seed() {
    if (!this.ground) return
    const { origin, h, home } = this.ground
    if (Math.abs(origin - width / 2) < h * 0.48 || Math.abs(origin - width / 2) > h * 2.45) return
    return { x: Math.round(width - origin), y: Math.round(home - h * 1.25), h, w: Math.round(h * 0.74) }
  }
  async complete(people, f, pixels, detect, pending) {
    if (!this.zone) this.align(people, f.ms)
    const z = this.zone ?? (this.side ? this.hint : null) ?? this.seed
    if (!z) return
    let pc = pitcherAt(people, z, this.lastPitcher)
    const recent = f.ms - this.known <= 900 || this.side
    if (!pc && !recent && !this.ground) return
    const group = people.filter((p) => p !== pc)
    let batter = bestInBox(group, z, true),
      catcher = bestInBox(
        group.filter((p) => p !== batter),
        z,
        false
      )
    if (detect.detail && pending < 2) {
      if (!pc || !batter) {
        const zoom = await detect.detail(pixels, crop(z, 5.7, 0.5))
        pc ??= pitcherAt(zoom, z, this.lastPitcher)
        const others = zoom.filter((p) => p !== pc)
        batter ??= bestInBox(others, z, true)
        catcher ??= bestInBox(
          others.filter((p) => p !== batter),
          z,
          false
        )
      }
      if ((!batter || !catcher) && f.ms - this.lastCrop > (f.ms - this.crouch > 240 ? 80 : 150)) {
        this.lastCrop = f.ms
        const zcrop = this.tighter ? crop(z, 2.65, 0.4) : crop(z, 3.25, 0.43)
        this.tighter = !this.tighter
        const tight = await detect.detail(pixels, zcrop)
        batter ??= bestInBox(tight, z, true)
        // The pitcher can hide a batter's legs just after switching
        // to the plate. Keep only an observed torso near a prior full
        // detection in this shot, separate from the catcher.
        const prev = this.lastBatter
        if (!batter && this.side && prev && f.ms - prev.ms <= 320 && catcher) {
          batter = tight.find(
            (p) =>
              Math.abs(cx(p) - prev.x) < z.h * 0.32 &&
              Math.abs(p.y - prev.top) < z.h * 0.39 &&
              p.h >= z.h * 1.55 &&
              p.h < prev.h &&
              p.h > p.w &&
              Math.abs(cx(p) - cx(catcher)) > z.h * 0.88
          )
        }
        catcher ??= bestInBox(
          tight.filter((p) => p !== batter),
          z,
          false
        )
      }
    }
    // Near the camera axis the bent pitcher's torso can cover the hitter's
    // knees. Require separate hitter and receiver boxes and a lower, wider
    // person on the mound before accepting this geometry.
    const overlap =
      this.lastPitcher && f.ms - this.known <= 325 && Math.abs(this.lastPitcher.x - z.x) <= z.w * 1.25
    if (
      !pc &&
      this.ground &&
      (overlap ||
        (batter &&
          catcher &&
          Math.abs(cx(batter) - cx(catcher)) > z.w &&
          feet(batter) <= z.y + z.h * 1.62 &&
          Math.abs(feet(batter) - feet(catcher)) < z.h * 0.55))
    ) {
      pc = people.find(
        (p) =>
          p !== batter &&
          p !== catcher &&
          Math.abs(cx(p) - z.x) <= z.w * 1.25 &&
          feet(p) > z.y + z.h * 2.18 &&
          feet(p) < z.y + z.h * 3.52 &&
          p.h >= z.h * 2.04 &&
          p.h <= z.h * 3.9 &&
          p.w > p.h * 0.65 &&
          p.w < p.h * 1.4 &&
          (!overlap || Math.abs(cx(p) - this.lastPitcher.x) < z.h * 0.62)
      )
    }
    if (!pc && !recent) return
    if (!this.zone && !this.side && !batter && !catcher && !recent) return
    if (pc) {
      this.known = f.ms
      this.lastPitcher = { x: cx(pc), y: pc.y + pc.h * 0.5 }
    }
    if (catcher) this.crouch = f.ms
    if (batter && batter.h >= z.h * 2.04)
      this.lastBatter = { ms: f.ms, x: cx(batter), top: batter.y, h: batter.h }
    const list = [pc, batter, catcher].filter(Boolean)
    f.strikeRoles = { view: 'plate', pitcher: pc, batter, catcher, strike: true, orient: z }
    if (pc) pc.role = 'pitcher'
    if (batter) batter.role = 'batter'
    if (catcher) catcher.role = 'catcher'
    return [...list, ...people.filter((p) => !list.includes(p) && Math.abs(cx(p) - z.x) > z.w * 3)]
  }
  get buffering() {
    return this.active || this.side || this.ground || (this.prior && this.time - this.prior.ms <= 460)
  }
  get ready() {
    return this.active || (!this.zone && this.streak >= 2 && this.time - this.known <= 440 && !!this.seed)
  }
  get active() {
    return !!this.zone && this.time - this.known <= 900
  }
  arc(frames, poses, ms, closing) {
    const z = this.zone ?? this.seed
    if (
      !z ||
      !this.lastPitcher ||
      frames.length < 11 ||
      ms - this.known > 860 ||
      (!closing && ms - this.lastScan < 86)
    )
      return
    this.lastScan = ms
    const pc = poses.filter((p) => p.role === 'pitcher' && ms - p.ms < 1550)
    if (pc.length < 3 || !poses.some((p) => p.role === 'batter' && ms - p.ms < 1800)) return
    const cloud = [],
      core = []
    const offset = Math.floor(height * 0.1)
    const sign = Math.sign(z.x - this.lastPitcher.x)
    const left = Math.floor(z.x - z.h * (sign > 0 ? 4.18 : 1.65)),
      top = Math.max(offset + 26, Math.floor(z.y - z.h * 1.67))
    const w = Math.ceil(z.h * 5.83),
      h = Math.min(Math.floor(z.h * 3.06), Math.floor(0.82 * height) - top - 26)
    if (h < 48 || left < 26 || w + left > width - 26) return
    if (!this.mask || this.mask.length < w * h) {
      this.mask = new Uint8Array(w * h)
      this.queue = new Uint32Array(w * h)
    }
    const area = { left, top, w, h, offset }
    for (let j = 2; j < frames.length - 2; j++) {
      const frame = frames[j]
      let entry = this.rows.get(frame)
      if (!entry) {
        const row = flashes(frames, j, area, this.mask, this.queue)
        for (const p of row) p.light = ballLight(frame, p, offset, z.h / 53)
        let combined = row
        if (row.length <= 32) {
          const delta = Math.min(2.13 * z.h, 200)
          const lo = Math.max(left, Math.floor(z.x - delta)),
            hi = Math.min(left + w, Math.ceil(z.x + delta))
          const extra = shadeSpots(
            frames,
            j,
            { ...area, left: lo, w: hi - lo },
            this.mask,
            this.queue,
            z.h / 53
          )
          combined = addShades(row, extra)
        }
        entry = { base: row.length > 40 ? [] : row, combined: combined.length > 40 ? row : combined }
        this.rows.set(frame, entry)
      }
      core.push(entry.base)
      cloud.push(entry.combined)
    }
    const arc =
      crossingArc(core, z, sign) ??
      crossingArc(cloud, z, sign) ??
      nearArc(cloud, z, sign) ??
      nearArc(core, z, sign)
    const approach = arc ?? plateApproach(cloud, z, sign) ?? acrossJersey(cloud, z, sign, poses)
    if (!approach) return
    const points = arc ?? lowApproach(cloud, z, sign, frames, approach) ?? approach
    const release = points[0].ms
    const grouped = new Map()
    for (const p of pc.filter((p) => p.ms >= release - 1100 && p.ms <= release + 500)) {
      if (!grouped.has(p.id)) grouped.set(p.id, [])
      grouped.get(p.id).push(p)
    }
    const track = [...grouped.values()].sort((a, b) => b.length - a.length)[0] || []
    const arm = track.filter((p) => p.ms >= release - 670 && p.ms <= release + 437)
    if (
      arm.length < 3 ||
      !supportsArc(arm, points, z) ||
      !arm.some((p) => p.lift > 0.19 || p.lean > 0.125 || p.stride > 0.31 || (p.reach > 0.3 && p.lean > 0.07))
    )
      return
    const motion = arm.some((a) =>
      arm.some(
        (b) =>
          b.ms - a.ms >= 100 &&
          (Math.abs(b.u - a.u) > z.w * 0.38 ||
            b.head - a.head > z.h * 0.46 ||
            (b.w > a.w * 1.35 && b.stride > 0.35))
      )
    )
    const extended = arm.some(
      (p) =>
        p.ms >= release - 155 && (p.lean > 0.113 || p.w > 0.79 * p.h || (p.reach > 0.41 && p.lean > 0.075))
    )
    const releasePose = arm.some((p) => p.ms >= release - 300 && p.lean >= 0.119)
    const early = points[0].y > z.y - z.h * 0.75 && (points[0].x - z.x) * sign > -0.46 * z.h
    const reach = arm.some((p) => p.ms <= release + 145 && p.reach > 0.3 && p.ms >= release - 540)
    const visible = points.length >= 7 && reach && points[0].y < z.y - 0.29 * z.h && isolated(points)
    const occluded =
      !arm.some((p) => p.ms >= release) &&
      arm.some((p) => p.ms >= release - 320 && p.reach > 0.31 && p.lean > 0.085)
    if (
      !motion ||
      (!visible && ((!extended && !occluded && points.length < 10) || (early && !releasePose && !occluded)))
    )
      return
    return { track, points }
  }
}

// A wide side view with people moving between bases may hide the mound.
// Require a large, planted player's stride, arm extension and forward bend
// in that order. Carry only this cue across the cut, never earlier points.
export function wideStride(histories, ms) {
  for (const series of histories.values()) {
    const seen = series.filter(
      (a) => !a.close && ms - a.ms <= 780 && a.h > height * 0.4 && a.y + a.h * 0.5 > height * 0.71
    )
    if (seen.length < 5) continue
    for (const p of seen.slice(-3)) {
      if (ms - p.ms > 230 || p.lean < 0.18 || p.stride < 0.4 || p.w < p.h * 0.72) continue
      if (
        seen.some(
          (a) =>
            p.ms - a.ms >= 115 &&
            p.ms - a.ms <= 445 &&
            a.reach > 0.3 &&
            a.stride > 0.38 &&
            p.lean > a.lean + 0.12 &&
            Math.abs(p.u - a.u) > 0.22 * p.h &&
            seen.some((b) => b.ms < a.ms && b.w < b.h * 0.68 && b.stride < 0.26)
        )
      )
        return true
    }
  }
  return false
}
// On a near-axis camera the last portion of a pitch can be very short.
// Demand one chain at the very start of the shot, approaching a measured
// catcher and supported by a new pitcher observation in this camera.
export function highArrival(frames, z, c) {
  if (!z || !c || frames.length < 9) return
  const offset = Math.floor(height * 0.1)
  const radius = Math.ceil(1.45 * z.h)
  const box = { offset, left: z.x - radius, top: z.y - radius, w: 2 * radius, h: 2 * radius }
  if (
    box.left < 26 ||
    box.left + box.w > width - 26 ||
    box.top < offset + 26 ||
    box.top + box.h > height * 0.82 - 26
  )
    return
  const mask = new Uint8Array(box.w * box.h)
  const queue = new Uint32Array(mask.length)
  const scale = z.h / 53,
    start = frames[0],
    rows = []
  for (let j = 0; j < 7; j++) {
    const f = frames[j]
    if ((j && f.ms - frames[j - 1].ms > 60) || Math.abs(f.x - start.x) + Math.abs(f.y - start.y) > 4) return
    rows.push(
      flashes(frames, j, box, mask, queue).filter(
        (p) =>
          p.area >= 12 * scale ** 2 &&
          p.area < 48 * scale ** 2 &&
          p.peak >= 78 &&
          Math.abs(p.x - z.x) < z.h &&
          p.y - z.y < -0.24 * z.h &&
          p.y - z.y >= -1.21 * z.h
      )
    )
  }
  const paths = []
  for (const a of rows[0]) {
    const path = [a],
      dir = Math.sign(c.x - a.x)
    for (const row of rows.slice(1)) {
      const prev = path.at(-1)
      const near = row.filter((p) => {
        const dx = ((p.u - prev.u) * dir) / scale,
          dy = (p.v - prev.v) / scale
        return dx >= 0.7 && dx < 9 && dy >= -2 && dy < 6 && Math.abs(p.x - c.x) < Math.abs(prev.x - c.x)
      })
      if (near.length !== 1) break
      path.push(near[0])
    }
    const b = path.at(-1)
    if (
      path.length < 6 ||
      b.ms - a.ms < 145 ||
      Math.abs(a.x - b.x) < 0.24 * z.h ||
      b.y - a.y < 0.06 * z.h ||
      Math.abs(c.x - b.x) > 0.5 * z.h ||
      Math.abs(c.y - c.h * 0.32 - b.y) > 0.67 * z.h
    )
      continue
    if (path.every((p) => Math.abs(p.u - a.u - ((b.u - a.u) * (p.ms - a.ms)) / (b.ms - a.ms)) < 3 * scale))
      paths.push(path)
  }
  if (paths.length === 1) return paths[0]
}
