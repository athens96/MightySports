// A sideline lens in metres. Only its framing has memory. Every joint and
// contact shadow is reconstructed from the current media-time sample.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const tau = 2 * Math.PI

export function broadcastCamera(w, h, { ball, players, pointed, owner }, previous, dt) {
  if (ball && !(ball[0] >= -4 && ball[0] <= 109 && ball[1] >= -4 && ball[1] <= 72)) ball = null
  const rows = players.filter((p) => p.length === 9 && p[2] !== 'ref')
  const key = rows.find((p) => p[0] === pointed) ?? rows.find((p) => p[0] === owner)
  const target = ball ?? key?.slice(7)
  let weight = target ? 5 : 0
  let x = weight * (target?.[0] ?? 0),
    y = weight * (target?.[1] ?? 0)
  for (const p of rows) {
    const distance = target ? Math.hypot(p[7] - target[0], p[8] - target[1]) : 0
    const influence = (p === key ? 3 : 1) / (1 + (distance / 10) ** 2)
    x += p[7] * influence
    y += p[8] * influence
    weight += influence
  }
  x = clamp(weight ? x / weight : (previous?.x ?? 52.5), 5, 100)
  y = clamp(weight ? y / weight : (previous?.y ?? 34), 7, 61)
  let span = target ? clamp(24 + (key ? Math.hypot(key[7] - x, key[8] - y) : 0), 24, 40) : 42
  if (previous) {
    const pan = -Math.expm1(-dt / 0.19)
    x = previous.x + (x - previous.x) * pan
    y = previous.y + (y - previous.y) * pan
    span = previous.span + (span - previous.span) * -Math.expm1(-dt / 0.4)
  }
  // Keep fast switches of play inside the safe area even during the pan.
  if (ball) {
    x = clamp(x, ball[0] - span * 0.31, ball[0] + span * 0.31)
    y = clamp(y, ball[1] - span * 0.32, ball[1] + span * 0.32)
  }
  const yaw = (52.5 - x) * 0.006
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const project = (u, v, z = 0) => {
    const side = (u - x) * c + (v - y) * s
    const depth = (v - y) * c - (u - x) * s
    const scale = ((w / span) * 84) / (84 - depth * 0.88 - z * 0.475)
    return [w / 2 + side * scale, h * 0.55 + (0.475 * depth - 0.88 * z) * scale, scale, depth]
  }
  project.right = [c, s]
  project.framing = { x, y, span }
  return project
}

function line(ctx, points, color, width = 1, fill = false) {
  ctx.beginPath()
  ctx.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1])
  if (fill) {
    ctx.fillStyle = color
    ctx.fill()
  } else {
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.stroke()
  }
}
function oval(ctx, [x, y], a, b, ink) {
  ctx.beginPath()
  ctx.ellipse(x, y, a, b, 0, 0, tau)
  ctx.fillStyle = ink
  ctx.fill()
}
function gradient(ctx, x, y, u, v, ...colors) {
  const g = ctx.createLinearGradient(x, y, u, v)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}

function goal(ctx, p, x, sign) {
  const front = (y, z) => p(x, y, z)
  const back = (y, z) => p(x - sign * (2.3 - 0.38 * z), y, z)
  const white = '#fafff8'
  const net = '#ebfaff92'
  const a = 30.34,
    b = 37.66,
    h = 2.44
  line(ctx, [front(a, 0), back(a, 0), back(b, 0), front(b, 0)], '#142f2438', 1, true)
  for (let i = 0; i <= 28; i++) {
    const y = a + ((b - a) * i) / 28
    line(ctx, [front(y, h), back(y, h), back(y, 0)], net, 0.52)
  }
  for (let i = 0; i <= 10; i++) {
    const z = (h * i) / 10
    line(ctx, [front(a, z), back(a, z), back(b, z), front(b, z)], net, 0.52)
  }
  for (const y of [a, b]) line(ctx, [front(y, h), back(y, h), back(y, 0), front(y, 0)], '#e0eee3', 1.2)
  const frame = [front(a, 0), front(a, h), front(b, h), front(b, 0)]
  line(ctx, frame, '#17362b80', 3.4)
  line(ctx, frame, white, 2)
}

// A single translucent grain tile per canvas avoids generating blades on
// every pan. The larger mowing bands and painted lines stay in world space.
const textures = new WeakMap()
function grain(ctx, w, h) {
  let tile = textures.get(ctx)
  if (!tile) {
    const sheet = ctx.canvas?.ownerDocument?.createElement('canvas')
    if (!sheet) return
    sheet.width = sheet.height = 96
    const c = sheet.getContext('2d')
    if (!c?.createImageData) return
    const pixels = c.createImageData(96, 96)
    let seed = 1
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0
      pixels.data.fill(seed < 0 ? 255 : 0, i, i + 3)
      pixels.data[i + 3] = (seed >>> 24) & 15
    }
    c.putImageData(pixels, 0, 0)
    tile = ctx.createPattern(sheet, 'repeat')
    textures.set(ctx, tile)
  }
  ctx.fillStyle = tile
  ctx.fillRect(0, 0, w, h)
}

export function paintGrass(ctx, p, w, h) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.fillStyle = gradient(ctx, 0, 0, 0, h, '#162836', '#385145', '#173730')
  ctx.fillRect(0, 0, w, h)
  const quad = (x, y, u, v, ink) => line(ctx, [p(x, y), p(u, y), p(u, v), p(x, v)], ink, 1, true)
  quad(-5, -5, 110, 73, '#316334')
  for (let i = 0; i < 18; i++) quad((i * 105) / 18, 0, ((i + 1) * 105) / 18, 68, i % 2 ? '#59963b' : '#488637')
  for (let y = 0; y < 68; y += 8) quad(0, y, 105, y + 4, '#e2ffba09')
  ctx.fillStyle = gradient(ctx, 0, 0, w * 0.45, h, '#153e4066', '#e2fd8813', '#06362a42')
  ctx.fillRect(0, 0, w, h)
  grain(ctx, w, h)
  const chalk = '#fdffe6dd'
  const stripe = (pts) => line(ctx, pts, chalk, 1.45)
  const arc = (x, y, r, start, end) =>
    stripe(
      Array.from({ length: 65 }, (_, i) => {
        const a = start + ((end - start) * i) / 64
        return p(x + r * Math.cos(a), y + r * Math.sin(a))
      })
    )
  stripe([p(0, 0), p(105, 0), p(105, 68), p(0, 68), p(0, 0)])
  stripe([p(52.5, 0), p(52.5, 68)])
  arc(52.5, 34, 9.15, 0, tau)
  oval(ctx, p(52.5, 34), 2, 1.2, chalk)
  for (const sign of [1, -1]) {
    const x = sign > 0 ? 0 : 105
    for (const [d, b] of [
      [16.5, 20.16],
      [5.5, 9.16]
    ]) {
      stripe([p(x, 34 - b), p(x + d * sign, 34 - b), p(x + d * sign, 34 + b), p(x, 34 + b)])
    }
    const a = sign > 0 ? 0 : Math.PI
    arc(x + 11 * sign, 34, 9.15, a - 0.926, a + 0.926)
    oval(ctx, p(x + 11 * sign, 34), 2, 1.2, chalk)
    for (const y of [0, 68]) {
      arc(x, y, 1, a, a + ((y ? -sign : sign) * Math.PI) / 2)
      line(ctx, [p(x, y), p(x, y, 1.5)], chalk, 1.2)
      line(ctx, [p(x, y, 1.5), p(x + 0.45, y, 1.37), p(x, y, 1.2)], '#ffb234', 1, true)
    }
    const [left, top] = p(x, 34)
    if (left > -100 && left < w + 100 && top > -100 && top < h + 100) goal(ctx, p, x, sign)
  }
  ctx.restore()
}

// Local axes are forward, lateral and up. Solve each knee from the ankle's
// support/swing path and two fixed leg lengths, including the recovery lift.
export function footballer(ctx, p, row, kit, ring, body, ball) {
  const [id, side, role, , , , , x, y] = row
  const base = p(x, y),
    k = base[2]
  const scale = clamp(15 / k, 1, 1.48)
  const unit = k * scale
  const moving = body?.moving ?? 0
  const heading =
    moving > 0.15
      ? Math.atan2(body.vy, body.vx)
      : ball
        ? Math.atan2(ball[1] - y, ball[0] - x)
        : side === 'H'
          ? 0.28
          : Math.PI - 0.28
  const c = Math.cos(heading),
    s = Math.sin(heading)
  const joint = (f, l, z) => p(x + (c * f - s * l) * scale, y + (s * f + c * l) * scale, z * scale)
  const phase = body?.phase ?? 0
  const step = Math.sin(phase),
    swing = Math.cos(phase)
  const lean = 0.06 + moving * 0.15
  const pelvis = 0.92 + moving * (0.06 * step * step - 0.045)
  const skin = ['#bd8364', '#e5ac87', '#955b40'][id % 3] ?? '#bd8364'
  const shorts = role === 'ref' ? '#1a2026' : side === 'H' ? '#eef4ef' : '#1f3142'
  const sock = side === 'H' ? kit : '#ecf1f5'
  const shadow = '#0b201e68'
  const sides = c * p.right[0] + s * p.right[1] > 0 ? [-1, 1] : [1, -1]
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  function limb(a, b, width, ink) {
    line(ctx, [a, b], ink, unit * width)
  }
  function fabric(a, b, width, ink) {
    const half = (unit * width) / 2
    limb(a, b, width, ink)
    limb(a, b, width, gradient(ctx, a[0] - half, a[1], a[0] + half, a[1], '#ffffff60', '#ffffff00', '#09132787'))
  }
  oval(ctx, base, unit * 0.42, unit * 0.104, '#0b261559')
  const shade = (f, l, z) => {
    const q = joint(f, l, 0)
    return [q[0] + unit * z * 0.56, q[1] + unit * z * 0.28]
  }
  limb(shade(0, 0, 0.87), shade(lean, 0, 1.65), 0.28, shadow)
  if (ring) {
    ctx.beginPath()
    ctx.ellipse(base[0], base[1], unit * 0.62, unit * 0.25, 0, 0, tau)
    ctx.strokeStyle = ring
    ctx.lineWidth = 1.35
    ctx.stroke()
  }
  for (const sign of sides) {
    const forward = sign * (body?.stride ?? 0) * step
    const lateral = sign * (0.15 - 0.052 * moving)
    const lift = moving * Math.max(0, sign * swing) ** 2 * (0.23 - 0.12 * step * sign)
    const height = Math.max(0.09 + lift, pelvis - Math.sqrt(0.88 ** 2 - forward ** 2))
    const rise = pelvis - height
    const length = Math.hypot(forward, rise)
    const bend = Math.sqrt(Math.max(0, 0.45 ** 2 - length ** 2 / 4)) / length
    const hip = joint(0, 0.11 * sign, pelvis)
    const knee = joint(forward / 2 + bend * rise, lateral, pelvis - rise / 2 + bend * forward)
    const ankle = joint(forward, lateral, height)
    const toe = joint(forward + 0.144, lateral, height - 0.029)
    const ground = joint(forward, lateral, 0)
    limb(ground, shade(0, 0, 0.87), 0.115, shadow)
    if (height < 0.15) oval(ctx, ground, 0.15 * unit, 0.057 * unit, '#06170dcc')
    limb(hip, knee, 0.161, skin)
    fabric(
      hip,
      hip.map((v, i) => v + 0.65 * (knee[i] - v)),
      0.212,
      shorts
    )
    fabric(knee, ankle, 0.117, sock)
    limb(ankle, toe, 0.127, '#14202b')
    limb(ankle, toe, 0.064, side === 'A' ? '#ff8351' : '#e3e75b')
  }
  const shoulder = pelvis + 0.525
  function arm(sign) {
    const drive = sign * step * moving
    const a = joint(lean - 0.052 * drive, sign * 0.195, shoulder)
    const b = joint(lean - 0.093 - 0.235 * drive, sign * 0.307, shoulder - 0.273 + 0.092 * Math.abs(drive))
    const hand = joint(lean + 0.075 - 0.29 * drive, sign * 0.327, shoulder - 0.52 + moving * 0.145 - 0.126 * drive)
    limb(a, b, 0.108, skin)
    limb(b, hand, 0.095, skin)
    const cuff = a.map((v, i) => v + 0.64 * (b[i] - v))
    fabric(a, cuff, 0.154, kit)
    limb(
      cuff,
      cuff.map((v, i) => v + 0.13 * (b[i] - v)),
      0.124,
      shorts
    )
    oval(ctx, hand, unit * 0.056, unit * 0.069, skin)
  }
  arm(sides[0])
  const waist = joint(0, 0, pelvis - 0.012),
    chest = joint(lean, 0, shoulder - 0.08)
  const width = 0.29 + 0.125 * Math.abs(s * p.right[0] - c * p.right[1])
  fabric(waist, joint(0.015, 0, pelvis + 0.11), 0.31, shorts)
  fabric(joint(0.024, 0, pelvis + 0.115), chest, width * 0.87, kit)
  fabric(joint(lean * 0.75, 0, shoulder - 0.18), chest, width, kit)
  limb(joint(lean, -0.16, shoulder), joint(lean, 0.16, shoulder), 0.038, '#fffbd6bd')
  limb(joint(lean, 0, shoulder), joint(lean, 0, shoulder - 0.052), 0.135, shorts)
  arm(sides[1])
  const head = joint(lean + 0.057, 0, shoulder + 0.205)
  limb(joint(lean, 0, shoulder + 0.046), head, 0.124, skin)
  oval(ctx, head, 0.111 * unit, 0.138 * unit, skin)
  oval(
    ctx,
    head,
    0.112 * unit,
    0.14 * unit,
    gradient(ctx, head[0] - 0.1 * unit, head[1], head[0] + 0.1 * unit, head[1], '#ffd0915e', '#27131683')
  )
  oval(ctx, joint(lean + 0.03, 0, shoulder + 0.285), 0.117 * unit, 0.09 * unit, '#271e1c')
  ctx.restore()
  return { mid: waist, top: head[1] - 0.18 * unit, radius: 0.38 * unit }
}

export function football(ctx, [x, y], unit, estimated) {
  const r = clamp(0.19 * unit, 3.45, 5)
  oval(ctx, [x + r * 0.5, y + r * 0.56], r * 1.25, r * 0.59, '#1124189c')
  oval(ctx, [x, y], r + 0.9, r + 0.9, '#11221e')
  oval(ctx, [x, y], r, r, gradient(ctx, x, y - r, x + r * 0.55, y + r, '#ffffff', '#ffffec', '#a3ada8'))
  oval(ctx, [x - r * 0.21, y - r * 0.15], r * 0.31, r * 0.31, '#172638')
  if (estimated) {
    ctx.setLineDash([3, 2])
    ctx.beginPath()
    ctx.arc(x, y, r + 2, 0, tau)
    ctx.strokeStyle = '#ffe395'
    ctx.lineWidth = 1.2
    ctx.stroke()
  }
}
