// All measurements use one image coordinate space, independent of playback scale.
export const width = 960,
  height = 540
const size = width * height
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Cable fasteners in the protective net can drift across the infield
// during a pan. A fixed pair of isolated highlights travels as one rigid
// object. Use their separation over time, not a single nearby bright pixel.
export function companion(light, p, exposure) {
  const x = Math.round(p.x),
    y = Math.round(p.y)
  if (x < 26 || x >= width - 26 || y < 7 || y >= height - 7) return
  const origin = y * width + x
  let best = Math.max(light[origin] * 0.68, 131 * exposure)
  let found
  for (const side of [-1, 1]) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = 9; dx <= 24; dx++) {
        const k = origin + dy * width + side * dx
        const v = light[k]
        if (v <= best || v < light[k - 1] || v < light[k + 1] || v < light[k - width] || v < light[k + width])
          continue
        const middle = origin + Math.round(dy / 2) * width + side * Math.round(dx / 2)
        if (Math.min(v, light[origin]) - light[middle] < 28 * exposure) continue
        if (v - Math.max(light[k + 5 * width], light[k - 5 * width]) < 25 * exposure) continue
        best = v
        found = { x: dx, y: side * dy }
      }
  }
  return found
}
export function rigidPair(points) {
  const paired = points.filter((p) => p.companion)
  const needed = Math.max(3, Math.ceil(points.length * 0.68))
  if (paired.length < needed) return false
  const anchor = paired[Math.floor(paired.length / 2)].companion
  return (
    paired.filter((p) => Math.abs(p.companion.x - anchor.x) <= 3 && Math.abs(p.companion.y - anchor.y) <= 2)
      .length >= needed
  )
}

// A short segment of a chalk line can appear to slide during a pan. Check
// whether it continues on both sides outside the measured component.
export function onLine(p, light, threshold) {
  const start = Math.ceil(Math.max(8, p.length * 0.55 + 3))
  for (let k = 0; k < 24; k++) {
    const angle = (k * Math.PI) / 24,
      dx = Math.cos(angle),
      dy = Math.sin(angle)
    let bright = 0
    for (const off of [start, start + 4, -start, -start - 4]) {
      const x = Math.round(p.x + dx * off),
        y = Math.round(p.y + dy * off)
      if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1) continue
      const at = x + width * y,
        side = Math.abs(dx) > 0.7 ? width : 1
      if (Math.max(light[at], light[at - side], light[at + side]) > threshold) bright++
    }
    if (bright === 4) return true
  }
  return false
}

// Color coverage and horizontal support of the playing surface. Keep both
// grass-only and dirt-heavy close shots, but reject narrow green graphics.
// In afternoon games the roof can put home plate in blue shade while the
// mound is still in direct sun. Require three broad, ordered bands in the
// lower half. A news caption or a bright yellow panel alone is insufficient.
function shadedPlate(pixels) {
  let phase = 0,
    streak = 0,
    green = 0,
    dirt = 0
  // Under warm floodlights turf can be slightly redder than green.
  // Look for the far strip, red soil, then a wider strip just above
  // the lower third. Never count a single yellow or white news banner.
  let warm = 0,
    rows = 0,
    turf = 0,
    last = 0
  for (let y = 247; y < height - 55; y += 8) {
    let shade = 0,
      clay = 0,
      sun = 0,
      strip = 0
    for (let x = 36; x < width - 36; x += 8) {
      const i = 4 * (y * width + x),
        r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2]
      if (g > 38 && g < 147 && g - r >= 10 && Math.abs(b - g) < 17) shade++
      else if (r > 37 && r < 148 && g > 35 && r >= g + 2 && r - g <= 33 && b >= g && b <= g + 35) clay++
      else if (g > 149 && g - b >= 42 && r - g < 30 && g - r < 39) sun++
      if (
        warm < 3 &&
        g > 64 &&
        g < 181 &&
        (warm === 1
          ? r - g > 29 && r - b > 47 && g >= b - 4
          : g - b >= (warm === 0 ? 12 : 32) && g - r < 16 && r - g <= (warm === 0 ? 16 : 12))
      )
        strip++
    }
    if (warm < 3) {
      if (warm && y - last > 64) warm = rows = turf = 0
      rows = strip >= (warm === 1 ? 48 : 44) ? rows + 1 : 0
      if (rows >= (warm === 1 ? 3 : 2)) {
        if (warm !== 1) turf += rows * strip
        warm++
        rows = 0
        last = y
      }
    }
    green += shade + sun
    dirt += clay
    if (phase === 3) continue
    const match = phase === 0 ? shade : phase === 1 ? clay : shade + sun
    streak = match >= 42 ? streak + 1 : 0
    if (streak >= 3) {
      phase++
      streak = 0
    }
  }
  if (phase === 3) return { green, dirt }
  if (warm === 3) return { green: turf, dirt: 0, warm: true }
}

// Hard sunlight bleaches turf to a bright yellow-green in which red equals green.
// A camera at field level sees it only as low strips around the mound, partly
// below the caption line. Require wide strips, soil beside them and none of that
// colour in the upper half, so a yellow studio panel or banner stays out.
function sunlitTurf(pixels) {
  let turf = 0,
    soil = 0,
    strips = 0,
    above = 0
  for (let y = 60; y < height - 4; y += 8) {
    const low = y >= height * 0.7
    if (!low && y >= height * 0.5) continue
    let sun = 0
    for (let x = 36; x < width - 36; x += 8) {
      const i = 4 * (y * width + x),
        r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2]
      if (g > 165 && g - b >= 48 && r - g <= 10 && g - r <= 18) sun++
      else if (low && r > 170 && r - g > 24 && r - g < 90 && g - b > 12 && g - b < 75) soil++
    }
    if (!low) above += sun
    else {
      turf += sun
      if (sun >= 56) strips++
    }
  }
  if (strips >= 3 && soil >= 110 && above < 110) return { green: turf, dirt: soil }
}

export function inspectField(pixels) {
  const hist = new Float32Array(64)
  const luminance = new Uint16Array(64)
  let green = 0,
    olive = 0,
    dirt = 0,
    dark = 0,
    light = 0,
    n = 0,
    bands = 0,
    space = 0,
    lowerClay = 0
  let tint = 0
  // The near strip can end a few rows above an opaque caption. Count
  // contiguous turf, soil and turf in this order, including blue shade
  // and warmer grass. A single green banner supplies no such evidence.
  let phase = 0,
    run = 0
  for (let y = 55; y < height - 55; y += 8) {
    let turf = 0,
      clay = 0,
      shadedTurf = 0,
      shadedSoil = 0
    for (let x = 36; x < width - 36; x += 8) {
      const i = (width * y + x) * 4
      const r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2]
      tint += g - r
      if (g >= 82 && g < 192 && Math.abs(r - g) <= 7 && g - b > 30) olive++
      if (y >= height * 0.5) {
        if (g > 47 && g < 192 && ((g - r > 12 && b - g < 10) || (g - b > 24 && r - g < 11))) shadedTurf++
        if (r > 75 && r < 190 && g > 50 && r - g > 9 && Math.abs(b - g) < 38 && r >= b - 6) shadedSoil++
      }
      if (g >= 51 && g - b > 16 && g - r > 3 && g > r * 1.035 && g > b * 1.14) turf++
      if (r > 70 && r > g * 1.105 && r > b * 1.19 && g > b * 0.96 && g > 48 && r - g < 130 && g - b < 100)
        clay++
      if (r + g + b < 65) dark++
      if (r + g + b > 674) light++
      luminance[(r + 2 * g + b) >> 4]++
      hist[(r >> 6) * 16 + (g >> 6) * 4 + (b >> 6)]++
      n++
    }
    if (y >= height * 0.5 && phase < 3) {
      const count = phase === 1 ? shadedSoil : shadedTurf
      run = count >= (phase === 1 ? 40 : 42) ? run + 1 : 0
      if (run >= (phase === 2 ? 2 : 3)) {
        phase++
        run = 0
      }
    }
    green += turf
    dirt += clay
    if (turf >= 24) bands++
    if (turf + clay > 56) space++
    if (y > height * 0.64 && clay > 70) lowerClay++
  }
  for (let i = 0; i < 64; i++) hist[i] /= n
  let grass = green / n,
    clay = dirt / n
  let plateBands = phase === 3
  let field =
    (plateBands && clay > 0.012 && grass > 0.008) ||
    (bands >= 3 && grass > 0.027 && (clay > 0.038 || grass > 0.26) && space >= 3) ||
    (lowerClay >= 6 && clay > 0.235)
  // Through a warm net or in strong daylight, the green channel can
  // nearly equal red across most of the outfield. Require both real turf
  // and clay in addition to this cast so a solid yellow panel stays out.
  const warmField = olive > n * 0.6 && grass > 0.035 && clay > 0.014 && bands >= 3 && Math.abs(tint / n) < 7
  if (warmField) {
    field = true
    grass = Math.max(grass, olive / n)
  }
  if (!field && dark / n < 0.9) {
    const shaded = shadedPlate(pixels)
    if (shaded && (!shaded.warm || clay > 0.045)) {
      field = true
      if (shaded.warm) plateBands = true
      grass = Math.max(grass, shaded.green / n)
      clay = Math.max(clay, shaded.dirt / n)
    }
  }
  const sunlit = dark / n < 0.9 ? sunlitTurf(pixels) : undefined
  if (sunlit && !field) {
    field = true
    grass = Math.max(grass, sunlit.green / n)
    clay = Math.max(clay, sunlit.dirt / n)
  }
  // Estimate white from the brightest part of the field rather than the
  // single brightest pixel (which is often a score graphic).
  let bright = 63,
    count = 0
  while (bright > 0 && (count += luminance[bright]) < n * 0.004) bright--
  const exposure = clamp((bright * 4 + 2) / 208, 0.56, 1)
  return {
    field,
    warmField,
    sunlit: !!sunlit,
    plateBands,
    black: dark / n > 0.985,
    grass,
    clay,
    light: light / n,
    hist,
    exposure,
    tint: tint / n
  }
}

function histDiff(a, b) {
  let delta = 0
  for (let i = 0; i < a.length; i++) delta += Math.abs(a[i] - b[i])
  return delta / 2
}

// Align strong edges that both frames share. The robust loss stops a moving
// player or a cut to another camera from being treated as camera displacement.
function camera(now, prev, histChange) {
  const landmarks = []
  let delta = 0,
    count = 0,
    crossing = 0,
    hot = 0
  for (let y = 74; y < height - 86; y += 13)
    for (let x = 110; x < width - 110; x += 13) {
      const k = y * width + x
      const d = Math.abs(now[k] - prev[k])
      delta += d
      if (d > 40) crossing++
      if (d > 16) hot++
      count++
      if (Math.abs(prev[k - 3] - prev[k + 3]) + Math.abs(prev[k - width * 3] - prev[k + width * 3]) > 25)
        landmarks.push(k)
    }
  if (landmarks.length < 40) {
    for (let y = 80; y < height - 90; y += 5)
      for (let x = 110; x < width - 110; x += 5) {
        const k = y * width + x
        if (Math.abs(prev[k - 2] - prev[k + 2]) + Math.abs(prev[k - width * 2] - prev[k + width * 2]) > 39)
          landmarks.push(k)
      }
  }
  delta /= count
  const moving = hot / count
  const cut =
    (histChange > 0.39 && delta > 19) ||
    (histChange > 0.23 && delta > 33 && crossing / count > 0.29) ||
    delta > 63
  const base = { dx: 0, dy: 0, cut, delta, moving }
  if (cut || landmarks.length < 9 || delta < 0.15) return base
  const step = Math.max(1, Math.floor(landmarks.length / 280))
  function error(dx, dy) {
    const off = dy * width + dx
    let sum = 0
    for (let j = 0; j < landmarks.length; j += step) {
      const k = landmarks[j]
      sum += Math.min(35, Math.abs(now[k + off] - prev[k]))
    }
    return sum / (landmarks.length / step)
  }
  const still = error(0, 0)
  if (still < 3) return base
  let best = still,
    x = 0,
    y = 0
  function test(i, j) {
    const v = error(i, j) + 0.013 * (Math.abs(i) + Math.abs(j))
    if (v < best) {
      best = v
      x = i
      y = j
    }
  }
  for (let j = -36; j <= 36; j += 4) for (let i = -96; i <= 96; i += 4) test(i, j)
  const cx = x,
    cy = y
  for (let j = cy - 3; j <= cy + 3; j++) for (let i = cx - 3; i <= cx + 3; i++) test(i, j)
  if (best > still * 0.88 || best > 24) return base
  // A scrolling LED strip can provide most of the high-contrast edges.
  // For a camera move, alignment should improve beyond a single narrow band.
  const rows = []
  const offset = y * width + x
  for (let j = 0; j < landmarks.length; j += step) {
    const k = landmarks[j]
    if (Math.abs(now[k] - prev[k]) - Math.abs(now[k + offset] - prev[k]) < 8) continue
    rows.push((k / width) | 0)
  }
  const trim = Math.max(1, Math.floor(rows.length * 0.08))
  if (rows.length < 4 || rows.at(-trim - 1) - rows[trim] < height * 0.14) return base
  return { ...base, dx: x, dy: y }
}

// Reuse the two luminance planes and flood-fill buffers from the full-frame
// pass. The caller supplies a region padded by at least one pixel on each side.
export function movingHighlights(sampler, frame, bounds, pale, rise, visit) {
  const { previous: light, gray: prior, mask, stack } = sampler
  const { left, right, top, bottom } = bounds
  const offset = frame.dx + frame.dy * width
  for (let y = top; y < bottom; y++) {
    const end = y * width + right
    for (let k = y * width + left; k < end; k++)
      if (light[k] >= pale && light[k] - prior[k - offset] >= rise) mask[k] = 1
  }
  for (let row = top; row < bottom; row++) {
    const end = row * width + right
    for (let k = row * width + left; k < end; k++) {
      if (!mask[k]) continue
      stack[0] = k
      mask[k] = 0
      let n = 1,
        area = 0,
        sx = 0,
        sy = 0,
        xx = 0,
        yy = 0,
        xy = 0,
        sum = 0,
        delta = 0,
        bright = 0
      let x0 = width,
        y0 = height,
        x1 = 0,
        y1 = 0
      while (n) {
        const j = stack[--n],
          y = (j / width) | 0,
          x = j - y * width
        area++
        sx += x
        sy += y
        xx += x * x
        yy += y * y
        xy += x * y
        sum += light[j]
        delta += light[j] - prior[j - offset]
        bright = Math.max(bright, light[j])
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
        for (let r = j - width; r <= j + width; r += width)
          for (let m = r - 1; m <= r + 1; m++) {
            if (mask[m]) {
              mask[m] = 0
              stack[n++] = m
            }
          }
      }
      const w = x1 - x0 + 1,
        h = y1 - y0 + 1
      if (area >= 3 && w >= 2 && h >= 2) {
        const x = sx / area,
          y = sy / area
        visit({
          x,
          y,
          w,
          h,
          area,
          sum,
          delta,
          bright,
          xx: xx / area - x * x,
          yy: yy / area - y * y,
          xy: xy / area - x * y
        })
      }
    }
  }
}

export class FrameSampler {
  constructor() {
    this.gray = new Uint8Array(size)
    this.previous = new Uint8Array(size)
    this.mask = new Uint8Array(size)
    this.stack = new Int32Array(size)
    this.compact = []
    this.reset()
  }
  reset() {
    this.last = null
    this.lastField = null
    this.shift = { x: 0, y: 0 }
  }
  // After sample(), previous holds the current luminance. Measure the area
  // between the batter's hands and home plate at full video cadence, even when
  // the next pose inference is several frames away.
  plateMotion(batter, home, frame) {
    if (!batter || !home || frame.cut) return
    const center = batter.x + batter.w / 2
    const side = Math.sign(home.x - center)
    if (!side) return
    const offset = frame.dy * width + frame.dx
    const top = Math.round(batter.y + batter.h * 0.08)
    const bottom = Math.min(height, batter.y + batter.h * 0.69)
    let total = 0,
      changed = 0
    for (let dx = Math.round(batter.h * 0.14); dx < 0.69 * batter.h; dx += 2) {
      const x = Math.round(center + side * dx)
      if (x < 0 || x >= width || x - frame.dx < 0 || x - frame.dx >= width) continue
      for (let y = top; y < bottom; y += 2) {
        if (y - frame.dy < 0 || y - frame.dy >= height) continue
        const k = y * width + x
        total++
        if (Math.abs(this.previous[k] - this.gray[k - offset]) > 47) changed++
      }
    }
    if (total > 80) return { ms: frame.ms, id: batter.id, value: changed / total }
  }
  sample(pixels, ms, field = inspectField(pixels)) {
    if (pixels.length !== size * 4) throw new Error('동작 입력 크기를 확인하세요.')
    const { gray, previous } = this
    for (let k = 0, i = 0; k < size; k++, i += 4)
      gray[k] = (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) >> 2
    const gap = this.last == null || ms - this.last > 280 || ms <= this.last
    // A switch from turf to a dirt close-up can leave the mean brightness
    // almost unchanged. A sudden large color shift is also a shot boundary.
    const change = gap ? 1 : histDiff(field.hist, this.lastField.hist)
    const colorCut = !gap && change > 0.45 && Math.abs(field.tint - this.lastField.tint) > 36
    const cameraMove =
      gap || colorCut ? { dx: 0, dy: 0, cut: true, moving: 0, delta: 0 } : camera(gray, previous, change)
    const { cut, dx, dy } = cameraMove
    if (cut) this.shift = { x: 0, y: 0 }
    else this.shift = { x: this.shift.x + dx, y: this.shift.y + dy }
    this.compact.length = 0
    const candidates = cut || !field.field ? [] : this.balls(pixels, dx, dy, field.exposure)
    this.previous = gray
    this.gray = previous
    this.last = ms
    this.lastField = field
    return { ms, ...field, ...cameraMove, gap, shift: this.shift, candidates }
  }
  balls(pixels, dx, dy, exposure = 1) {
    const { gray, previous, mask, stack } = this
    const top = (height * 0.09) | 0,
      bottom = (height * 0.88) | 0
    const start = top * width,
      end = bottom * width,
      shift = dy * width + dx
    const balls = []
    // Only search compact highlights. A component needs both new pixels and
    // local contrast. This also detects the pale streak left by a blurred throw.
    const pale = 151 * exposure,
      blue = 101 * exposure
    for (let k = start; k < end; k++) {
      const i = k * 4
      if (gray[k] < pale || pixels[i + 2] < blue) continue
      const r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2]
      if (Math.max(r, g, b) - Math.min(r, g, b) < 84 * exposure && r > g - 26 * exposure) mask[k] = 1
    }
    for (let k = start; k < end; k++) {
      if (!mask[k]) continue
      mask[k] = 0
      stack[0] = k
      let n = 1,
        area = 0,
        x0 = width,
        x1 = 0,
        y0 = height,
        y1 = 0,
        sx = 0,
        sy = 0,
        lum = 0,
        novel = 0,
        strong = 0,
        bright = 0
      while (n) {
        const pos = stack[--n],
          y = (pos / width) | 0,
          x = pos - y * width
        area++
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
        sx += x
        sy += y
        lum += gray[pos]
        bright = Math.max(bright, gray[pos])
        const diff = gray[pos] - previous[pos - shift]
        if (diff > 16 * exposure) novel++
        if (diff > 37 * exposure) strong++
        for (let r = pos - width; r <= pos + width; r += width)
          for (let j = r - 1; j <= r + 1; j++) {
            if (mask[j]) {
              mask[j] = 0
              stack[n++] = j
            }
          }
      }
      if (area < 3 || area > 625 || novel / area < 0.15 || strong < 2 || bright < 162 * exposure) continue
      const w = x1 - x0 + 1,
        h = y1 - y0 + 1
      if (w > 55 || h > 34 || h < 2 || w < 2 || w / h > 7 || h / w > 5 || area / (w * h) < 0.18) continue
      if (x0 < 6 || x1 >= width - 6 || x0 - dx < 0 || x1 - dx >= width) continue
      const x = sx / area,
        y = sy / area
      let bg = 0,
        total = 0,
        peaks = 0
      for (let j = 0; j < 16; j++) {
        const angle = (j * Math.PI) / 8
        const idx =
          Math.round(y + Math.sin(angle) * (0.66 * h + 4)) * width +
          Math.round(x + Math.cos(angle) * (0.66 * w + 4))
        bg += gray[idx]
        if (gray[idx] > lum / area - 10) peaks++
        total++
      }
      const lift = (lum / area - bg / total) / exposure
      if (lift < 22 || peaks > 6) continue
      const quality =
        clamp(lift / 115, 0.16, 1) * 0.4 +
        Math.min(1, (novel / area) * 1.7) * 0.25 +
        Math.min(1, area / 24) * 0.2 +
        0.15 * Math.min(1, (2 * Math.min(w, h)) / Math.max(w, h)) -
        0.02 * peaks
      let sum = 0,
        square = 0,
        extreme = 0
      for (let j = 0; j < 32; j++) {
        const angle = (j * Math.PI) / 16
        const px = clamp(Math.round(x + Math.cos(angle) * (0.54 * w + 13)), 0, width - 1)
        const py = clamp(Math.round(y + Math.sin(angle) * (0.54 * h + 13)), 0, height - 1)
        const v = gray[py * width + px]
        sum += v
        square += v * v
        if (v < bg / total - 42 || v > bg / total + 45) extreme++
      }
      const spread = Math.sqrt(Math.max(0, square / 32 - (sum / 32) ** 2))
      const clear = spread < 25 && extreme <= 3
      const spot = { x, y, area, w, h, quality, clear, spread, lift }
      // Retain compact peaks for the local plate search before the global
      // ranking. A busy crowd can otherwise displace every pitch candidate.
      if (
        area >= 5 &&
        area <= 245 &&
        w <= 24 &&
        h <= 22 &&
        Math.min(w, h) >= Math.max(w, h) * 0.38 &&
        area / (w * h) > 0.36
      )
        this.compact.push(spot)
      balls.push(spot)
    }
    return balls.sort((a, b) => b.quality - a.quality).slice(0, 36)
  }
}
