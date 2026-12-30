import { width, height } from './field.mjs'
import { flashes } from './release.mjs'
import { ballLight } from './zone-arc.mjs'

// The return to the center-field camera can be later than release. All
// positions must be independent observations in the new shot. For a nearly
// head-on pitch the vertical component can dominate the horizontal motion.
export function arrivalTail(frames, z, catcher, sign) {
  if (!z || !catcher || !sign || frames.length < 10) return
  const first = frames[0]
  if (
    frames
      .slice(0, 10)
      .some(
        (f, j) =>
          (j && (f.ms - frames[j - 1].ms > 54 || f.ms <= frames[j - 1].ms)) ||
          Math.abs(f.x - first.x) + Math.abs(f.y - first.y) > 3
      )
  )
    return
  const r = Math.ceil(1.45 * z.h),
    scale = z.h / 53
  const box = { offset: Math.floor(height * 0.1), left: z.x - r, top: z.y - r, w: r * 2, h: r * 2 }
  if (
    box.left < 26 ||
    box.left + box.w > width - 26 ||
    box.top < box.offset + 26 ||
    box.top + box.h > height * 0.82 - 26
  )
    return
  const mask = new Uint8Array(box.w * box.h),
    queue = new Uint32Array(mask.length)
  const spots = (source, j) =>
    flashes(source, j, box, mask, queue).filter((p) => {
      if (
        p.area < 9 * scale ** 2 ||
        p.area > 52 * scale ** 2 ||
        p.peak < 50 ||
        Math.abs(p.x - z.x) > 1.03 * z.h ||
        p.y > z.y + 0.84 * z.h
      )
        return false
      const { peak, lower, higher } = ballLight(frames[j], p, box.offset, scale)
      return peak >= 146 && lower >= 9 && higher <= 3
    })
  const rows = []
  for (let j = 0; j < 8; j++) {
    const row = spots(frames, j)
    if (row.length > 15) return
    rows.push(row)
  }
  const paths = []
  for (const a of rows[0]) {
    if (a.area < 18 * scale ** 2 || Math.abs(a.x - catcher.x) > z.h * 1.35 || a.y > z.y + 0.09 * z.h) continue
    const path = [a]
    let dx,
      dy,
      unique = 1
    for (let j = 1; j < rows.length; j++) {
      const b = path.at(-1)
      const adjacent = (p) => {
        const x = p.u - b.u,
          y = p.v - b.v,
          d = Math.hypot(x, y)
        if (
          p.area < a.area * (unique >= 3 && path.every((q) => q.area >= a.area * 0.56) ? 0.36 : 0.56) ||
          p.area > a.area * 1.69
        )
          return false
        if (d < 1.5 * scale) return unique >= 2 && p.ms - b.ms <= 48
        if (x * sign < -1 || y < 1.9 * scale || d < 4 * scale || d > 24 * scale) return false
        if (dx == null) return true
        const speed = Math.hypot(dx, dy)
        return d >= speed * 0.39 && d <= speed * 2.7 && x * dx + y * dy >= speed * d * 0.958
      }
      let near = rows[j].filter(adjacent)
      // A logo on the mitt after the catch can cover the same spot in the
      // look-ahead frame. Require two clean earlier backgrounds instead,
      // and stop on this one measurement even if the logo stays visible.
      const terminal = !near.length && j >= 3 && unique >= 3
      if (terminal) {
        const source = frames.slice(0, j + 3)
        source[j + 2] = frames[j - 3]
        near = spots(source, j).filter(adjacent)
      }
      if (near.length !== 1) break
      const p = near[0]
      if (Math.hypot(p.u - b.u, p.v - b.v) >= 1.5 * scale) {
        dx = p.u - b.u
        dy = p.v - b.v
        unique++
      }
      path.push(p)
      if (terminal) break
    }
    while (
      path.length > 1 &&
      Math.hypot(path.at(-1).u - path.at(-2).u, path.at(-1).v - path.at(-2).v) < 1.5 * scale
    )
      path.pop()
    const b = path.at(-1)
    if (
      unique < 4 ||
      b.ms - a.ms < 90 ||
      b.y - a.y < 0.19 * z.h ||
      Math.hypot(b.u - a.u, b.v - a.v) < 0.48 * z.h ||
      Math.abs(catcher.x - b.x) > 0.85 * z.h ||
      Math.abs(catcher.y - b.y) > z.h * 1.13
    )
      continue
    const size = Math.hypot(b.u - a.u, b.v - a.v)
    if (
      path.every((p) => Math.abs((p.u - a.u) * (b.v - a.v) - (p.v - a.v) * (b.u - a.u)) <= size * scale * 2.5)
    )
      paths.push(path)
  }
  if (paths.length === 1) return paths[0]
}

// A dissolve can reveal the pitcher just as the ball leaves the hand.
// An early flash by the pitcher's head, a separate one along the way,
// and a consecutive pair next to the receiver are all required. Two
// duplicate images of a spot cannot supply two observations.
export function dissolveTail(frames, z, pitcher, catcher) {
  if (!z || !pitcher || !catcher || frames.length < 13) return
  const step = 1000 / 30,
    scale = z.h / 53,
    sign = Math.sign(z.x - pitcher.x)
  if (!sign || Math.abs(catcher.x - z.x) > z.w || Math.abs(pitcher.x - z.x) < 1.25 * z.w) return
  const w = Math.ceil(4.9 * z.h),
    h = Math.ceil(2.54 * z.h)
  const box = {
    offset: Math.floor(height * 0.1),
    left: Math.floor(z.x - w * 0.5),
    top: Math.floor(z.y - h * 0.53),
    w,
    h
  }
  if (
    box.left < 26 ||
    box.left + w > width - 26 ||
    box.top < box.offset + 26 ||
    box.top + h > height * 0.82 - 26
  )
    return
  const mask = new Uint8Array(w * h),
    queue = new Uint32Array(w * h),
    rows = []
  for (let i = 2; i <= Math.min(13, frames.length - 3); i++) {
    const f = frames[i]
    if (f.ms - frames[i - 1].ms > 55 || Math.abs(f.x - frames[0].x) + Math.abs(f.y - frames[0].y) > 4) return
    const row = flashes(frames, i, box, mask, queue).filter((p) => {
      if (
        p.peak < 67 ||
        p.area < 13 * scale ** 2 ||
        p.area > 54 * scale ** 2 ||
        p.y < z.y - z.h ||
        p.y > z.y + 0.56 * z.h
      )
        return false
      const signal = ballLight(f, p, box.offset, scale)
      return signal.peak >= 165 && signal.mid >= 130 && signal.lower >= 6
    })
    if (row.length > 14) return
    rows.push(row)
  }
  let best
  for (let i = 0; i < 3; i++)
    for (const a of rows[i] ?? []) {
      if (
        a.ms - frames[0].ms > 143 ||
        Math.abs(a.x - pitcher.x) > 0.84 * z.h ||
        Math.abs(a.y - pitcher.head) > 0.86 * z.h ||
        a.area < 18 * scale ** 2
      )
        continue
      for (let j = i + 6; j < rows.length; j++)
        for (const b of rows[j]) {
          const span = (b.ms - a.ms) / step,
            dx = (b.u - a.u) * sign,
            dy = b.v - a.v
          if (
            span < 5.93 ||
            span > 11.4 ||
            dx < 1.38 * z.h ||
            dx > 2.65 * z.h ||
            dx / span < 7 * scale ||
            dx / span > 16 * scale ||
            dy < 0.048 * z.h ||
            dy > 0.66 * z.h ||
            b.peak < 104 ||
            Math.abs(b.x - catcher.x) > 0.64 * z.h ||
            Math.abs(b.y - (catcher.y - 0.28 * catcher.h)) > 0.6 * z.h
          )
            continue
          const path = [a]
          let middle = false
          for (let k = i + 1; k < j; k++) {
            const candidates = rows[k].filter((p) => {
              const t = (p.ms - a.ms) / (b.ms - a.ms),
                x = (p.u - a.u) * sign,
                y = p.v - a.v
              return (
                x > 6 * scale &&
                x < dx - 5 * scale &&
                Math.abs(x - t * dx) <= 8.5 * scale &&
                Math.abs(y - (dy * t - 22 * scale * t * (1 - t))) <= 4.4 * scale
              )
            })
            if (candidates.length !== 1) continue
            const p = candidates[0],
              last = path.at(-1)
            if ((p.u - last.u) * sign < 5 * scale) continue
            if (p.ms - a.ms >= 0.28 * (b.ms - a.ms) && p.ms - a.ms <= 0.72 * (b.ms - a.ms)) middle = true
            path.push(p)
          }
          const near = path.at(-1)
          if (!middle || path.length < 3 || b.ms - near.ms > 54 || near.peak < 100 || b.v < near.v + scale)
            continue
          path.push(b)
          if (
            path.some((p, k) => {
              if (!k) return false
              const prev = path[k - 1],
                dt = (p.ms - prev.ms) / step
              const vx = ((p.u - prev.u) * sign) / dt,
                vy = (p.v - prev.v) / dt
              return dt > 4.14 || vx < 6.5 * scale || vx > 17.5 * scale || vy < -3 * scale || vy > 7 * scale
            })
          )
            continue
          if (best && Math.hypot(best.at(-1).x - b.x, best.at(-1).y - b.y) > 5 * scale) return
          if (!best || path.length > best.length) best = path
        }
    }
  return best
}

// A pitch can reappear against the catcher's mask less than a quarter
// second before contact. A short descending track alone is ambiguous.
// Require a separate rising streak after it and hands moving down and
// towards the plate on the same hitter. The streak is not part of the
// incoming trajectory and no point is added at the inferred contact.
export function deflectedTail(frames, z, catcher, bats) {
  if (!z || !catcher || frames.length < 12 || bats.length < 2) return
  const start = frames[0],
    scale = z.h / 53
  if (
    frames
      .slice(0, 12)
      .some(
        (f, i) =>
          Math.abs(f.x - start.x) + Math.abs(f.y - start.y) > 2 ||
          (i && (f.ms <= frames[i - 1].ms || f.ms - frames[i - 1].ms > 52))
      )
  )
    return
  const r = Math.ceil(z.h * 1.25)
  const box = { offset: Math.floor(height * 0.1), left: z.x - r, top: z.y - r, w: 2 * r, h: 2 * r }
  if (
    box.left < 26 ||
    box.left + box.w > width - 26 ||
    box.top < box.offset + 26 ||
    box.top + box.h > height * 0.82 - 26
  )
    return
  const mask = new Uint8Array(box.w * box.h),
    queue = new Uint32Array(mask.length)
  const rows = []
  for (let j = 0; j <= 9; j++) {
    const row = flashes(frames, j, box, mask, queue).filter((p) => {
      if (
        p.area < 10 * scale ** 2 ||
        p.area > 100 * scale ** 2 ||
        p.peak < 72 ||
        Math.abs(p.x - z.x) > 0.75 * z.h ||
        Math.abs(p.y - z.y) > 0.95 * z.h
      )
        return false
      const light = ballLight(frames[j], p, box.offset, scale)
      p.isolated = light.lower >= 10 && light.higher <= 2
      return light.peak >= 170 && light.mid >= 117 && light.lower >= 6
    })
    if (row.length > 9) return
    rows.push(row)
  }
  const swingNear = (at) =>
    bats.some((p) => {
      if (Math.abs(at - p.ms) > 120) return false
      const side = Math.sign(p.x - z.x)
      return [8, 10].some(
        (k) =>
          p.joints?.[k] > 0 &&
          (p.joints[k] - z.x) * side > 0 &&
          (p.joints[k] - z.x) * side < 1.4 * z.h &&
          Math.abs(p.joints[k + 1] - z.y) < 0.51 * z.h &&
          bats.some(
            (q) =>
              q.id === p.id &&
              q.ms >= at - 320 &&
              q.ms <= p.ms - 75 &&
              q.joints?.[k] > 0 &&
              (q.joints[k] - p.joints[k]) * side > z.h * 0.17 &&
              p.joints[k + 1] - q.joints[k + 1] > z.h * 0.27
          )
      )
    })
  const paths = []
  for (let j = 0; j <= 3; j++)
    for (const a of rows[j]) {
      if (a.area > 46 * scale ** 2 || a.y > z.y - 0.1 * z.h || a.ms - start.ms > 145) continue
      const pts = [a]
      let n = 1
      for (let k = j + 1; k <= 7; k++) {
        const last = pts.at(-1)
        const same = frames[k].clock != null && frames[k].clock === frames[k - 1].clock
        const options = rows[k].filter((p) => {
          const dx = p.u - last.u,
            dy = p.v - last.v
          if (p.area > 46 * scale ** 2) return false
          if (same) return Math.hypot(dx, dy) <= 1.6 * scale
          return (
            p.isolated &&
            Math.abs(dx) < 0.1 * z.h &&
            dy > 2.4 * scale &&
            dy < 9 * scale &&
            Math.abs(dx) < dy * 0.8 &&
            Math.abs(p.x - catcher.x) < 0.95 * z.h
          )
        })
        if (options.length !== 1) break
        pts.push(options[0])
        if (!same) n++
      }
      const b = pts.at(-1)
      if (
        pts.length < 4 ||
        n < 3 ||
        b.ms - a.ms < 90 ||
        b.y - a.y < 0.17 * z.h ||
        Math.abs(b.y - z.y) > 0.51 * z.h ||
        !swingNear(b.ms) ||
        pts.some((p) => Math.abs(p.u - a.u - ((b.u - a.u) * (p.v - a.v)) / (b.v - a.v)) > 1.6 * scale)
      )
        continue
      const m = j + pts.length
      const rising = rows
        .slice(m, m + 2)
        .flat()
        .filter(
          (q) =>
            q.isolated &&
            q.area >= 1.32 * b.area &&
            q.ms - b.ms <= 92 &&
            Math.abs(q.u - b.u) < 0.5 * z.h &&
            b.v - q.v > 0.41 * z.h &&
            b.v - q.v < 1.1 * z.h
        )
      if (rising.length === 1 && !paths.some((q) => q.at(-1) === b)) paths.push(pts)
    }
  if (paths.length === 1) return paths[0]
}

// After a dissolve a nearly head-on pitch may become visible only
// against the catcher's mask. Test a short reversal in vertical motion
// and small continuous lateral progress in the same stabilized image.
export function frontalTail(frames, poses) {
  if (
    frames.length < 14 ||
    frames.some(
      (f, i) =>
        i && (f.ms - frames[i - 1].ms > 50 || Math.abs(f.x - frames[0].x) + Math.abs(f.y - frames[0].y) > 4)
    )
  )
    return
  const start = frames[0].ms
  function early(role) {
    const list = poses.filter((p) => p.role === role && p.ms <= start + 550 && p.ms >= start)
    return list.filter((p) => p.id === list[0].id)
  }
  const track = early('pitcher'),
    catchers = early('catcher'),
    bats = early('batter')
  if (
    track.length < 3 ||
    catchers.length < 3 ||
    bats.length < 3 ||
    track[0].ms - start > 260 ||
    !track.some((p) => p.lean > 0.17 && (p.stride > 0.35 || p.lift > 0.16))
  )
    return
  const c = catchers[1],
    b = bats[1],
    a = track[1]
  if (
    c.h < 82 ||
    c.h > 178 ||
    b.h < c.h * 1.23 ||
    Math.abs(b.y + b.h / 2 - c.y - c.h / 2) > 32 ||
    Math.abs(c.x - b.x) < 48 ||
    Math.abs(a.x - c.x) < 64 ||
    a.y + a.h / 2 - c.y - c.h / 2 < 45 ||
    Math.abs(c.x - 480) > 156
  )
    return
  const box = {
    left: Math.round(c.x - 88),
    top: Math.round(c.y - 103),
    offset: Math.floor(height * 0.1),
    w: 176,
    h: 146
  }
  if (box.top < box.offset + 20 || box.top + box.h > height * 0.82 - 20) return
  const mask = new Uint8Array(box.w * box.h),
    q = new Uint32Array(mask.length),
    rows = []
  for (let i = 1; i <= Math.min(12, frames.length - 4); i++) {
    const row = []
    for (const lag of [3, 2]) {
      for (const p of flashes(frames, i, box, mask, q, true, lag)) {
        if (
          p.area < 17 ||
          p.area > 146 ||
          p.dx < 5 ||
          p.dx > 16 ||
          p.dy < 4 ||
          p.dy > 15 ||
          p.dy > 1.85 * p.dx ||
          p.dx > 1.9 * p.dy ||
          p.peak < 65 ||
          Math.abs(p.x - c.x) > c.h * 0.51 ||
          p.y > c.y + 5 ||
          p.y < c.y - 0.62 * c.h ||
          row.some((v) => Math.hypot(v.x - p.x, v.y - p.y) < 3)
        )
          continue
        const light = ballLight(frames[i], p, box.offset, 1.3)
        if (light.peak >= 173 && light.mid >= 135) row.push(p)
      }
    }
    if (row.length > 12) return
    rows.push(row)
  }
  let best
  const sign = Math.sign(c.x - a.x)
  for (let i = 0; i < 3; i++)
    for (const p of rows[i]) {
      if (p.area < 44 || p.peak < 106) continue
      for (let j = i + 6; j < rows.length; j++)
        for (const end of rows[j]) {
          const dx = end.u - p.u,
            dy = end.v - p.v,
            T = 0.03 * (end.ms - p.ms)
          if (dx * sign < 5 || dx * sign > 46 || Math.abs(dy) > 25 || T < 5.8 || T > 11.5 || end.area < 32)
            continue
          for (const curve of [0.4, 0.57, 0.75, 1]) {
            const points = [p]
            for (let k = i + 1; k < j; k++) {
              let error = 3.35,
                sample
              for (const v of rows[k]) {
                const t = (v.ms - p.ms) * 0.03
                const e = Math.hypot(v.u - p.u - (dx * t) / T, v.v - p.v - (dy * t) / T + curve * t * (T - t))
                if (e < error) {
                  error = e
                  sample = v
                }
              }
              if (sample) points.push(sample)
            }
            points.push(end)
            const low = Math.min(...points.map((v) => v.v))
            if (
              points.length < 7 ||
              p.v - low < 8 ||
              end.v - low < 5 ||
              points.some(
                (v, k) => k && (v.ms - points[k - 1].ms > 69 || (v.u - points[k - 1].u) * sign < -2)
              ) ||
              points.filter((v) => v.peak >= 105 && v.area >= 41).length < 4
            )
              continue
            if (best && Math.hypot(best[0].x - p.x, best[0].y - p.y) > 11) return
            if (!best || points.length > best.length) best = points
          }
        }
    }
  if (best) return { track, points: best }
}
