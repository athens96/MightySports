// A metre-based surface, arena furniture and player rigs. The court plane
// is shared with tactical overlays and pointer picking, including on zoom.
import { clamp, located } from './court-math.mjs'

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
  const backdrop = gradient(ctx, { x: 0, y: 0 }, { x: 0, y: b.height }, '#071c29', '#14394b', '#081e2d')
  ctx.fillStyle = backdrop
  ctx.fillRect(0, 0, b.width, b.height)
  // Set the arena back from the playing surface. Only the outer stands
  // behind the play are visible, so a camera orbit never hides a baseline.
  const borders = (z, pad, x, y) => uv(x + Math.sign(x - w / 2) * pad, y + Math.sign(y - h / 2) * pad, z)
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
  shape(
    ctx,
    rect(-mx, -my, w + mx, h + my),
    gradient(
      ctx,
      uv(0, 0),
      uv(w, h),
      ...(tennis ? ['#0a4e54', '#18736b', '#105452'] : ['#0b3d50', '#155464', '#0b3649'])
    )
  )
  const big = rect(-mx + 0.28, -my + 0.27, w + mx - 0.28, h + my - 0.27)
  shape(ctx, big, null, '#c0eee75c', scale * 0.04, true)
  if (!tennis) shape(ctx, rect(-0.31, -0.31, w + 0.31, h + 0.31), '#f0c68e')
  shape(
    ctx,
    rect(0, 0, w, h),
    gradient(
      ctx,
      uv(-3, 3),
      uv(w, h),
      ...(tennis ? ['#22577d', '#3285b0', '#2c729b'] : ['#ca8e51', '#f3c78a', '#f4d09a', '#e5ad6d'])
    )
  )
  const lw = Math.max(1.07, scale * 0.06)
  const stripe = (pts, l = lw) => shape(ctx, pts, null, light, l)
  const edge = (points, fill) => shape(ctx, points, fill, light, lw, true)
  if (tennis) {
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
    ctx.save()
    ctx.beginPath()
    for (const [i, p] of rect(0, 0, w, h).entries()) i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)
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
    stripe([uv(w / 2, 0), uv(w / 2, h)])
    const arc = (fn, start, end) => sequence(54, (t) => fn(start + t * (end - start)))
    edge(
      arc((a) => uv(w / 2 + 1.8 * Math.cos(a), h / 2 + 1.8 * Math.sin(a)), 0, tau),
      '#9f552a32'
    )
    for (const side of [-1, 1]) {
      const pt = (x, y) => uv(side < 0 ? x : w - x, h / 2 + y)
      edge([pt(0, -2.45), pt(5.8, -2.45), pt(5.8, 2.45), pt(0, 2.45)], '#18627177')
      const semicircle = (cx, r, a, d) => arc((t) => pt(cx + r * Math.cos(t), r * Math.sin(t)), a, d)
      const limit = Math.asin(6.6 / 6.75)
      stripe([pt(0, -6.6), ...semicircle(1.575, 6.75, -limit, limit), pt(0, 6.6)])
      stripe(semicircle(1.575, 1.3, -tau / 4, tau / 4))
      stripe(semicircle(5.8, 1.8, -tau / 4, tau / 4))
      ctx.setLineDash([scale * 0.28, scale * 0.2])
      stripe(semicircle(5.8, 1.8, tau / 4, tau * 0.75))
      ctx.setLineDash([])
      for (const u of [1.75, 2.6, 3.45, 4.3, 5.15])
        for (const sign of [1, -1]) stripe([pt(u, 2.45 * sign), pt(u, 2.63 * sign)])
    }
  }
  edge(rect(0, 0, w, h))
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
export function arenaFloor(canvas, b, ctx) {
  const identity = [b.sport, b.width, b.height, b.scale, b.bearing, b.elevation, b.ox, b.oy, b.at.x, b.at.y].join(
    ','
  )
  let stored = grounds.get(canvas)
  if (stored?.identity !== identity) {
    const node = stored?.node || canvas.ownerDocument.createElement('canvas')
    if (node.width !== b.width) node.width = b.width
    if (node.height !== b.height) node.height = b.height
    const bg = node.getContext('2d')
    bg.lineJoin = 'round'
    surface(bg, b)
    stored = { identity, node }
    grounds.set(canvas, stored)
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
  const rim = (a, z = 3.05, r = 0.245) => pt(1.575 + r * Math.cos(a), r * Math.sin(a), z)
  line([pt(1.2, 0, 3.05), pt(1.39, 0, 3.05)], '#ca451b', 0.063)
  for (let i = 0; i < 10; i++) {
    const a = (i * tau) / 10
    for (const s of [-1, 1]) line([rim(a), rim(a + s * 0.93, 2.65, 0.167)], '#fffcf4b3', 0.016)
  }
  const ring = sequence(28, (t) => rim(tau * t))
  line(ring, '#8d3219', 0.094)
  line(ring, '#ff762c', 0.055)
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
  shape(c, top, null, '#102e40', k * 0.102)
  shape(c, top, null, light, k * 0.065)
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
    const shadow = b.place({ x: p.x + 0.53, y: p.y + 0.33 })
    const r = mid(q, shadow)
    oval(c, r, k * 0.64, k * 0.14, '#06233636', null, 1, Math.atan2(shadow.y - q.y, shadow.x - q.x))
    oval(c, q, k * 0.32, k * 0.108, '#10273677')
  }
  if (p.estimated) {
    c.setLineDash([k * 0.185, k * 0.13])
    ring(c, b, p, 0.48, null, p.outside ? pale : dark, k * 0.065)
  } else {
    const selected = p.id === focus
    ring(c, b, p, selected ? 0.62 : 0.38, selected ? '#ffffff44' : '#ffffff21', selected ? ink : bright, k * 0.098)
    ring(c, b, p, selected ? 0.62 : 0.38, null, light, k * 0.034)
    if (p.id === contact || p.id === handler) {
      ring(c, b, p, 0.76, null, ink, k * 0.116)
      ring(c, b, p, 0.76, null, p.id === contact ? '#79edff' : '#ffe47b', k * 0.073)
    }
  }
  c.restore()
}

// The stride and racket stance are illustrative. They follow continuous
// court movement, never supplying hit, pass or scoring evidence.
function stride(p, b, frame, path, time) {
  const otherEnd = p.x < b.w / 2 ? 1 : -1
  const facing =
    b.sport === 'tennis'
      ? otherEnd
      : p.side === '?'
        ? otherEnd
        : (frame.attack || otherEnd) * (p.side === 'B' ? -1 : 1)
  const origin = path.find((q) => q.t >= time - 0.31)
  const dt = time - origin?.t
  const vx = dt > 0.045 ? (p.x - origin.x) / dt : 0,
    vy = dt > 0.045 ? (p.y - origin.y) / dt : 0
  const speed = Math.hypot(vx, vy)
  const move = clamp((speed - 0.24) / 4.4, 0, 1)
  const dx = located(frame.ball) ? frame.ball.x - p.x : facing * 3
  const dy = located(frame.ball) ? frame.ball.y - p.y : b.h * 0.5 - p.y
  const look = b.sport === 'tennis' ? Math.atan2(dy * 0.5, facing * 6) : Math.atan2(dy, dx + facing * 1.28)
  const priority = Math.min(1, move * 1.9)
  const x = Math.cos(look) * (1 - priority) + (priority * vx) / Math.max(speed, 0.15)
  const y = Math.sin(look) * (1 - priority) + (priority * vy) / Math.max(speed, 0.15)
  const angle = Math.hypot(x, y) > 0.15 ? Math.atan2(y, x) : look
  let seed = 0
  for (const digit of p.id) seed = (seed * 31 + digit.charCodeAt(0)) % 997
  const phase = time * 1.83 * tau + seed
  return { move, wave: Math.sin(phase), lift: Math.cos(phase), dx: Math.cos(angle), dy: Math.sin(angle), seed }
}

function athlete(c, b, p, frame, path, time) {
  const tennis = b.sport === 'tennis'
  const { move, wave, lift, dx, dy, seed } = stride(p, b, frame, path, time)
  const foot = b.place(p)
  const k = foot.k
  const [dark, bright, pale] = uniform[p.side] || uniform['?']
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
  const scale = tennis ? 1 : 1.05
  const pos = (x, y, z) =>
    b.project({ x: p.x + scale * (x * dy + y * dx), y: p.y + scale * (-x * dx + y * dy) }, z * scale)
  const lean = 0.08 + move * 0.162
  const sway = move * 0.047 * wave
  const bounce = 0.038 * move * (1 - 2 * wave * wave)
  const stroke = (a, d, color, w) => shape(c, [a, d], null, color, Math.max(1, k * w))
  const legs = [-1, 1]
    .map((sign) => {
      const step = wave * move * sign
      const rise = Math.max(0, -lift * sign) * move
      const hip = pos(sign * 0.135 + sway, -0.066 * step, 0.894 + bounce)
      const bent = 0.07 + 0.255 * rise
      const knee = pos(sign * 0.174 + sway * 0.71, 0.116 + 0.273 * step + bent * 0.4, 0.48 + bent * 0.51)
      const foot = pos(sign * (0.206 - 0.068 * move), step * 0.505 - 0.12 * rise, 0.093 + 0.305 * rise)
      const toe = pos(sign * (0.223 - 0.068 * move), step * 0.505 + 0.155 - 0.12 * rise, 0.069 + 0.238 * rise)
      const shoulder = pos(0.218 * sign + sway, lean + 0.127 * step, 1.487 + bounce)
      const elbow = pos(0.333 * sign + sway, lean - 0.062 - 0.285 * step, 1.2 + bounce + Math.abs(step) * 0.082)
      const hand = pos(0.313 * sign + sway, lean + 0.23 - 0.34 * step, 1.092 + bounce - step * 0.23)
      return { sign, hip, shoulder, knee, foot, toe, elbow, hand }
    })
    .sort((a, d) => a.hip.y - d.hip.y)
  c.save()
  c.globalAlpha = (p.opacity ?? 1) * (p.estimated ? 0.79 : 1)
  for (const q of legs) {
    stroke(q.knee, q.foot, ink, 0.14)
    stroke(q.knee, q.foot, skin, 0.111)
    stroke(mid(q.knee, q.foot, 0.69), q.foot, light, 0.126)
    stroke(q.foot, q.toe, ink, 0.146)
    stroke(q.foot, q.toe, q.sign > 0 ? pale : light, 0.102)
    stroke(q.hip, q.knee, ink, 0.192)
    stroke(q.hip, q.knee, skin, 0.151)
    stroke(q.hip, mid(q.hip, q.knee, 0.61), dark, 0.217)
    stroke(mid(q.hip, q.knee, 0.49), mid(q.hip, q.knee, 0.59), bright, 0.218)
  }
  const arm = (q) => {
    stroke(q.shoulder, q.elbow, ink, 0.148)
    stroke(q.elbow, q.hand, ink, 0.121)
    stroke(q.shoulder, q.elbow, skin, 0.119)
    stroke(q.elbow, q.hand, skin, 0.094)
    stroke(q.shoulder, mid(q.shoulder, q.elbow, tennis ? 0.58 : 0.23), bright, 0.155)
    stroke(mid(q.elbow, q.hand, 0.77), mid(q.elbow, q.hand, 0.86), light, 0.108)
    oval(c, q.hand, k * 0.066, k * 0.069, skin)
  }
  arm(legs[0])
  const waist = mid(...legs.map((q) => q.hip))
  const neck = mid(...legs.map((q) => q.shoulder))
  const corners = legs.map((q) => mid(q.shoulder, q.hip, 0.04))
  const jersey = [...corners, legs[1].hip, legs[0].hip]
  stroke(waist, neck, ink, 0.403)
  stroke(waist, neck, kit, 0.358)
  shape(c, jersey, kit, dark, k * 0.025)
  stroke(...corners, bright, 0.144)
  stroke(legs[0].hip, legs[1].hip, dark, 0.17)
  stroke(mid(legs[0].hip, legs[0].shoulder, 0.08), mid(legs[1].hip, legs[1].shoulder, 0.08), pale, 0.037)
  arm(legs[1])
  const head = pos(sway, lean + 0.06, 1.717 + bounce)
  stroke(neck, head, skin, 0.158)
  oval(c, head, k * 0.142, k * 0.169, skin, ink, k * 0.031)
  const top = pos(sway, lean + 0.025, 1.8 + bounce)
  oval(c, top, k * 0.153, k * 0.116, '#302a28')
  if (tennis) {
    stroke(
      pos(sway - 0.125, lean + 0.092, 1.762 + bounce),
      pos(sway + 0.125, lean + 0.092, 1.762 + bounce),
      light,
      0.038
    )
    const hand = legs.find((q) => q.sign === 1).hand
    const shaft = pos(0.535, 0.63, 1.192 + bounce)
    const tip = pos(0.795, 0.805, 1.55 + bounce)
    const centre = mid(shaft, tip, 0.51)
    const angle = Math.atan2(tip.y - shaft.y, tip.x - shaft.x)
    stroke(hand, shaft, ink, 0.057)
    stroke(hand, mid(hand, shaft, 0.47), light, 0.047)
    oval(c, centre, k * 0.236, k * 0.139, '#cffffc36', ink, k * 0.067, angle)
    oval(c, centre, k * 0.236, k * 0.139, null, pale, k * 0.031, angle)
    stroke(shaft, tip, '#e6ffff88', 0.016)
  }
  c.restore()
  return { head, foot }
}

function label(c, b, p, model, text, chosen, occupied) {
  const { head } = model
  const unit = Math.max(10, b.width * (chosen ? 0.023 : 0.019))
  const label = Array.from(text || p.id.replace(/^P0?/, '') || p.id)
    .slice(0, chosen ? 14 : 5)
    .join('')
  c.font = 'bold ' + unit + 'px -apple-system, sans-serif'
  const w = c.measureText(label).width + unit * 0.77,
    h = unit * 1.34
  const x = clamp(head.x, 4 + w / 2, b.width - 4 - w / 2)
  const base = head.y - head.k * 0.216 - h * 0.57
  let rect = null
  const free = (a) =>
    !occupied.some((q) => Math.abs(a.x - q.x) < (a.w + q.w) / 2 + 2 && Math.abs(a.y - q.y) < (a.h + q.h) / 2 + 2)
  for (const [left, top] of [
    [x, base],
    [x, base - h * 1.05],
    [x - w * 0.85, base],
    [x + w * 0.85, base],
    [x, base - h * 2.1]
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
        { x: head.x, y: head.y - head.k * 0.16 }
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

export function arenaPlay(c, b, view, paths, aliases, focus) {
  const { frame: f, time } = view
  const tennis = b.sport === 'tennis'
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
      ground(c, b, p, focus, f.contact?.id, f.control)
      if (p.outside) continue
      put(p, () => {
        const model = athlete(c, b, p, f, paths.get(p.id) || [], time)
        labels.push({ p, model })
        const centre = mid(model.head, q)
        occupied.push({ ...centre, w: q.k * 0.51, h: Math.abs(model.head.y - q.y) + q.k * 0.27 })
      })
    }
  }
  queue.sort((a, d) => a.depth - d.depth)
  for (const q of queue) q.draw()
  const ball = f.status === 'play' && located(f.ball) ? f.ball : null
  let projection
  if (ball) {
    const height = ball.aerial && Number.isFinite(ball.z) ? Math.max(0, ball.z) : 0
    projection = b.project(ball, height)
    const k = projection.k
    if (height > 0.2) {
      const foot = b.place(ball)
      oval(c, foot, k * 0.177, k * 0.081, '#00172a61')
      c.save()
      c.setLineDash([0.085 * k, 0.09 * k])
      shape(c, [foot, projection], null, tennis ? '#d6f5eec4' : '#6f2d13b3', Math.max(1.3, k * 0.036))
      c.restore()
    }
    occupied.push({ ...projection, w: k * 0.69, h: k * 0.69 })
  }
  labels.sort((a, d) => Number(d.p.id === focus) - Number(a.p.id === focus))
  for (const { p, model } of labels)
    if (!p.estimated || p.id === focus) label(c, b, p, model, aliases.get(p.id), p.id === focus, occupied)
  return projection
}
