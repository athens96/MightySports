// A metre-based surface, arena furniture and player rigs. The court plane
// is shared with tactical overlays and pointer picking, including on zoom.
import { joint, motionInfo, sampleMotion } from './sport-motion.mjs'
import { basketballDisplay, basketballScale, courtPose, tennisArm, basketballArm } from './court-poses.mjs'
import { tennisDisplay, tennisScale } from './court-tennis-display.mjs'
import { clamp, connected, located, one } from './court-math.mjs'

const tau = 2 * Math.PI
const ink = '#0b2733'
const light = '#fffdf4'
const uniform = {
  A: ['#00616b', '#08adac', '#8bfff0'],
  B: ['#a93612', '#f46629', '#ffe9b4'],
  '?': ['#273647', '#687990', '#edf4ff']
}
const sequence = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n))
const mid = (a, b, f = 0.5) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
const shape = (c, points, fill, stroke, width = 1, close = !!fill) => {
  c.beginPath()
  c.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) c.lineTo(points[i].x, points[i].y)
  if (close) c.closePath()
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.stroke()
  }
}
function oval(c, p, w, h, fill, edge = null, width = 1, angle = 0) {
  c.beginPath()
  c.ellipse(p.x, p.y, w, h, angle, 0, tau)
  if (fill) {
    c.fillStyle = fill
    c.fill()
  }
  if (edge) {
    c.strokeStyle = edge
    c.lineWidth = width
    c.stroke()
  }
}
function gradient(c, a, b, ...colors) {
  const g = c.createLinearGradient(a.x, a.y, b.x, b.y)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
// The layout is fixed in court metres. Group seats by shade once per sport.
// Each moving view needs just two projections per row, even in the wide shot.
const terraces = new Map()
function terraceLayout(sides, tennis) {
  const block = tennis ? 8 : 10
  const tier = tennis ? 3 : 4
  return sides.map(([x, y, a, d]) => {
    const length = Math.hypot(a - x, d - y)
    const rows = []
    for (let j = 0; j < 12; j++) {
      const pad = j * 0.8
      const count = Math.round((length + 2 * pad) / (tennis ? 0.91 : 0.82))
      const shades = [[], [], [], []]
      if (j % tier === tier - 1) shades[0].push(0, 1)
      else {
        for (let i = 0; i < count; i++) {
          if (i % block === block - 1) continue
          const shade = (i * 7 + j * 13 + i * j) % 19
          shades[shade < 2 ? 3 : shade < 5 ? 2 : shade < 13 ? 1 : 0].push((i + 0.1) / count, (i + 0.9) / count)
        }
      }
      rows.push({ pad, z: 1.55 + j * 0.53, shades })
    }
    // Matte windscreen sections for tennis. Leave the basketball bench
    // and scorers' table in front of a dark wall between the end lights.
    const panels = []
    const count = Math.round(length / 4)
    for (let i = 0; i < count; i++) {
      if (tennis) panels.push((i + 0.02) / count, (i + 0.98) / count)
      else if (y !== d || y > 0 || i === 0 || i === count - 1)
        panels.push((i + (i % 3 ? 0.11 : 0.42)) / count, (i + 0.89) / count)
    }
    return { x, y, a, d, middle: { x: (x + a) / 2, y: (y + d) / 2 }, rows, panels }
  })
}

function stands(ctx, b, sides, borders, tennis) {
  if (!terraces.has(b.sport)) terraces.set(b.sport, terraceLayout(sides, tennis))
  const centre = b.depth({ x: b.w / 2, y: b.h / 2 })
  const rows = []
  const paint = tennis
    ? ['#1e474e', '#39656b', '#537d7c', '#718677', '#154a45']
    : ['#202f4d', '#37496d', '#506990', '#916055', '#ffb563']
  for (const { x, y, a, d, middle, rows: tiers, panels } of terraces.get(b.sport)) {
    // Determine the far stands by orientation, independent of the tracked player.
    const rim = (z, pad) => [borders(z, pad, x, y), borders(z, pad, a, d)]
    const bottom = rim(0, 0)
    if (b.depth(middle) > centre + 1e-6) {
      // On the near side expose just the thickness below the apron.
      if (Math.min(bottom[0].y, bottom[1].y) <= b.height) {
        const base = rim(-0.46, 0)
        shape(ctx, [bottom[0], bottom[1], base[1], base[0]], tennis ? '#103c40' : '#182942')
      }
      continue
    }
    if (Math.max(bottom[0].y, bottom[1].y) < 0) continue
    const rear = rim(8, 10)
    shape(ctx, [bottom[0], bottom[1], rear[1], rear[0]], tennis ? '#112f39' : '#101b32')
    for (const { z, pad, shades } of tiers) {
      const [p, q] = rim(z, pad)
      if (Math.max(p.y, q.y) < -b.scale || Math.max(p.x, q.x) < -b.scale || Math.min(p.x, q.x) > b.width + b.scale)
        continue
      rows.push({ p, q, shades })
    }
    const [p, q] = rim(0.64, 0)
    const top = rim(1.1, 0)
    shape(ctx, [top[0], top[1], bottom[1], bottom[0]], tennis ? '#083734' : '#162a49')
    shape(ctx, top, null, tennis ? '#488b83' : '#5687aa', b.scale * 0.07)
    rows.push({ p, q, shades: { 4: panels } })
  }
  if (!rows.length) return
  const panelWidth = tennis ? 0.56 : 0.15
  for (let k = 0; k < paint.length; k++) {
    ctx.beginPath()
    for (const { p, q, shades } of rows) {
      const spans = shades[k]
      if (!spans) continue
      const dx = q.x - p.x,
        dy = q.y - p.y
      for (let i = 0; i < spans.length; i += 2) {
        // Perspective-correct interpolation keeps each seat still during a pan.
        const u = spans[i],
          v = spans[i + 1]
        const a = (p.k * u) / (q.k + (p.k - q.k) * u)
        const d = (p.k * v) / (q.k + (p.k - q.k) * v)
        const x = p.x + dx * a,
          end = p.x + dx * d
        if (Math.max(x, end) < -b.scale || Math.min(x, end) > b.width + b.scale) continue
        ctx.moveTo(x, p.y + dy * a)
        ctx.lineTo(end, p.y + dy * d)
      }
    }
    if (!tennis && k === 4) {
      ctx.lineWidth = b.scale * 0.42
      ctx.strokeStyle = '#ff9c3826'
      ctx.stroke()
    }
    ctx.lineWidth = Math.max(1, b.scale * (k === 4 ? panelWidth : 0.28))
    ctx.strokeStyle = paint[k]
    ctx.stroke()
  }
}

// Staggered maple boards. Keep just the metre coordinates, never projected pixels.
function boards(w, h) {
  const tones = [[], []]
  for (let i = 0; i < 36; i++) {
    const y = (i * h) / 36
    for (let j = -1; j * 3.8 < w; j++) {
      const x = j * 3.8 + ((i * 1.47) % 3.8)
      const tone = Math.sin((i + 2) * (j + 21))
      if (Math.abs(tone) < 0.45 || x >= w || x + 3.8 <= 0) continue
      const l = Math.max(0, x),
        r = Math.min(w, x + 3.78),
        end = y + h / 36
      tones[tone > 0 ? 1 : 0].push({ x: l, y }, { x: r, y }, { x: r, y: end }, { x: l, y: end })
    }
  }
  return tones
}
let maple
function parquet(ctx, b) {
  maple ??= boards(b.w, b.h)
  for (const tone of maple) {
    ctx.beginPath()
    for (let i = 0; i < tone.length; i += 4) {
      const a = b.project(tone[i]),
        c = b.project(tone[i + 2])
      const p = b.project(tone[i + 1]),
        q = b.project(tone[i + 3])
      if (
        Math.max(a.x, p.x, c.x, q.x) < 0 ||
        Math.min(a.x, p.x, c.x, q.x) > b.width ||
        Math.max(a.y, p.y, c.y, q.y) < 0 ||
        Math.min(a.y, p.y, c.y, q.y) > b.height
      )
        continue
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(p.x, p.y)
      ctx.lineTo(c.x, c.y)
      ctx.lineTo(q.x, q.y)
      ctx.closePath()
    }
    ctx.fillStyle = tone === maple[0] ? '#852c0710' : '#fffbd31b'
    ctx.fill()
  }
}

let markings
function basketballLines(w, h) {
  const arc = (pt, cx, r, a, d, n = 54) =>
    sequence(n, (f) => {
      const t = a + f * (d - a)
      return pt(cx + r * Math.cos(t), r * Math.sin(t))
    })
  const middle = [
    { x: w / 2, y: 0 },
    { x: w / 2, y: h }
  ]
  const circle = arc((x, y) => ({ x, y: h / 2 + y }), w / 2, 1.8, 0, tau)
  const limit = Math.asin(6.6 / 6.75)
  const ends = [-1, 1].map((side) => {
    const pt = (x, y) => ({ x: side < 0 ? x : w - x, y: h / 2 + y })
    const key = [pt(0, -2.45), pt(5.8, -2.45), pt(5.8, 2.45), pt(0, 2.45)]
    const lines = [
      [pt(0, -6.6), ...arc(pt, 1.575, 6.75, -limit, limit), pt(0, 6.6)],
      arc(pt, 1.575, 1.3, -tau / 4, tau / 4),
      arc(pt, 5.8, 1.8, -tau / 4, tau / 4)
    ]
    const inner = arc(pt, 5.8, 1.8, tau / 4, tau * 0.75)
    // Anchor the gaps to the free-throw circle instead of screen-space dash lengths.
    const dashes = []
    for (let i = 0; i < 12; i++) {
      const start = tau / 4 + ((i + 0.2) * Math.PI) / 12
      dashes.push(arc(pt, 5.8, 1.8, start, start + (0.6 * Math.PI) / 12, 2))
    }
    const ticks = []
    for (const u of [1.75, 2.6, 3.45, 4.3, 5.15])
      for (const sign of [1, -1]) ticks.push([pt(u, 2.45 * sign), pt(u, 2.63 * sign)])
    return { key, lines, inner, dashes, ticks }
  })
  return { middle, circle, ends }
}

function surfaceColors(b, tennis) {
  if (!b.playback) return tennis ? ['#22577d', '#3285b0', '#2c729b'] : ['#ca8e51', '#f3c78a', '#f4d09a', '#e5ad6d']
  if (!tennis) return ['#c57d40', '#f9cf92', '#e9ab60', '#fad699', '#cd8648']
  return b.real ? ['#173673', '#3267bf', '#234888'] : ['#185082', '#207cbc', '#18558e']
}

// One fixed sideline, in court metres. Fade the furniture as the camera
// crosses behind it so its raised silhouette never sweeps across play.
function courtside(ctx, b, uv, tennis) {
  const behind = Math.abs(b.bearing) - 90
  const fadeDegrees = 14
  if (behind >= fadeDegrees) return
  const x = b.w / 2
  // Keep ladder feet and shadows beyond the 2.9 m and 1.4 m tracking margins.
  const y = tennis ? -3.8 : -2.26
  const edge = behind > 0 ? y - 0.7 : y + 1
  const left = uv(0, edge),
    right = uv(b.w, edge)
  if (Math.max(left.y, right.y) < 0) return
  if (behind > 0) {
    ctx.save()
    ctx.globalAlpha *= 1 - behind / fadeDegrees
  }
  const pt = (u, v, z = 0) => uv(x + u, y + v, z)
  const face = (color, ...points) => shape(ctx, points, color)
  const shadow = (u, r, depth, back = -0.35) =>
    face('#03152657', pt(u - r, back), pt(u + r, back), pt(u + r + 0.32, depth), pt(u - r + 0.04, depth))
  // Horizontal slab with a shaded fascia and the end facing the lens.
  const slab = (u, r, back, front, z, thick, top, trim) => {
    const a = pt(u - r, back, z),
      d = pt(u + r, back, z),
      p = pt(u - r, front, z),
      q = pt(u + r, front, z)
    const l = pt(u - r, front, z - thick),
      h = pt(u + r, front, z - thick)
    if ((p.x - a.x) * (l.y - p.y) > (p.y - a.y) * (l.x - p.x))
      face('#102c39', a, p, l, pt(u - r, back, z - thick))
    if ((q.x - d.x) * (h.y - q.y) < (q.y - d.y) * (h.x - q.x))
      face('#102c39', d, q, h, pt(u + r, back, z - thick))
    face(trim, p, q, h, l)
    face(top, a, d, q, p)
  }
  if (tennis) {
    const frame = b.real ? '#97b5ae' : '#acd1ba'
    const rail = (a, d, width, color) => shape(ctx, [a, d], null, color, width * a.k)
    for (const u of [-3.9, 3.9]) {
      shadow(u, 1.41, 0.63)
      for (const leg of [u - 1.05, u + 1.05]) rail(pt(leg, 0.18), pt(leg, 0.18, 0.46), 0.17, ink)
      slab(u, 1.4, -0.45, -0.28, 0.99, 0.54, frame, '#42776f')
      slab(u, 1.4, -0.3, 0.32, 0.5, 0.15, frame, '#204b50')
    }
    shadow(0, 0.71, 0.89, -0.55)
    // Splayed ladder below the chair, with the rungs aligned to the rails.
    for (const sign of [-1, 1]) {
      rail(pt(sign * 0.56, -0.48, 0.52), pt(sign * 0.46, 0.41, 1.36), 0.09, '#336262')
      rail(pt(sign * 0.58, -0.54), pt(sign * 0.4, -0.26, 2.67), 0.14, '#64928c')
      rail(pt(sign * 0.62, 0.76), pt(sign * 0.4, 0.29, 1.77), 0.12, frame)
    }
    for (const t of [0.2, 0.4, 0.6, 0.8]) {
      const step = (sign) => pt(sign * (0.62 - t * 0.22), 0.76 - t * 0.47, t * 1.77)
      rail(step(-1), step(1), 0.11, '#80a9a1')
    }
    slab(0, 0.51, -0.42, 0.41, 1.79, 0.21, frame, ink)
    slab(0, 0.43, -0.41, -0.2, 2.39, 0.6, frame, '#346d67')
    slab(0, 0.76, -0.6, 0.72, 2.8, 0.16, b.real ? '#84ac99' : '#9bc09d', '#244d4d')
    face('#214d513f', pt(-0.76, -0.6, 2.8), pt(0.76, -0.6, 2.8), pt(0.76, -0.1, 2.8), pt(-0.76, -0.1, 2.8))
  } else {
    const fabric = b.real ? '#54677d' : '#55759a'
    const cushion = b.real ? '#8390a0' : '#89a5b8'
    for (const u of [-8, 8]) {
      shadow(u, 3.56, 0.76)
      slab(u, 3.5, -0.17, 0.41, 0.45, 0.35, cushion, '#112641')
    }
    // Draw the individual padded backs in one path for both bench rows.
    const line = (p) => ctx.lineTo(p.x, p.y)
    ctx.beginPath()
    for (const u of [-8, 8]) {
      for (let i = 0; i < 10; i++) {
        const a = u - 3.46 + i * 0.7
        const p = pt(a, -0.12, 0.45)
        ctx.moveTo(p.x, p.y)
        line(pt(a, -0.26, 0.98))
        line(pt(a + 0.11, -0.28, 1.1))
        line(pt(a + 0.5, -0.28, 1.1))
        line(pt(a + 0.61, -0.26, 0.98))
        line(pt(a + 0.61, -0.12, 0.45))
        ctx.closePath()
      }
    }
    ctx.fillStyle = fabric
    ctx.fill()
    shadow(0, 3.12, 0.85)
    slab(0, 3.05, -0.07, 0.64, 0.88, 0.82, '#52637b', '#324c69')
    for (const u of [-1, 1]) shape(ctx, [pt(u, 0.64, 0.1), pt(u, 0.64, 0.87)], null, '#182f48', b.scale * 0.07)
    slab(0, 3.12, -0.13, 0.73, 0.98, 0.15, cushion, '#b67a4a')
    for (const u of [-1.65, 0, 1.65])
      face(
        '#142638',
        pt(u - 0.36, 0.21, 0.98),
        pt(u + 0.36, 0.21, 0.98),
        pt(u + 0.36, 0.35, 1.4),
        pt(u - 0.36, 0.35, 1.4)
      )
  }
  if (behind > 0) ctx.restore()
}

function surface(ctx, b) {
  const { w, h, scale, project } = b
  const tennis = b.sport === 'tennis'
  const uv = (x, y, z = 0) => project({ x, y }, z)
  const rect = (x, y, a, d) => [uv(x, y), uv(a, y), uv(a, d), uv(x, d)]
  const mx = tennis ? 7 : 3.2,
    my = tennis ? 4.5 : 2.7
  const sides = [
    [-mx, -my, w + mx, -my],
    [w + mx, -my, w + mx, h + my],
    [w + mx, h + my, -mx, h + my],
    [-mx, h + my, -mx, -my]
  ]
  const backdrop = b.playback
    ? tennis
      ? '#09242f'
      : '#0d182b'
    : gradient(ctx, { x: 0, y: 0 }, { x: 0, y: b.height }, '#071c29', '#14394b', '#081e2d')
  ctx.fillStyle = backdrop
  ctx.fillRect(0, 0, b.width, b.height)
  // Set the arena back from the playing surface. Only the outer stands
  // behind the play are visible, so a camera orbit never hides a baseline.
  const borders = (z, pad, x, y) => uv(x + Math.sign(x - w / 2) * pad, y + Math.sign(y - h / 2) * pad, z)
  if (b.playback) stands(ctx, b, sides, borders, tennis)
  else {
    const visible = sides.filter(([x, y, a, d]) => b.depth({ x: (x + a) / 2, y: (y + d) / 2 }) < 0)
    for (const [x, y, a, d] of visible) {
      const rim = (z, pad) => [borders(z, pad, x, y), borders(z, pad, a, d)]
      for (let j = 0; j < 14; j++) {
        const top = rim(0.43 * j + 1.1, j * 0.66)
        const rear = rim(0.43 * j + 1.6, (j + 1) * 0.66)
        shape(ctx, [...top, ...rear.reverse()], j % 5 === 4 ? '#0d2632' : '#183746')
        const k = scale * (0.145 + j * 0.001)
        ctx.setLineDash([k * 2.6, k * 0.97])
        shape(ctx, top, null, j % 3 === 2 ? '#285161' : '#244653', k * 1.64)
        ctx.setLineDash([])
        if (j % 5 === 4) shape(ctx, rear, null, '#4d6b70', Math.max(1, scale * 0.04))
      }
      const top = rim(1.03, 0),
        bottom = rim(0, 0)
      shape(
        ctx,
        [...top, ...bottom.reverse()],
        gradient(ctx, top[0], bottom[0], '#215666', '#0b2738'),
        '#072233',
        1.3
      )
      shape(ctx, top, null, '#72c4bd', scale * 0.045)
      const n = Math.max(3, Math.round(Math.hypot(a - x, d - y) / 4.5))
      const row = rim(0.52, 0)
      for (let i = 0; i < n; i++) {
        const u = (i + 0.17) / n,
          v = (i + 0.84) / n
        shape(ctx, [mid(...row, u), mid(...row, v)], null, i % 3 === 0 ? '#ffcc79' : '#86e2d5', scale * 0.103)
      }
    }
  }
  shape(
    ctx,
    rect(-mx, -my, w + mx, h + my),
    b.playback
      ? tennis
        ? '#12665b'
        : '#213859'
      : gradient(
          ctx,
          uv(0, 0),
          uv(w, h),
          ...(tennis ? ['#0a4e54', '#18736b', '#105452'] : ['#0b3d50', '#155464', '#0b3649'])
        )
  )
  const big = rect(-mx + 0.28, -my + 0.27, w + mx - 0.28, h + my - 0.27)
  if (b.playback) {
    shape(ctx, big, null, '#03152837', scale * 0.36, true)
    courtside(ctx, b, uv, tennis)
  } else shape(ctx, big, null, '#c0eee75c', scale * 0.04, true)
  if (!tennis) shape(ctx, rect(-0.31, -0.31, w + 0.31, h + 0.31), b.playback ? '#e7a255' : '#f0c68e')
  const court = rect(0, 0, w, h)
  shape(ctx, court, gradient(ctx, uv(-3, 3), court[2], ...surfaceColors(b, tennis)))
  // A 3x backing canvas is displayed at about 228 CSS pixels.
  const lw = Math.max(1.07, scale * 0.06, b.playback ? b.width * 0.0046 : 0)
  const stripes = b.playback ? [] : null
  const stripe = (pts) => (stripes ? stripes.push(pts) : shape(ctx, pts, null, light, lw))
  const edge = (points, fill) => {
    if (!stripes) return shape(ctx, points, fill, light, lw, true)
    if (fill) shape(ctx, points, fill)
    stripes.push([...points, points[0]])
  }
  if (tennis) {
    if (b.playback) {
      const glow = gradient(ctx, uv(0, h), uv(w, 0), '#d2fcff05', '#8edfff21', '#d2fcff05')
      shape(ctx, rect(5.485, 1.37, w - 5.485, h - 1.37), glow)
    }
    for (const y of [0, h - 1.37]) shape(ctx, rect(0, y, w, y + 1.37), '#0b263629')
    stripe([uv(0, 1.37), uv(w, 1.37)])
    stripe([uv(0, h - 1.37), uv(w, h - 1.37)])
    for (const x of [5.485, w - 5.485]) stripe([uv(x, 1.37), uv(x, h - 1.37)])
    stripe([uv(5.485, h / 2), uv(w - 5.485, h / 2)])
    for (const x of [0, w]) stripe([uv(x, h / 2), uv(x === 0 ? 0.22 : w - 0.22, h / 2)])
    // Net shadow and short post shadows stay on the court, not on the ball.
    shape(
      ctx,
      [uv(w / 2, -0.91), uv(w / 2 + 0.4, -0.78), uv(w / 2 + 0.4, h + 1.04), uv(w / 2, h + 0.91)],
      '#001e394d'
    )
  } else {
    if (b.playback) parquet(ctx, b)
    else {
      ctx.save()
      ctx.beginPath()
      for (const [i, p] of court.entries()) i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)
      ctx.clip()
      const step = h / 60
      for (let i = 0; i < 60; i++) {
        const y = i * step
        shape(ctx, [uv(0, y), uv(w, y)], null, '#64361124', Math.max(0.45, scale * 0.012))
        for (let j = -1; j <= 6; j++) {
          const x = 4.15 * j + (i % 3) * 1.39
          const f = Math.sin((i + 2) * (j + 21))
          if (Math.abs(f) > 0.38) shape(ctx, rect(x, y, x + 4.12, y + step), f > 0 ? '#fffbdd17' : '#87430b0e')
        }
      }
      ctx.restore()
    }
    markings ??= basketballLines(w, h)
    const place = (p) => project(p)
    stripe(markings.middle.map(place))
    edge(markings.circle.map(place), b.playback ? '#a34b1942' : '#9f552a32')
    for (const side of markings.ends) {
      edge(side.key.map(place), b.playback ? '#274776ed' : '#18627177')
      for (const line of side.lines) stripe(line.map(place))
      if (b.playback) {
        for (const dash of side.dashes) stripe(dash.map(place))
      } else {
        ctx.setLineDash([scale * 0.28, scale * 0.2])
        stripe(side.inner.map(place))
        ctx.setLineDash([])
      }
      for (const tick of side.ticks) stripe(tick.map(place))
    }
  }
  edge(court)
  if (stripes) {
    ctx.beginPath()
    for (const points of stripes) {
      ctx.moveTo(points[0].x, points[0].y)
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    }
    // The smallest thumbnail samples a 684px backing store at about 6:1.
    // A soft shoulder keeps oblique lines visible between sample centres.
    if (b.width / 108 > lw) {
      ctx.strokeStyle = tennis ? '#e8fbff70' : '#fffaf05c'
      ctx.lineWidth = b.width / 108
      ctx.stroke()
    }
    ctx.strokeStyle = light
    ctx.lineWidth = lw
    ctx.stroke()
    return
  }
  const sheen = ctx.createRadialGradient(
    b.width * 0.45,
    b.height * 0.46,
    b.height * 0.15,
    b.width * 0.47,
    b.height * 0.5,
    b.width * 0.7
  )
  sheen.addColorStop(0, '#fafff705')
  sheen.addColorStop(0.6, '#111e3405')
  sheen.addColorStop(1, '#06142461')
  ctx.fillStyle = sheen
  ctx.fillRect(0, 0, b.width, b.height)
}

const grounds = new WeakMap()
// Cache exactly the last projection per canvas, without retaining the frame or camera history.
const floorKeys = [
  'sport',
  'mode',
  'isNear',
  'real',
  'playback',
  'width',
  'height',
  'scale',
  'bearing',
  'elevation',
  'ox',
  'oy'
]
export function arenaFloor(canvas, b, ctx) {
  if (!canvas.ownerDocument) {
    if (!b.playback) return surface(ctx, b)
    ctx.save()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'butt'
    surface(ctx, b)
    ctx.restore()
    return
  }
  let stored = grounds.get(canvas)
  if (!stored) {
    stored = { node: canvas.ownerDocument.createElement('canvas') }
    grounds.set(canvas, stored)
  }
  if (stored.x !== b.at.x || stored.y !== b.at.y || floorKeys.some((key) => stored[key] !== b[key])) {
    const { node } = stored
    if (node.width !== b.width) node.width = b.width
    if (node.height !== b.height) node.height = b.height
    const bg = node.getContext('2d')
    bg.lineJoin = 'round'
    surface(bg, b)
    stored.x = b.at.x
    stored.y = b.at.y
    for (const key of floorKeys) stored[key] = b[key]
  }
  ctx.drawImage(stored.node, 0, 0)
}

function hoop(c, b, side) {
  const pt = (x, y, h) => b.project({ x: side === 1 ? x : b.w - x, y: b.h / 2 + y }, h)
  const k = pt(1, 0, 0).k
  const line = (pts, col, size) => shape(c, pts, null, col, Math.max(1, k * size))
  const outline = (x, y, z, w, h) => [
    pt(x, y - w / 2, z),
    pt(x, y + w / 2, z),
    pt(x, y + w / 2, z + h),
    pt(x, y - w / 2, z + h)
  ]
  const support = [pt(-2, 0, 0.18), pt(-1.74, 0, 2.84), pt(-0.72, 0, 3.32), pt(1.2, 0, 3.32)]
  line([pt(-2.55, 0, 0), pt(-1.49, 0, 0)], '#052736b8', 1.05)
  line([pt(-2.55, 0, 0.24), pt(-1.49, 0, 0.24)], '#034357', 0.82)
  line(support, ink, 0.32)
  line(support, '#86b2c4', 0.22)
  line([pt(-1.93, 0, 0.37), pt(-1.8, 0, 1.89)], '#083650', 0.52)
  line([pt(-1.9, 0, 0.51), pt(-1.81, 0, 1.8)], '#1a5a74', 0.34)
  line([pt(-1.66, 0, 1.9), pt(0.48, 0, 3.33)], ink, 0.116)
  const glass = outline(1.2, 0, 2.9, 1.8, 1.05)
  shape(c, glass, '#ceebf187', '#143849', Math.max(1, k * 0.114))
  shape(c, glass, null, '#f3fafa', k * 0.055, true)
  shape(c, outline(1.2, 0, 3.057, 0.59, 0.45), null, '#fefefe', k * 0.052, true)
  // The playback ball has a minimum screen radius. Leave a visible
  // lip on both sides even in the small view, keeping the centre fixed.
  const lip = b.playback ? Math.max(0.43, b.width * 0.018 / k, 4.5 / k) : 0.245
  const rim = (a, z = 3.05, r = lip) => pt(1.575 + r * Math.cos(a), r * Math.sin(a), z)
  line([pt(1.2, 0, 3.05), pt(1.39, 0, 3.05)], '#ca451b', 0.063)
  for (let i = 0; i < 10; i++) {
    const a = (i * tau) / 10
    for (const s of [-1, 1]) line([rim(a), rim(a + s * 0.93, 2.65, 0.167)], '#fffcf4b3', 0.016)
  }
  const ring = sequence(28, (t) => rim(tau * t))
  if (b.playback) shape(c, ring, null, '#fff4dd', Math.max(2.5, k * 0.19))
  line(ring, '#8d3219', b.playback ? 0.138 : 0.094)
  line(ring, '#ff762c', b.playback ? 0.087 : 0.055)
}
function net(c, b) {
  const pt = (y, z) => b.project({ x: b.w / 2, y }, z)
  const k = b.scale
  const low = -0.91,
    high = b.h + 0.91
  const end = (y) => 0.914 + 0.156 * ((y - b.h / 2) / (b.h / 2 + 0.91)) ** 2
  const top = sequence(44, (t) => {
    const y = low + (high - low) * t
    return pt(y, end(y))
  })
  shape(c, [pt(low, 0), ...top, pt(high, 0)], '#081c335e')
  for (let y = low; y <= high; y += 0.12)
    shape(c, [pt(y, 0), pt(y, end(y))], null, '#07162096', Math.max(0.7, k * 0.012))
  for (let z = 0.12; z < 0.94; z += 0.14)
    shape(c, [pt(low, z), pt(high, z)], null, '#0716209c', Math.max(0.7, k * 0.011))
  shape(c, top, null, '#102e40', b.playback ? Math.max(1.8, k * 0.15, b.width * 0.005) : k * 0.102)
  shape(c, top, null, light, b.playback ? Math.max(1, k * 0.08, b.width * 0.003) : k * 0.065)
  shape(c, [pt(b.h / 2, 0), pt(b.h / 2, 0.914)], null, '#f8f8f0c9', k * 0.053)
  for (const y of [low, high]) {
    const pole = [pt(y, 0), pt(y, 1.13)]
    shape(c, pole, null, ink, k * 0.149)
    shape(c, pole, null, '#558492', k * 0.075)
    oval(c, pole[1], k * 0.075, k * 0.053, light)
  }
}

function ring(c, b, p, r, fill, stroke, lw) {
  const pts = sequence(32, (t) => b.place({ x: p.x + r * Math.cos(t * tau), y: p.y + r * Math.sin(t * tau) }))
  shape(c, pts, fill, stroke, lw)
}
// A highlight belongs to the projected feet. Estimated positions have a
// broken outline and no measured contact or possession indicator.
function ground(c, b, p, focus, contact, handler) {
  const q = b.place(p),
    k = q.k
  const [dark, bright, pale] = uniform[p.side] || uniform['?']
  c.save()
  c.globalAlpha = p.opacity ?? 1
  if (!p.outside) {
    if (!b.real) {
      const shadow = b.place({ x: p.x + 0.53, y: p.y + 0.33 })
      oval(c, mid(q, shadow), k * 0.64, k * 0.14, '#06233636', null, 1, Math.atan2(shadow.y - q.y, shadow.x - q.x))
    }
    oval(c, q, k * 0.32, k * 0.108, '#10273677')
  }
  if (p.estimated) {
    c.setLineDash([k * 0.185, k * 0.13])
    ring(c, b, p, 0.48, null, p.outside ? pale : dark, k * 0.065)
  } else {
    const selected = p.id === focus
    if (b.playback && !b.real && !selected && p.id !== contact && p.id !== handler)
      ring(c, b, p, 0.41, '#ffffff29', bright, k * 0.067)
    if (selected || !b.playback) {
      ring(
        c,
        b,
        p,
        selected ? 0.62 : 0.38,
        selected ? '#ffffff44' : '#ffffff21',
        selected ? ink : bright,
        k * 0.098
      )
      ring(c, b, p, selected ? 0.62 : 0.38, null, light, k * 0.034)
    }
    if (p.id === contact || p.id === handler) {
      ring(c, b, p, 0.76, null, ink, k * 0.116)
      ring(c, b, p, 0.76, null, p.id === contact ? '#79edff' : '#ffe47b', k * 0.073)
    }
  }
  c.restore()
}

// Integrate on the observation clock. Memoize only completed observations,
// never a rendered pose, so seeking and changing cameras take the same turns.
const runningTurns = new WeakMap()
const standingTurns = new WeakMap()
const turnWindowSeconds = 4
function advance(turn, t) {
  return turn.angle + turn.rate * Math.min(t - turn.t, turn.duration)
}

// An observed chest pass draws the gaze of nearby teammates. No receiver
// lookup or catch pose is needed to follow the current ball.
function passTurn(frames, view, player, display, scale, angle) {
  const { frame, time } = view
  if (!display?.staged || display.trailStart == null || frame.rims?.length || frame.contact || frame.untouched)
    return 0
  const x = display.x - player.x,
    y = display.y - player.y
  const distance = Math.hypot(x, y)
  const near = clamp((3.1 - distance) / 1.8, 0, 1) * Math.min(1, distance / 0.5)
  const age = clamp((time - display.trailStart - 0.1) / 0.24, 0, 1)
  if (!near || !age) return 0
  for (let i = view.index; i >= 0; i--) {
    const f = frames[i]
    if (f.t > time) continue
    if (f.t < display.trailStart - 0.1 || f.scene !== frame.scene || f.status !== 'play' || f.untouched) break
    if (!f.contact) continue
    const passer = one(f, f.contact.id)
    if (
      f.contact.evidence !== 'wrist' ||
      !located(passer) ||
      passer.estimated ||
      passer.corrected ||
      passer.unstable ||
      passer.outside ||
      passer.side === '?' ||
      passer.id === player.id ||
      passer.side !== player.side
    )
      break
    // The authored pass rises 0.45 m above chest height. Ease out near
    // the apex so a high ball crossing overhead cannot spin a bystander.
    const low = clamp(1 - ((display.z - 1.39 * scale) / 0.45) ** 2, 0, 1)
    // Follow a ball in front. Limit the turn to a quarter turn to either
    // side and ease it back to zero when the ball passes behind the player.
    const delta = Math.atan2(y, x) - angle
    const across = Math.sin(delta),
      ahead = Math.cos(delta)
    const turn = ahead >= 0 ? Math.atan2(across, ahead) : (across * Math.PI) / 2
    return near * age * low * turn
  }
  return 0
}

export function basketballHeading(frames, view, player, b, still = false, display) {
  const { time } = view
  const index = frames[view.index]?.t > time ? view.index - 1 : view.index
  const current = frames[index]
  if (!current || current.t > time || current.status !== 'play' || current.scene !== view.frame.scene) return
  // A floor-only proximity label does not fix the hands to a 3D ball.
  const floor =
    !display && !current.ball?.aerial && current.ball?.z == null && current.contact?.evidence === 'proximity'
  if (!floor && (view.frame.control === player.id || view.frame.contact?.id === player.id)) return
  // Reduced motion leaves the feet planted. Follow gaze alone so the
  // neutral stance also matches the one used at a hand contact.
  const headings = still ? standingTurns : runningTurns
  // Fixed time windows keep a cold seek independent of recording length.
  // Warm each window with the previous four seconds, even on continuous play,
  // so a direct seek and a replay start from exactly the same observations.
  const block = Math.floor(current.t / turnWindowSeconds)
  if (headings.get(frames)?.block !== block) headings.set(frames, { block, turns: new WeakMap() })
  const cache = headings.get(frames).turns
  const pending = []
  let turn
  for (let i = index; i >= 0; i--) {
    const f = frames[i]
    if (f.t < (block - 1) * turnWindowSeconds || (i < index && !connected(f, frames[i + 1]))) break
    const p = one(f, player.id)
    if (!p && pending.length && pending.at(-1).f.t - f.t <= 0.1) continue
    if (!located(p) || p.outside || p.estimated || p.side !== player.side) break
    turn = cache.get(f)?.get(p.id)
    if (turn) break
    pending.push({ f, p, i })
  }
  while (pending.length) {
    const { f, p, i } = pending.pop()
    let start = p,
      since = f.t
    for (let j = i - 1; !still && j >= 0 && f.t - since < 0.28; j--) {
      if (!connected(frames[j], frames[j + 1])) break
      const q = one(frames[j], p.id)
      if (!q && since - frames[j].t <= 0.1) continue
      if (!located(q) || q.outside || q.estimated || q.side !== p.side) break
      start = q
      since = frames[j].t
    }
    // A floor ray cannot supply the ball's position in the air. Use an
    // observed contact if present, otherwise fall back to the team direction.
    const ball = f.ball?.ray ? one(f, f.contact?.id) : f.ball
    const { x, y, look } = direction(p, b, f, ball, start, f.t - since)
    const angle = turn ? advance(turn, f.t) : look
    const target = x || y ? Math.atan2(y, x) : angle
    const delta = Math.atan2(Math.sin(target - angle), Math.cos(target - angle))
    // Opposing gaze and movement cancel near a shuffle. Ease through that
    // ambiguity. Limit the pivot to 540 degrees/s, halved for reduced motion.
    const maxRate = (still ? 0.75 : 1.5) * tau
    const duration = Math.max(0.1 / Math.max(0.25, Math.hypot(x, y)), Math.abs(delta) / maxRate)
    turn = { angle, rate: delta / duration, duration, t: f.t, start, since }
    if (!cache.has(f)) cache.set(f, new Map())
    cache.get(f).set(p.id, turn)
  }
  if (!turn) return
  let angle = advance(turn, time)
  const { frame } = view
  // Open towards a loose ball without normalizing a cancelling vector.
  // Read the same earlier sample even when paused with trails disabled.
  if (frame.t <= time && !frame.control && !frame.ball?.estimated && located(frame.ball)) {
    const distance = Math.hypot(frame.ball.x - player.x, frame.ball.y - player.y)
    const close = clamp((2.4 - distance) / 1.6, 0, 1)
    if (close) {
      const { x, y } = direction(player, b, frame, frame.ball, turn.start, still ? 0 : time - turn.since)
      angle += 0.55 * close * (y * Math.cos(angle) - x * Math.sin(angle))
    }
  }
  return angle + passTurn(frames, view, player, display, basketballScale(!b.real), angle)
}

// The stride and racket stance are illustrative. They follow continuous
// court movement, never supplying hit, pass or scoring evidence.
function direction(p, b, frame, ball, origin, dt) {
  const otherEnd = p.x < b.w / 2 ? 1 : -1
  const facing =
    b.sport === 'tennis'
      ? otherEnd
      : p.side === '?'
        ? otherEnd
        : (frame.attack || otherEnd) * (p.side === 'B' ? -1 : 1)
  const vx = dt > 0.045 ? (p.x - origin.x) / dt : 0,
    vy = dt > 0.045 ? (p.y - origin.y) / dt : 0
  const speed = Math.hypot(vx, vy)
  const move = clamp((speed - 0.24) / 4.4, 0, 1)
  const dx = located(ball) ? ball.x - p.x : facing * 3
  const dy = located(ball) ? ball.y - p.y : b.h * 0.5 - p.y
  const look = b.sport === 'tennis' ? Math.atan2(dy * 0.5, facing * 6) : Math.atan2(dy, dx + facing * 1.28)
  const priority = b.playback && b.sport === 'tennis' ? move * 0.3 : Math.min(1, move * 1.9)
  const x = Math.cos(look) * (1 - priority) + (priority * vx) / Math.max(speed, 0.15)
  const y = Math.sin(look) * (1 - priority) + (priority * vy) / Math.max(speed, 0.15)
  return { x, y, look, speed, vx, vy, move }
}

const strideHz = 1.83

function stride(p, b, frame, path, time) {
  const origin = path.find((q) => q.t >= time - 0.31)
  const { x, y, look, speed, vx, vy, move } = direction(p, b, frame, frame.ball, origin, time - origin?.t)
  const angle = Math.hypot(x, y) > 0.15 ? Math.atan2(y, x) : look
  let seed = 0
  for (const digit of p.id) seed = (seed * 31 + digit.charCodeAt(0)) % 997
  const phase = time * strideHz * tau + seed
  return {
    vx: vx / Math.max(speed, 0.15),
    vy: vy / Math.max(speed, 0.15),
    lateral: (vx * Math.sin(angle) - vy * Math.cos(angle)) / Math.max(speed, 0.15),
    move,
    wave: Math.sin(phase),
    lift: Math.cos(phase),
    dx: Math.cos(angle),
    dy: Math.sin(angle),
    seed
  }
}

// Sample a fixed interval of the visible trail. Interpolate its start so a
// sample leaving the window doesn't snap the shoe back during a turn.
function runningStep(path, time, dx, dy, scale, wave, width, tennis) {
  const span = 0.25 / strideHz
  const end = path.at(-1)
  let i = path.length - 2
  while (i > 0 && path[i].t > time - span) i--
  const a = path[i]
  const b = path[i + 1]
  const u = time - span > a.t ? (time - span - a.t) / (b.t - a.t) : 0
  const vx = (end.x - a.x - u * (b.x - a.x)) / span
  const vy = (end.y - a.y - u * (b.y - a.y)) / span
  const speed = Math.hypot(vx, vy)
  const active = clamp((speed - 0.24) / 0.7, 0, 1)
  // Near mid-stance the derivative of sin(phase) cancels court velocity.
  // Flatten the speed through the plant, limiting reach at a full sprint.
  const length = active / Math.max(scale * strideHz * tau, speed / 0.44)
  const forward = (vx * dx + vy * dy) * length
  const side = clamp((vx * dy - vy * dx) * length, -0.225, 0.225)
  // Keep the wide tennis shuffle. During a defensive pivot, shorten the
  // inside step so turning the torso doesn't also widen both feet.
  const move = clamp((speed - 0.24) / 4.4, 0, 1)
  const narrow = tennis ? 0 : Math.min(1, move * 3) * Math.max(0, width - 0.21)
  const limit = width - narrow - 0.105
  const reach = wave * (1 + 0.2 * wave * wave)
  return {
    travel: forward * reach,
    spread: tennis ? side * wave + Math.max(0, Math.abs(side) - limit) : clamp(side, -limit, limit) * wave - narrow,
    lift: move * (1 - 1.4 * Math.abs(side))
  }
}

const ramp = (x) => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}

// Require two successive forward displacements. The smoothed drawing trail
// can bridge gaps and jitter, so use only raw observations to qualify a run.
export function courtRun(frames, view, p, dx, dy) {
  const last = frames[view.index]
  if (
    !observed(p) ||
    p.obscured ||
    view.decision ||
    view.frame.status !== 'play' ||
    last?.status !== 'play' ||
    last.scene !== view.frame.scene ||
    last.t > view.time ||
    view.time - last.t > 0.18
  )
    return
  const end = one(last, p.id)
  if (!observed(end) || end.obscured || end.side !== p.side) return
  let start = end,
    since = last.t,
    middle,
    distance = 0
  for (let i = view.index - 1; i >= 0 && last.t - since < 0.28; --i) {
    const f = frames[i]
    const dt = since - f.t
    if (!connected(f, frames[i + 1]) || dt > 0.21) break
    const q = one(f, p.id)
    if (!observed(q) || q.obscured || q.side !== p.side) break
    const step = Math.hypot(start.x - q.x, start.y - q.y)
    if (step > 10 * dt + 0.06) return
    distance += step
    start = q
    since = f.t
    if (!middle && last.t - since >= 0.09) middle = { q, t: since }
  }
  const span = last.t - since
  if (!middle || middle.t - since < 0.065 || span < 0.16) return
  const x = end.x - start.x,
    y = end.y - start.y
  const length = Math.hypot(x, y)
  const speed = length / span
  if (speed < 1.35 || speed > 8.8) return
  const along = (a, b, dt) => ((b.x - a.x) * x + (b.y - a.y) * y) / (dt * length)
  const sustained = Math.min(along(start, middle.q, middle.t - since), along(middle.q, end, last.t - middle.t))
  // Speed, straightness, persistence and body alignment fade independently.
  const weight =
    ramp((span - 0.16) / 0.12) *
    ramp((speed - 1.35) / 1.2) *
    ramp((8.8 - speed) / 1.2) *
    ramp((length / distance - 0.72) / 0.2) *
    ramp((sustained / speed - 0.3) / 0.45) *
    ramp(((x * dx + y * dy) / length - 0.68) / 0.25) *
    ramp((0.18 - (view.time - last.t)) / 0.07)
  if (weight > 0) return { weight, speed }
}

// Both loops pass the left foot through recovery about 1/16 cycle in.
// The existing step supplies phase and stride length so changing clips
// never restarts a step or displaces a planted shoe.
function runningLegs(gait, wave, lift, scale, strength) {
  const cycle = (1 + 1 / 16 + Math.atan2(wave, lift) / tau) % 1
  const fast = ramp((gait.speed - 3.2) / 1.6)
  const sample = (key, out, weight) => sampleMotion(key, cycle * motionInfo(key).period, { out, weight })
  const data = fast === 1 ? sample('la_lauf') : sample('la_traben')
  if (fast > 0 && fast < 1) sample('la_lauf', data, fast)
  const stride = Math.min(1, gait.speed / (scale * strideHz * tau * 0.36))
  const amount = gait.weight * strength
  return (side, part, x, y, z) => {
    const i = joint[side + part] * 3
    const ankle = part === 'Foot' || part === 'ToeBase'
    const hip = part === 'UpLeg'
    const swing = Math.max(0, side === 'Left' ? lift : -lift)
    const w = amount * (ankle ? swing : hip ? 0.48 : 0.8)
    const reach = (data[i + 2] + (ankle ? 0.15 : 0)) * stride
    // Keep the recovery foot inside the rig's toe and ankle height range.
    const high = ankle ? z + (clamp(data[i + 1], 0.069, 0.398) - z) * stride : data[i + 1]
    return {
      x: x + (data[i] - x) * w * 0.22,
      y: y + (reach - y) * w * (ankle ? 0.48 : 1),
      z: z + (high - z) * w
    }
  }
}

function portrait(c, head, r, skin, seed, facing, front, tennis, pale, mini) {
  const hair = ['#382523', '#182236', '#653b26', '#30232a'][seed % 4]
  const point = (x, y) => ({ x: head.x + r * x, y: head.y + r * y })
  const line = (a, d, col, w) => shape(c, [point(...a), point(...d)], null, col, r * w)
  const shade = gradient(c, point(-0.7, -0.86), point(0.6, 1), '#ffdbb0', skin, skin, '#85432e')
  oval(c, head, r, r * 1.04, shade, ink, r * 0.098)
  if (front > -0.5) {
    for (const side of [-1, 1]) {
      const x = facing * 0.58 + side * 0.34 * (1 - Math.abs(facing) * 0.37)
      if (Math.abs(x) > 0.84 || (front < -0.12 && side * facing > 0)) continue
      oval(c, point(x, 0.26), r * 0.13, r * 0.19, ink)
      if (r > 5) oval(c, point(x - 0.032, 0.18), r * 0.049, r * 0.059, light)
      if (mini) oval(c, point(x - side * 0.065, 0.46), r * 0.125, r * 0.064, '#f5816ccc')
    }
    if (r > 5) line([facing * 0.64 - 0.08, 0.54], [facing * 0.64 + 0.07, 0.51], '#763f34', 0.06)
  }
  const back = clamp(-front * 1.55, 0, 1)
  oval(c, point(-facing * 0.05, -0.58 + back * 0.4), r * 1.055, r * (0.6 + 0.42 * back), hair, ink, r * 0.066)
  if (mini && seed % 3 === 0) {
    for (const side of [-1, 0, 1])
      oval(c, point(0.55 * side, -0.87 + 0.14 * Math.abs(side)), r * 0.49, r * 0.39, hair)
  }
  if (front > -0.65) {
    for (const side of [-1, 1]) {
      if (side * facing > 0.45) continue
      oval(c, point(side * 0.85, -0.09), r * 0.178, r * 0.38, hair)
      oval(c, point(side * 0.93, 0.26), r * 0.164, r * 0.195, skin)
    }
  }
  if (tennis || seed % 4 === 1) {
    line([-0.94, -0.27], [0.94, -0.27], pale, 0.22)
    if (tennis) oval(c, point(0.68 * facing, -0.19), r * 0.83, r * 0.115, light)
  } else if (mini) oval(c, point(-0.36, -0.84), r * 0.28, r * 0.084, '#ffffff35', null, 1, -0.22)
}

// Local x points to the player's left (dy, -dx). The existing racket and
// shooting hand are on that side, so mirror the right-handed source once.
// Blend in metres before projection, including the joints used for shadows.
function capture(pose, mini) {
  const { key, seconds, weight } = pose.motion
  const data = sampleMotion(key, seconds, { mirror: true })
  const jump = pose.jump || 0
  const mix = (name, x, y, z, strength = 1) => {
    const i = joint[name] * 3
    const w = weight * strength
    const head = name === 'Head' ? (mini ? 0.21 : 0.1) : 0
    return {
      x: x + (data[i] - x) * w,
      y: y + (data[i + 2] - y) * w,
      z: z + (data[i + 1] + head - jump - z) * w
    }
  }
  return mix
}

const localPoint = (x, y, z) => ({ x, y, z })

function capturedArm(mix, pos, arm, side, pose, tennis) {
  const active = side === 'Left'
  const lock = tennis
    ? Math.max(active ? pose.target?.weight || 0 : pose.hold || 0, pose.side < 0 ? pose.swing : 0)
    : pose.grip
      ? 1
      : pose.gather || pose.follow || 0
  // Keep the same grip for two-handed backhands and for the serve toss.
  const { hand, elbow } = arm
  const wrist = mix(side + 'Hand', hand.x, hand.y, hand.z, (1 - lock) * 0.88)
  const bend = mix(side + 'ForeArm', elbow.x, elbow.y, elbow.z, 0.87 - 0.39 * lock)
  const target = active && pose.measured
  if (target && !tennis) {
    wrist.x = target.x
    wrist.y = target.y - 0.055
    wrist.z = target.z - 0.105
    arm.fingers = target
  }
  const result = { elbow: pos(bend.x, bend.y, bend.z), hand: pos(wrist.x, wrist.y, wrist.z) }
  // Translate every point of the rigid racket with the grip. The string
  // centre remains on the supplied target at impact.
  for (const key of ['shaft', 'centre', 'tip', 'fingers']) {
    const point = arm[key]
    if (!point) continue
    result[key] =
      point === target
        ? pos(point.x, point.y, point.z)
        : pos(wrist.x + point.x - hand.x, wrist.y + point.y - hand.y, wrist.z + point.z - hand.z)
  }
  return result
}

function playerRig(b, p, view, path, history, still, display) {
  const { frame, time } = view
  const mini = b.playback && !b.real
  const tennis = b.sport === 'tennis'
  const strideNow = stride(p, b, frame, path, time)
  const { move, seed, lateral } = strideNow
  const quiet = b.playback && tennis && still
  const wave = quiet ? 0 : strideNow.wave
  const lift = quiet ? 0 : strideNow.lift
  let { dx, dy } = strideNow
  const action = b.playback || b.deskMotion ? courtPose(history, view, p, move, still, display, mini) : {}
  const pose = b.playback || action.motion ? action : {}
  const mix = pose.motion && capture(pose, mini)
  // The ball and hands share the same local units in both views.
  const scale = tennis ? tennisScale(mini) : basketballScale(mini)
  const grip = (b.playback || mix) && display?.grip
  if (pose.pass) {
    dx = 1
    dy = 0
  } else if (grip?.id === p.id) {
    dx = Math.cos(grip.angle)
    dy = Math.sin(grip.angle)
    pose.grip = {
      ...grip,
      reach: Math.min(0.77, Math.hypot(display.x - p.x, display.y - p.y) / scale),
      z: display.z / scale - (pose.jump || 0)
    }
  } else if (pose.aim !== undefined) {
    const angle = Math.atan2(dy, dx)
    const turn = pose.aim - angle
    const aim = angle + Math.atan2(Math.sin(turn), Math.cos(turn)) * pose.extend
    dx = Math.cos(aim)
    dy = Math.sin(aim)
  } else if (pose.extend && (mix || (frame.attack && p.side !== '?'))) {
    // With no attack direction, face the near basket only for an observed shot.
    const end =
      frame.attack && p.side !== '?' ? (p.side === 'A' ? frame.attack : -frame.attack) : Math.sign(p.x - b.w / 2)
    const target = end > 0 ? b.w - 1.575 : 1.575
    const aim = Math.atan2(b.h / 2 - p.y, target - p.x)
    dx = Math.cos(aim)
    dy = Math.sin(aim)
  } else if (!tennis && display && !p.estimated && !frame.untouched && !frame.ball.estimated && !view.decision) {
    const handler = one(frame, frame.control)
    const x = display.x - p.x,
      y = display.y - p.y
    if (handler === p && frame.contact?.id === p.id && !display.staged) {
      // Reach only from established control, never move a measured ball
      // to the hand. A low bounce leaves space below the palm.
      const across = (x * dy - y * dx) / scale
      const forward = (x * dx + y * dy) / scale
      if (forward >= -0.24 && Math.hypot(x, y) < 1.15) {
        pose.reach = {
          side: across > 0 ? 1 : -1,
          across: clamp(across, -0.74, 0.74),
          forward: clamp(forward, 0.08, 0.68),
          up: clamp(display.z / scale + 0.12, 0.8, 1.94)
        }
        delete pose.press
      }
    } else if (handler && !handler.estimated && handler.side !== '?' && p.side !== '?' && handler.side !== p.side) {
      pose.guard = clamp((4.5 - Math.hypot(x, y)) / 2.5, 0, 1) * (1 - move)
    }
  }
  let shuffle = 0,
    forward = move
  if (b.playback && !tennis && !view.decision && !p.estimated && grip?.id !== p.id && pose.extend === undefined) {
    let angle = basketballHeading(history.frames, view, p, b, still, display)
    if (angle !== undefined) {
      if (pose.pass) angle = Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - pose.pass)
      dx = Math.cos(angle)
      dy = Math.sin(angle)
      // Resolve the step in body axes. Keep a narrow gap between the shoes
      // at full lateral speed, and reverse the step when backing up.
      shuffle = 0.6 * move * (strideNow.vx * dy - strideNow.vy * dx)
      forward = move * (strideNow.vx * dx + strideNow.vy * dy)
    }
  }
  const weight = tennis && pose.side ? pose.swing : 0
  const drive = pose.drive || 0
  // Keep the plant through impact while the racket starts its follow-through.
  const stance = pose.drive === undefined ? weight * (1 - 0.8 * (pose.finish || 0)) : weight
  const split = pose.split || 0
  const slide = b.playback && tennis ? lateral * move * (1 - weight) : shuffle
  if (slide) pose.slide = slide
  // The drill's foot marker doubles as the contact spot. Plant the lead
  // foot there and open the stance behind it, without changing the track.
  let across = 0,
    back = 0
  if (tennis && pose.side && display?.actor === p.id) {
    across = pose.side * (pose.serve ? 0.31 : pose.poach ? 0.68 : 0.56) * stance
    back = (pose.serve ? 0.29 : pose.volley ? 0.68 : 0.54) * stance
    if (pose.hold) {
      across += (-0.12 - across) * pose.hold
      back += (0.49 - back) * pose.hold
      pose.palm = { x: across, y: back, z: Math.min(2.02, display.z / scale - 0.055) }
    }
    const x = (display.x - p.x) / scale,
      y = (display.y - p.y) / scale
    // Follow the first fraction of the outgoing frame, then let go.
    const reach = pose.contact ? clamp((0.55 - Math.hypot(x, y)) / 0.26, 0, 1) * (pose.release ?? 1) : 0
    pose.target = {
      x: across + reach * (x * dy - y * dx),
      y: back + reach * (x * dx + y * dy),
      z: display.z / scale - pose.jump,
      weight: Math.max(reach, weight * pose.strike * (1 - pose.finish))
    }
  }
  // Only constrain a reachable measured contact. A floor-ray intersection
  // or a ball that has already left the player is never a wrist target.
  const ball = frame.ball
  if (
    mix &&
    !pose.ready &&
    !display?.staged &&
    !display?.actor &&
    frame.contact?.id === p.id &&
    !frame.untouched &&
    observed(ball) &&
    !ball.imageEstimated &&
    !ball.obscured
  ) {
    const height = ball.aerial ? ball.z : b.playback ? display?.z : undefined
    const x = (ball.x - p.x) / scale,
      y = (ball.y - p.y) / scale
    const target = { x: x * dy - y * dx, y: x * dx + y * dy, z: height / scale - (pose.jump || 0), weight: 1 }
    if (target.y >= -0.28 && target.z >= 0.5 && target.z <= 2.85) {
      if (tennis && Math.hypot(x, y, target.z - 1.42) < 1.42) pose.target = target
      if (!tennis && Math.hypot(x, y, target.z - 1.48) < 1.05) pose.measured = target
    }
  }
  const pos = (x, y, z, ax = dx, ay = dy) => {
    x -= across
    y -= back
    const floor = { x: p.x + scale * (x * ay + y * ax), y: p.y + scale * (-x * ax + y * ay) }
    const height = (z + (pose.jump || 0)) * scale
    const joint = b.project(floor, height)
    if (b.real) joint.shadow = b.place({ x: floor.x + 0.68 * height, y: floor.y + 0.42 * height })
    return joint
  }
  const bone = (name, x, y, z, ax, ay) => {
    if (!mix) return pos(x, y, z, ax, ay)
    // Leave some of the wider miniature stance and enlarged proportions.
    const point = mix(name, x, y, z, 0.78)
    return pos(point.x, point.y, point.z, ax, ay)
  }
  const bend = pose.bend || 0
  const lean =
    0.08 +
    Math.max(0, forward) * 0.162 +
    (b.playback && tennis ? 0.095 : 0) -
    (pose.extend || 0) * 0.08 +
    bend * 0.5 +
    drive * (pose.serve ? -0.12 : pose.volley ? 0.16 : 0.075)
  const sway =
    move * 0.047 * wave + slide * 0.12 + (pose.side || 0) * (weight * 0.085 + drive * (pose.poach ? 0.18 : 0.075))
  const guard = pose.guard || 0
  const bounce =
    0.038 * move * (1 - 2 * wave * wave) -
    (b.playback && tennis ? 0.105 : guard * 0.1) +
    weight * (pose.serve ? 0.22 * pose.strike - 0.11 : 0.13 * (pose.finish ?? 0) - 0.055) -
    split * 0.045 -
    bend
  const stanceWidth = b.playback && tennis ? 0.12 : guard * 0.135
  const mobile = b.playback && !still && !view.decision
  const width = 0.206 + stanceWidth + (mini ? 0.05 : 0) - 0.068 * move
  let ax = dx,
    ay = dy
  if (mobile && tennis && weight < 1) {
    // Face the opposite court between strokes. A change of gaze when
    // the ball is reacquired should not turn a planted foot.
    const target = Math.atan2((b.h / 2 - p.y) * 0.5, p.x < b.w / 2 ? 6 : -6)
    const x = Math.cos(target) * (1 - weight) + dx * weight
    const y = Math.sin(target) * (1 - weight) + dy * weight
    const length = Math.hypot(x, y)
    ax = x / length
    ay = y / length
  }
  const moving = (b.playback || b.deskMotion) && !still && !view.decision && path.length > 1
  // Also require the visible stride to be moving forward after stabilization.
  const forwardSpeed = move * (strideNow.vx * ax + strideNow.vy * ay)
  const strength =
    ramp((forwardSpeed - 0.12) / 0.22) *
    (1 - (pose.motion?.weight || 0)) *
    (1 - weight) *
    (1 - split) *
    (1 - (pose.extend || 0))
  // The desk can turn a tennis player's gaze all the way into a shuffle.
  // Qualify those steps against the net, as on the watch court.
  const deskTennis = tennis && b.deskMotion
  const gait =
    moving &&
    strength > 0 &&
    courtRun(history.frames, view, p, deskTennis ? Math.sign(b.w / 2 - p.x) : ax, deskTennis ? 0 : ay)
  const running = gait && runningLegs(gait, wave, lift, scale, strength)
  const run = (mobile || gait) && path.length > 1 && runningStep(path, time, ax, ay, scale, wave, width, tennis)
  // Watch rigs already use the trail step. Ease the desk's shorter step into
  // that same rhythm as the captured gait gains weight.
  const support = mobile ? 1 : gait ? gait.weight * strength : 0
  const strideBlend = (base, tracked) => base * (1 - support) + tracked * support
  // Blend the moving feet into the authored strike. Keep the upper body
  // on its original rhythm so the hands and racket meet the same ball.
  const plant = (pose.side || 0) * weight * (pose.volley ? 0.79 : 0.55)
  const shuffleStep = run ? strideBlend(slide * wave * 0.18, run.spread * (1 - weight)) : slide * wave * 0.18
  const spread =
    stanceWidth + shuffleStep + (mini ? 0.05 : 0) + 0.14 * split + weight * (pose.serve ? -0.08 : 0.15)
  const legs = [-1, 1]
    .map((sign) => {
      const step = wave * (tennis ? move - Math.abs(slide) : forward) * sign * (1 - weight) + sign * plant
      const leg = run ? strideBlend(step, sign * ((run.travel / 0.505) * (1 - weight) + plant)) : step
      const push = sign === -pose.side ? drive : 0
      // The recovering leg moves in the direction of travel (positive
      // derivative), with the toe trailing the heel just after push-off.
      const free = Math.max(0, -lift * sign) * move
      const swing = run ? strideBlend(free, Math.max(0, lift * sign) * run.lift) : free
      const rise =
        swing * (1 - weight) + (pose.jump || 0) * (sign > 0 ? 0.7 : 0.32) + push * (pose.serve ? 0.56 : 0.24)
      const side = sign > 0 ? 'Left' : 'Right'
      const lower = (part, x, y, z, fx, fy) => {
        if (!running) return bone(side + part, x, y, z, fx, fy)
        const point = running(side, part, x, y, z)
        return bone(side + part, point.x, point.y, point.z, fx, fy)
      }
      const hip = lower('UpLeg', sign * 0.135 + sway, -0.066 * step, 0.894 + bounce)
      const bent = 0.07 + 0.255 * rise
      const knee = lower(
        'Leg',
        sign * (0.174 + spread * 0.6 + bend * 0.29) + sway * 0.71,
        0.116 + 0.273 * leg + bent * 0.4 + bend * 0.88,
        0.48 + bent * 0.51 - bend * 0.32,
        ax,
        ay
      )
      const toeRoll = run ? 0.145 * wave * sign * swing * (1 - weight) * support : 0
      const foot = lower(
        'Foot',
        sign * (0.206 + spread - 0.068 * move),
        leg * 0.505 - 0.12 * rise,
        0.093 + 0.305 * rise,
        ax,
        ay
      )
      const toe = lower(
        'ToeBase',
        sign * (0.223 + spread - 0.068 * move),
        leg * 0.505 + (mini ? 0.245 : 0.155) - 0.12 * rise,
        0.069 + 0.238 * rise + toeRoll,
        ax,
        ay
      )
      const shoulder = bone(
        side + 'Arm',
        0.218 * sign + sway,
        lean + 0.127 * step + sign * weight * ((pose.finish ?? 0) - 0.5) * 0.27,
        1.487 + bounce + sign * drive * (pose.serve ? 0.15 : 0.05)
      )
      const elbow = pos(0.333 * sign + sway, lean - 0.062 - 0.285 * step, 1.2 + bounce + Math.abs(step) * 0.082)
      const hand = pos(0.313 * sign + sway, lean + 0.23 - 0.34 * step, 1.092 + bounce - step * 0.23)
      const sampled = mix && !pose.ready
      let arm =
        (b.playback || sampled) &&
        (tennis ? tennisArm : basketballArm)(sampled ? localPoint : pos, sign, lean, bounce, pose, mini)
      if (sampled && arm) arm = capturedArm(mix, pos, arm, side, pose, tennis)
      return { sign, hip, shoulder, knee, foot, toe, elbow, hand, ...arm }
    })
    .sort((a, d) => a.hip.y - d.hip.y)
  const angle = Math.atan2(dy, dx) - (b.bearing * Math.PI) / 180
  const head = bone('Head', sway, lean + 0.06, (mini ? 1.823 : 1.717) + bounce)
  return { legs, head, angle, seed, mini, tennis, pose, pos, sway, lean, bounce }
}

// Cast the same joints onto the floor before the depth pass. A raised
// foot separates from its shadow, while the selection ring stays fixed.
function castShadow(c, p, { legs, head }) {
  c.save()
  c.globalAlpha = (p.opacity ?? 1) * (p.estimated ? 0.55 : 1)
  const k = head.shadow.k
  const line = (points, w) =>
    shape(
      c,
      points.map((q) => q.shadow),
      null,
      '#09233b37',
      Math.max(0.7, k * w)
    )
  for (const q of legs) {
    line([q.hip, q.knee, q.foot, q.toe], 0.125)
    line([q.shoulder, q.elbow, q.hand], 0.092)
    if (q.tip) line([q.hand, q.tip], 0.055)
  }
  const centre = (key) => mid(legs[0][key].shadow, legs[1][key].shadow)
  shape(c, [centre('hip'), centre('shoulder'), head.shadow], null, '#09233b40', k * 0.31)
  c.restore()
}

function athlete(c, b, p, model) {
  const { legs, head, angle, seed, mini, tennis, pose, pos, sway, lean, bounce } = model
  const foot = b.place(p)
  const k = foot.k
  const [dark, bright, pale] = uniform[p.side] || uniform['?']
  const shorts = b.playback && tennis ? light : dark
  const skin = ['#c38355', '#efb67d', '#995e44', '#e1a36d', '#b5744f'][seed % 5]
  const kit = gradient(
    c,
    { x: foot.x - 0.28 * k, y: foot.y },
    { x: foot.x + 0.29 * k, y: foot.y },
    dark,
    bright,
    bright,
    dark
  )
  const stroke = (a, d, color, w) => shape(c, [a, d], null, color, Math.max(1, k * w))
  c.save()
  c.globalAlpha = (p.opacity ?? 1) * (p.estimated ? 0.79 : 1)
  const bulk = mini ? (tennis ? 1.74 : 1.55) : 1
  for (const q of legs) {
    stroke(q.knee, q.foot, ink, 0.14 * bulk)
    stroke(q.knee, q.foot, skin, 0.111 * bulk)
    stroke(mid(q.knee, q.foot, 0.69), q.foot, light, 0.126 * bulk)
    stroke(q.foot, q.toe, ink, 0.146 * bulk)
    stroke(q.foot, q.toe, q.sign > 0 ? pale : light, 0.102 * bulk)
    if (b.playback) {
      stroke(mid(q.foot, q.toe, 0.13), mid(q.foot, q.toe, 0.48), bright, 0.083 * bulk)
      stroke(
        { ...q.foot, y: q.foot.y + k * 0.057 * bulk },
        { ...q.toe, y: q.toe.y + k * 0.057 * bulk },
        light,
        0.049 * bulk
      )
    }
    stroke(q.hip, q.knee, ink, 0.192 * bulk)
    stroke(q.hip, q.knee, skin, 0.151 * bulk)
    stroke(q.hip, mid(q.hip, q.knee, b.playback && tennis ? 0.42 : 0.61), shorts, 0.217 * bulk)
    stroke(
      mid(q.hip, q.knee, b.playback && tennis ? 0.32 : 0.49),
      mid(q.hip, q.knee, b.playback && tennis ? 0.41 : 0.59),
      bright,
      0.218 * bulk
    )
  }
  const arm = (q) => {
    stroke(q.shoulder, q.elbow, ink, 0.148 * bulk)
    stroke(q.elbow, q.hand, ink, 0.121 * bulk)
    stroke(q.shoulder, q.elbow, skin, 0.119 * bulk)
    stroke(q.elbow, q.hand, skin, 0.094 * bulk)
    stroke(q.shoulder, mid(q.shoulder, q.elbow, tennis ? 0.58 : 0.23), bright, 0.155 * bulk)
    if (b.playback)
      stroke(
        mid(q.shoulder, q.elbow, tennis ? 0.51 : 0.14),
        mid(q.shoulder, q.elbow, tennis ? 0.59 : 0.21),
        pale,
        0.129 * bulk
      )
    const wrist = q.sign > 0 ? pose.drive || (pose.aim !== undefined ? pose.extend : 0) : 0
    stroke(
      mid(q.elbow, q.hand, 0.77 - wrist * 0.08),
      mid(q.elbow, q.hand, 0.86),
      light,
      (0.108 + wrist * 0.035) * bulk
    )
    if (q.fingers) {
      stroke(q.hand, q.fingers, ink, 0.115 * bulk)
      stroke(q.hand, q.fingers, skin, 0.086 * bulk)
    }
    oval(c, q.hand, k * 0.066, k * 0.069, skin)
  }
  arm(legs[0])
  const waist = mid(...legs.map((q) => q.hip))
  const neck = mid(...legs.map((q) => q.shoulder))
  const corners = legs.map((q) => mid(q.shoulder, q.hip, 0.04))
  const jersey = [...corners, legs[1].hip, legs[0].hip]
  stroke(waist, neck, ink, 0.403 * bulk)
  stroke(waist, neck, kit, 0.358 * bulk)
  shape(c, jersey, kit, dark, k * 0.025)
  stroke(...corners, bright, 0.144 * bulk)
  stroke(legs[0].hip, legs[1].hip, shorts, 0.17 * bulk)
  stroke(mid(legs[0].hip, legs[0].shoulder, 0.08), mid(legs[1].hip, legs[1].shoulder, 0.08), pale, 0.037)
  if (b.playback) {
    stroke(mid(waist, neck, 0.82), mid(waist, neck, 0.95), pale, 0.15 * bulk)
    stroke(mid(waist, neck, 0.35), mid(waist, neck, 0.58), tennis ? dark : light, 0.061 * bulk)
    const belt = mid(waist, neck, 0.09)
    stroke({ ...belt, x: belt.x - k * 0.16 * bulk }, { ...belt, x: belt.x + k * 0.16 * bulk }, pale, 0.04 * bulk)
  }
  const raised = b.playback && pose.extend && Math.sin(angle) > -0.4
  if (!raised) arm(legs[1])
  stroke(neck, head, skin, 0.158)
  if (b.playback) {
    portrait(
      c,
      head,
      k * (mini ? (tennis ? 0.5 : 0.418) : 0.161),
      skin,
      seed,
      Math.cos(angle),
      Math.sin(angle),
      tennis,
      pale,
      mini
    )
    if (raised) arm(legs[1])
  } else {
    oval(c, head, k * 0.142, k * 0.169, skin, ink, k * 0.031)
    const top = pose.motion ? { ...head, y: head.y - k * 0.085 } : pos(sway, lean + 0.025, 1.8 + bounce)
    oval(c, top, k * 0.153, k * 0.116, '#302a28')
  }
  if (tennis) {
    if (!b.playback && !pose.motion)
      stroke(
        pos(sway - 0.125, lean + 0.092, 1.762 + bounce),
        pos(sway + 0.125, lean + 0.092, 1.762 + bounce),
        light,
        0.038
      )
    const racket = legs.find((q) => q.sign === 1)
    const hand = racket.hand
    const shaft = racket.shaft ?? pos(0.535, 0.63, 1.192 + bounce)
    const tip = racket.tip ?? pos(0.795, 0.805, 1.55 + bounce)
    const centre = racket.centre ?? mid(shaft, tip, 0.51)
    // Keep the rim visible around the ball even at thumbnail size.
    const active = pose.drive === undefined ? 0 : pose.swing
    const rim = Math.max(pose.target?.weight || 0, active * 0.82) * Math.max(4, b.width * 0.013, centre.k * 0.32)
    const long = b.playback
      ? Math.max(rim * 1.18, 2.55, k * (mini ? 0.31 : 0.21), Math.hypot(tip.x - shaft.x, tip.y - shaft.y) * 0.5)
      : k * 0.236
    const short = b.playback ? Math.max(rim * 0.78, 1.75, k * (mini ? 0.23 : 0.15)) : k * 0.139
    const angle = Math.atan2(tip.y - shaft.y, tip.x - shaft.x)
    stroke(hand, shaft, ink, b.playback ? 0.11 : 0.057)
    if (b.playback) stroke(hand, shaft, light, 0.051)
    stroke(hand, mid(hand, shaft, 0.47), light, 0.047)
    oval(c, centre, long, short, '#cffffc36', ink, b.playback ? Math.max(1.65, k * 0.109) : k * 0.067, angle)
    oval(c, centre, long, short, null, pale, b.playback ? Math.max(0.85, k * 0.049) : k * 0.031, angle)
    if (b.playback) {
      const across = (x, y) => ({
        x: centre.x + long * x * Math.cos(angle) - short * y * Math.sin(angle),
        y: centre.y + long * x * Math.sin(angle) + short * y * Math.cos(angle)
      })
      for (const x of [-0.46, 0, 0.46]) stroke(across(x, -0.81), across(x, 0.81), '#ffffffa8', 0.016)
    }
    stroke(shaft, tip, '#e6ffff88', 0.016)
  }
  c.restore()
}

function label(c, b, p, model, text, chosen, occupied, marker) {
  const { head } = model
  const unit = Math.max(10, b.width * (chosen ? 0.023 : 0.019))
  const label = Array.from(text || p.id.replace(/^P0?/, '') || p.id)
    .slice(0, chosen ? 14 : 5)
    .join('')
  c.font = 'bold ' + unit + 'px -apple-system, sans-serif'
  const w = c.measureText(label).width + unit * 0.77,
    h = unit * 1.34
  const x = clamp(head.x, 4 + w / 2, b.width - 4 - w / 2)
  const topEdge = marker?.player === p ? marker.top : head.y - head.k * (b.playback && !b.real ? 0.59 : 0.216)
  const base = topEdge - h * 0.57
  // A defender's label directly above the arrow would identify the wrong player.
  const beside =
    marker &&
    marker.player !== p &&
    Math.abs(marker.x - x) < (marker.w + w) / 2 &&
    Math.abs(marker.y - base) < h + marker.h
  const offset = beside && (marker.x > x ? -1 : 1) * ((marker.w + w) / 2 + 3)
  let rect = null
  const free = (a) =>
    !occupied.some((q) => Math.abs(a.x - q.x) < (a.w + q.w) / 2 + 2 && Math.abs(a.y - q.y) < (a.h + q.h) / 2 + 2)
  for (const [left, top] of [
    ...(beside
      ? [
          [marker.x + offset, base],
          [marker.x - offset, base]
        ]
      : []),
    [x, base],
    [x, base - h * 1.05],
    [x - w * 0.85, base],
    [x + w * 0.85, base],
    [x, base - h * 2.1],
    // A far-baseline serve can put both the toss and the head against the top.
    ...(b.playback && model.tennis
      ? [[x - w, Math.max(h / 2 + 1, head.y)], [x + w, Math.max(h / 2 + 1, head.y)]]
      : [])
  ]) {
    const box = { x: left, y: top, w, h }
    if (left > w / 2 && left < b.width - w / 2 && top > h / 2 && top < b.height - h / 2 && free(box)) {
      rect = box
      break
    }
  }
  if (!rect && !chosen) return
  rect ??= { x, y: clamp(base, h / 2, b.height - h / 2), w, h }
  occupied.push(rect)
  const [dark, , pale] = uniform[p.side] || uniform['?']
  c.save()
  c.globalAlpha = p.opacity ?? 1
  if (rect.y < base - 1 || Math.abs(x - rect.x) > 2)
    shape(
      c,
      [
        { x: rect.x, y: rect.y + h / 2 - 1 },
        { x: head.x, y: marker?.player === p ? marker.top : head.y - head.k * 0.16 }
      ],
      null,
      dark,
      Math.max(1, unit * 0.074)
    )
  c.beginPath()
  c.roundRect(rect.x - w / 2, rect.y - h / 2, w, h, h * 0.36)
  c.fillStyle = chosen ? light : dark
  c.fill()
  c.strokeStyle = chosen ? ink : pale
  c.lineWidth = Math.max(1, unit * 0.067)
  c.stroke()
  c.fillStyle = chosen ? ink : light
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(label, rect.x, rect.y + unit * 0.063)
  c.restore()
}

function observed(p) {
  return located(p) && !p.estimated && !p.outside && !p.corrected && !p.unstable && !p.occluded
}

function possession(f) {
  if (
    f?.status !== 'play' ||
    f.untouched ||
    !f.control ||
    f.contact?.id !== f.control ||
    !observed(f.ball) ||
    f.ball.aerial ||
    f.ball.imageEstimated
  )
    return
  const p = one(f, f.control)
  if (observed(p) && (p.side === 'A' || p.side === 'B')) return p
}

// Ease in on a new run of observations, never ease out on missing evidence.
function onset(history, view, p) {
  let start = view.frame.t
  for (let i = view.index - 1; i >= 0 && view.time - start < 0.08; i--) {
    const f = history.frames[i]
    if (
      !f ||
      f.t >= start ||
      start - f.t > 0.15 ||
      f.scene !== view.frame.scene ||
      f.control !== p.id ||
      possession(f)?.side !== p.side
    )
      break
    start = f.t
  }
  return Math.min(1, (view.time - start) / 0.08)
}

// In paint order, only a later player can cover this one. Measure the
// projected head against the head-to-waist segment, easing at its edges.
function coverage(rows, index) {
  const { model, k } = rows[index]
  const a = model.head,
    d = mid(model.legs[0].hip, model.legs[1].hip)
  const x = d.x - a.x,
    y = d.y - a.y
  let amount = 0
  for (let i = index + 1; i < rows.length; i++) {
    const q = rows[i],
      h = q.model.head
    const u = clamp(((h.x - a.x) * x + (h.y - a.y) * y) / Math.max(1, x * x + y * y), 0, 1)
    const gap = Math.hypot(h.x - a.x - u * x, h.y - a.y - u * y)
    const span = (k + q.k) * (model.mini ? 0.45 : 0.26)
    amount = Math.max(amount, clamp((1 - gap / span) * 2.6, 0, 1) * (q.p.opacity ?? 1))
  }
  return amount
}

function spotlight(c, b, rows, p, handler, projection, opacity = 1) {
  const index = rows.findIndex((row) => row.p === p)
  if (index < 0) return
  const alpha = coverage(rows, index) * opacity
  if (!alpha) return
  const {
    model: { head },
    k
  } = rows[index]
  const [dark, bright, pale] = uniform[p.side]
  const r = k * (b.real ? 0.21 : 0.48)
  const w = Math.max(b.real ? 6 : 8, b.width * (b.real ? 0.041 : 0.054), k * (b.real ? 0.55 : 0.78))
  const x = head.x,
    y = head.y - r - w * 0.18
  c.save()
  c.globalAlpha = alpha * (p.opacity ?? 1)
  c.beginPath()
  c.arc(x, head.y, r, -Math.PI + 0.3, -0.3)
  c.strokeStyle = dark
  c.lineWidth = w * 0.21
  c.stroke()
  c.strokeStyle = pale
  c.lineWidth = w * 0.11
  c.stroke()
  let marker
  const h = w * (b.real ? 0.45 : 0.61)
  const ballRadius = projection && Math.max(4, b.width * 0.015, projection.k * 0.34)
  const clear =
    !projection ||
    Math.abs(projection.x - x) > w * 0.6 + ballRadius ||
    Math.abs(projection.y - y + h / 2) > h / 2 + w * 0.1 + ballRadius
  if (handler && clear && y > h + w * 0.12 && x > w * 0.6 && x < b.width - w * 0.6) {
    const path = [
      { x: x - w / 2, y: y - h },
      { x: x + w / 2, y: y - h },
      { x, y }
    ]
    shape(c, path, null, ink, w * 0.23, true)
    shape(c, path, bright, light, w * 0.095)
    marker = { player: p, x, y: y - h / 2, w: w * 1.2, h: h + w * 0.2, top: y - h - w * 0.12 - 2 }
  }
  c.restore()
  return marker
}

export function arenaPlay(c, b, view, paths, history, focus, still) {
  const { frame: f } = view
  const tennis = b.sport === 'tennis'
  const rigDisplay =
    (b.playback || b.deskMotion) &&
    (tennis ? tennisDisplay : basketballDisplay)(history, view, b.playback && !b.real, still)
  const display = b.playback && rigDisplay
  const watching = b.playback && b.sport === 'basketball' && !view.decision
  const current = watching && f.status === 'play' && f.t <= view.time
  // A drill's last contact can still be current at the start of the outgoing trail.
  const handler = current && !b.ballEdge && !b.ballUncertain && display?.trailStart == null && possession(f)
  const queue = [],
    labels = [],
    occupied = []
  const put = (p, draw) => queue.push({ depth: b.depth(p), draw })
  if (tennis) put({ x: b.w / 2, y: b.h / 2 }, () => net(c, b))
  else for (const side of [1, -1]) put({ x: side === 1 ? 1.2 : b.w - 1.2, y: b.h / 2 }, () => hoop(c, b, side))
  if (f.status === 'play') {
    for (const p of f.players) {
      if (!located(p)) continue
      const q = b.place(p)
      if (q.x < -0.7 * q.k || q.y < -0.3 * q.k || q.x > b.width + 0.7 * q.k || q.y > b.height + 2.1 * q.k) continue
      const model = !p.outside && playerRig(b, p, view, paths.get(p.id) || [], history, still, rigDisplay)
      if (model && b.real) castShadow(c, p, model)
      const showTouch = !tennis || !b.playback || model?.pose?.contact
      if (watching) ground(c, b, p, focus, handler?.id, null)
      else ground(c, b, p, focus, showTouch ? f.contact?.id : null, showTouch ? f.control : null)
      if (!model) continue
      put(p, () => {
        athlete(c, b, p, model)
        labels.push({ p, model, k: q.k })
        const centre = mid(model.head, q)
        occupied.push({ ...centre, w: q.k * 0.51, h: Math.abs(model.head.y - q.y) + q.k * 0.27 })
      })
    }
  }
  queue.sort((a, d) => a.depth - d.depth)
  for (const q of queue) q.draw()
  const ball = f.status === 'play' && located(f.ball) ? f.ball : null
  let projection
  if (b.ballEdge) {
    const edge = b.ballEdge
    occupied.push({ ...edge, w: edge.radius * 2, h: edge.radius * 2 })
  } else if (ball && !(b.playback && !tennis && ball.source === 'synthetic' && ball.estimated)) {
    const height = display?.z ?? (ball.aerial && Number.isFinite(ball.z) ? Math.max(0, ball.z) : 0)
    projection = b.project(display || ball, height)
    if (display?.spin) projection.spin = display.spin
    const k = projection.k
    const foot = height > 0.2 && b.place(display || ball)
    if (foot) oval(c, foot, k * (tennis && display ? 0.245 : 0.177), k * 0.081, '#00172a61')
    if (foot && ball.aerial) {
      c.save()
      c.setLineDash([0.085 * k, 0.09 * k])
      shape(c, [foot, projection], null, tennis ? '#d6f5eec4' : '#6f2d13b3', Math.max(1.3, k * 0.036))
      c.restore()
    }
    const size = tennis && b.playback ? Math.max(9, b.width * 0.028, k * 0.69) : k * 0.69
    occupied.push({ ...projection, w: size, h: size })
  }
  let marker
  if (current) {
    const selected = focus && one(f, focus)
    if (selected && selected !== handler && observed(selected) && (selected.side === 'A' || selected.side === 'B'))
      spotlight(c, b, labels, selected, false, projection)
    if (handler) {
      marker = spotlight(c, b, labels, handler, true, projection, still ? 1 : onset(history, view, handler))
      if (marker) occupied.push(marker)
    }
  }
  labels.sort((a, d) => Number(d.p.id === focus) - Number(a.p.id === focus))
  for (const { p, model } of labels)
    if (p.id === focus || (!p.estimated && !b.playback))
      label(c, b, p, model, history.rev.alias.get(p.id), p.id === focus, occupied, marker)
  return projection
}
