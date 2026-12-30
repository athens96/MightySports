import { width, height } from './field.mjs'
import { flashComponents } from './release.mjs'
import { ballLight } from './zone-arc.mjs'

const offset = Math.floor(height * 0.1)

// The backstop can show a message that scrolls independently of the
// camera. Estimate that motion on a wide strip outside the receiver.
// A flat sign, an ordinary camera pan or a change of artwork cannot
// establish that the same pattern slid into the reference position.
function panelShift(f, ref, z, sign, radius) {
  let error = Infinity,
    shift,
    stationary
  for (let dy = -radius; dy <= radius; dy++) {
    let sum = 0,
      n = 0
    for (let y = z.y - Math.round(z.h * 0.96); y <= z.y - 0.26 * z.h; y += 2) {
      for (let dx = Math.round(2.2 * z.h); dx >= 0.28 * z.h; dx -= 2) {
        const pos = z.x - sign * dx + width * (y - offset)
        sum += Math.min(65, Math.abs(f.pixels[pos] - ref[pos + dy * width]))
        n++
      }
    }
    if (dy === 0) stationary = sum / n
    if (sum / n < error) {
      error = sum / n
      shift = dy
    }
  }
  return { error, shift, gain: stationary - error }
}

function candidates(f, dy, ref, check, box, mask, queue, scale) {
  const { w, h, left, top } = box
  mask.fill(0)
  for (let y = 1; y < h - 1; y++) {
    let k = left + 1 + (top + y - offset) * width
    for (let x = 1; x < w - 1; x++, k++) {
      if (f.pixels[k] < 110) continue
      const i = k + width * dy
      const delta = f.pixels[k] - Math.max(ref[i - width], ref[i], ref[i + width], check[i])
      if (delta >= 27) mask[y * w + x] = delta
    }
  }
  return flashComponents(f, box, mask, queue, 'fragment').filter((p) => {
    if (p.area > 53 * scale ** 2 || p.peak < 46) return false
    const l = ballLight(f, p, offset, scale)
    return l.peak >= 177 && l.mid >= 130 && l.lower >= 5
  })
}

export function panelTail(frames, z, pitcher, catcher) {
  if (!z || !pitcher || !catcher || frames.length < 13) return
  const sign = Math.sign(z.x - pitcher.x),
    scale = z.h / 53,
    r = Math.ceil(0.53 * z.h)
  const box = {
    left: Math.floor(z.x - (sign > 0 ? 2.4 : 0.4) * z.h),
    top: Math.floor(z.y - 1.3 * z.h),
    w: Math.ceil(2.8 * z.h),
    h: Math.ceil(1.78 * z.h)
  }
  if (
    !sign ||
    Math.abs(z.x - pitcher.x) < z.h * 1.4 ||
    Math.abs(catcher.x - z.x) > z.h * 0.86 ||
    box.left < 10 ||
    box.left + box.w > width - 10 ||
    box.top < offset + r + 2 ||
    box.top + box.h + r + 2 > height * 0.82 ||
    frames
      .slice(0, 13)
      .some(
        (f, i) =>
          Math.abs(f.x - frames[0].x) + Math.abs(f.y - frames[0].y) > 1 ||
          (i && (f.ms <= frames[i - 1].ms || f.ms - frames[i - 1].ms > 51))
      )
  )
    return
  const ref = frames[11].pixels,
    check = frames[12].pixels
  const rows = [],
    mask = new Uint8Array(box.w * box.h),
    queue = new Uint32Array(mask.length)
  let previous, direction
  for (let i = 0; i <= 9; i++) {
    const f = frames[i],
      { shift, gain, error } = panelShift(f, ref, z, sign, r)
    if (error > 14) return
    if (!i) {
      if (Math.abs(shift) < 0.18 * z.h || gain < 9) return
      direction = Math.sign(shift)
    } else if (
      (shift - previous) * direction > 1 ||
      (previous - shift) * direction > 0.19 * z.h ||
      shift * direction < -1
    )
      return
    if (i >= 8 && Math.abs(shift) > 2) return
    previous = shift
    const row = candidates(f, shift, ref, check, box, mask, queue, scale)
    if (row.length > 12 || (!i && !row.length)) return
    rows.push(row)
  }
  const paths = []
  for (const a of rows[0]) {
    if (
      (z.x - a.x) * sign < 0.66 * z.h ||
      (z.x - a.x) * sign > 1.9 * z.h ||
      a.y > z.y ||
      a.y < z.y - 0.91 * z.h
    )
      continue
    for (let j = 9; j >= 7; j--)
      for (const b of rows[j]) {
        const dx = (b.u - a.u) * sign,
          dy = b.v - a.v,
          span = b.ms - a.ms
        if (
          span < 218 ||
          span > 350 ||
          dx < 0.65 * z.h ||
          dx > 1.7 * z.h ||
          dy < 0.28 * z.h ||
          dy > 0.95 * z.h ||
          Math.abs(b.x - z.x) > 0.67 * z.h ||
          Math.abs(b.y - z.y) > 0.58 * z.h ||
          b.area < 12 * scale ** 2
        )
          continue
        const path = [a]
        for (let k = 1; k < j; k++) {
          const options = rows[k].filter((p) => {
            const t = (p.ms - a.ms) / span,
              prev = path.at(-1)
            return (
              Math.abs((p.u - a.u) * sign - dx * t) < 3.6 * scale &&
              Math.abs(p.v - a.v - dy * t + 18 * scale * t * (1 - t)) < 2.6 * scale &&
              (p.u - prev.u) * sign >= 0 &&
              p.v >= prev.v &&
              Math.hypot(p.u - prev.u, p.v - prev.v) >= 1.9 * scale
            )
          })
          if (options.length === 1) path.push(options[0])
        }
        path.push(b)
        if (
          path.length < 5 ||
          path[1].ms - a.ms > 57 ||
          b.ms - path.at(-2).ms > 85 ||
          path.some((p, i) => i && p.ms - path[i - 1].ms > 145) ||
          path.filter((p) => p.area >= 15 * scale ** 2 && p.peak >= 84).length < 2
        )
          continue
        if (!paths.some((t) => t[0] === a && t.includes(b))) paths.push(path)
      }
  }
  if (paths.length === 1) return paths[0]
}
