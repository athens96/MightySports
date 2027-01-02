// Geometry is in pitch metres. Camera framing, grass, stands and lighting are
// illustrative. The ground track is supplied by the replay, never a formation.
const tau = Math.PI * 2
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const mix = (a, b, s) => [a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1])]
const cache = new WeakMap()
function tint(hex, amount) {
  const value = Number.parseInt(hex.slice(1), 16)
  const channel = (n) => Math.round(n + (amount >= 0 ? 255 - n : n) * amount)
  return 'rgb(' + [channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255)].join(',') + ')'
}
function poly(c, points, fill, stroke, width = 1) {
  if (!points.length) return
  c.beginPath()
  c.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) c.lineTo(points[i][0], points[i][1])
  if (fill) {
    c.closePath()
    c.fillStyle = fill
    c.fill()
  }
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = width
    c.stroke()
  }
}
function oval(c, p, w, h, color, edge, width = 1, angle = 0) {
  c.beginPath()
  c.ellipse(p[0], p[1], w, h, angle, 0, tau)
  if (color) {
    c.fillStyle = color
    c.fill()
  }
  if (edge) {
    c.lineWidth = width
    c.strokeStyle = edge
    c.stroke()
  }
}
function fade(c, x, y, u, v, colors) {
  const g = c.createLinearGradient(x, y, u, v)
  if (!g?.addColorStop) return colors[0]
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}

// Follow a moving crop with a critically damped spring, preserving velocity
// when a new group of players is detected part-way through a camera move.
function settle(previous, goal, dt) {
  const velocity = goal.map(() => 0)
  if (!previous) return { value: goal, velocity, steady: true }
  const omega = 14,
    decay = Math.exp(-omega * dt)
  let steady = true
  const value = goal.map((target, i) => {
    const delta = previous.value[i] - target,
      v = previous.velocity[i]
    const lead = (v + omega * delta) * dt
    const drift = (delta + lead) * decay
    const next = (v - omega * lead) * decay
    if (Math.abs(drift) < 0.003 && Math.abs(next) < 0.05) return target
    steady = false
    velocity[i] = next
    return target + drift
  })
  return { value, velocity, steady }
}

// A pinhole camera frames the observed play and keeps its bearing when the
// nearest player changes. Manual viewing angles and seeks take effect at once.
export function stadiumCamera(w, h, anchors = [], yaw = 0, elevation = 36, zoom = 1, previous = null, dt = 0) {
  const points = anchors.filter((p) => p && p[0] >= -6 && p[0] <= 111 && p[1] >= -5 && p[1] <= 73)
  const box = (k, max, min, pad) => {
    if (!points.length) return [0, max]
    const vals = points.map((p) => p[k])
    const lo = Math.min(...vals),
      hi = Math.max(...vals)
    const span = clamp(hi - lo + 2 * pad, min, max)
    const centre = clamp((lo + hi) * 0.5, span / 2 - 3, max - span / 2 + 3)
    return [centre - span / 2, centre + span / 2]
  }
  const [x1, x2] = box(0, 105, 33, 5.5)
  const [y1, y2] = box(1, 68, 29, 5.5)
  let ox = (x1 + x2) / 2,
    oy = (y1 + y2) / 2
  const a = (yaw * Math.PI) / 180,
    b = (elevation * Math.PI) / 180
  const cos = Math.cos(a),
    sin = Math.sin(a),
    rise = Math.sin(b),
    depth = Math.cos(b)
  const distance = 172
  let sx = 0,
    sy = 0,
    k = 1
  function project(x, y, z = 0) {
    const u = (x - ox) * cos - (y - oy) * sin
    const v = (x - ox) * sin + (y - oy) * cos
    const scale = (k * distance) / Math.max(10, distance - v * depth - z * rise)
    return [sx + u * scale, sy + (rise * v - depth * z) * scale, scale, v]
  }
  const corners = [
    [x1, y1],
    [x1, y2],
    [x2, y1],
    [x2, y2]
  ].map((p) => project(...p))
  const xs = corners.map((p) => p[0]),
    ys = corners.map((p) => p[1])
  const l = Math.min(...xs),
    r = Math.max(...xs),
    t = Math.min(...ys),
    bottom = Math.max(...ys)
  const margin = points.length ? 0.956 : 0.9
  k = zoom * margin * Math.min(w / (r - l), h / (bottom - t))
  sx = w / 2 - (k * (l + r)) / 2
  sy = h * 0.525 - (k * (bottom + t)) / 2
  project.framing = settle(previous, [ox, oy, sx, sy, k], dt)
  ;[ox, oy, sx, sy, k] = project.framing.value
  if (project.framing.steady) project.key = [w, h, x1, x2, y1, y2, yaw, elevation, zoom].join('|')
  project.right = [cos, -sin]
  project.angle = b
  return project
}

function stadium(c, project, w, h, tilt) {
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.fillStyle = fade(c, 0, 0, 0, h, ['#0b1e26', '#153632', '#0b252c'])
  c.fillRect(0, 0, w, h)
  const pts = (points) => points.map((p) => project(...p))
  const fill = (ps, color) => poly(c, pts(ps), color)
  const line = (ps, color, width) => poly(c, pts(ps), null, color, width)
  const rect = (x1, y1, x2, y2, color) =>
    fill(
      [
        [x1, y1],
        [x2, y1],
        [x2, y2],
        [x1, y2]
      ],
      color
    )
  const unit = project(52.5, 34)[2]
  const white = 'rgba(243,255,237,.87)'
  const thickness = clamp(0.102 * unit, 0.83, 2.5)
  const chalk = (points, size = 1) => line(points, white, thickness * size)
  const arc = (x, y, r, start = 0, end = tau) =>
    chalk(
      Array.from({ length: 49 }, (_, i) => {
        const a = start + ((end - start) * i) / 48
        return [x + r * Math.cos(a), y + r * Math.sin(a)]
      })
    )
  if (tilt) {
    // Riser lines, aisles, perimeter padding and near-side light spill.
    for (const [start, end, normal] of [
      [
        [-10, -6],
        [115, -6],
        [0, -1]
      ],
      [
        [-7, -6],
        [-7, 75],
        [-1, 0]
      ],
      [
        [112, -6],
        [112, 75],
        [1, 0]
      ],
      [
        [-7, 74],
        [112, 74],
        [0, 1]
      ]
    ]) {
      const edge = (t, offset, z) => {
        const p = mix(start, end, t)
        return [p[0] + normal[0] * offset, p[1] + normal[1] * offset, z]
      }
      const far = normal[1] !== 1
      for (let layer = far ? 12 : 2; layer >= 0; layer--) {
        const dy = layer * 1.01,
          z = far ? 0.36 * layer : 0
        fill(
          [edge(0, dy, z), edge(1, dy, z), edge(1, dy + 1, z + 0.38), edge(0, dy + 1, z + 0.38)],
          layer % 5 === 0 ? '#3e5559' : layer % 2 ? '#17353b' : '#27454c'
        )
        c.setLineDash([1.1, 2.3])
        line([edge(0, dy, z + 0.2), edge(1, dy, z + 0.2)], layer % 3 ? '#acc7c650' : '#ffcc875a', 1.35)
        c.setLineDash([])
      }
      if (far) for (let j = 0; j <= 12; j++) line([edge(j / 12, 0, 0), edge(j / 12, 13, 4.7)], '#112930', 2)
    }
  }
  rect(-7, -6, 112, 74, '#205037')
  rect(-3, -2.6, 108, 70.6, '#396e35')
  rect(0, 0, 105, 68, tilt ? '#508d39' : '#216c52')
  for (let i = 0; i < 18; i += 2) {
    const x = (i * 105) / 18
    rect(x, 0, x + 105 / 18, 68, tilt ? '#d4f68320' : '#d9fcb317')
  }
  if (tilt) {
    for (let j = 0; j < 14; j += 2) rect(0, (j * 68) / 14, 105, ((j + 1) * 68) / 14, '#143d1918')
    // Narrow mower seams are fixed in world coordinates, never screen noise.
    for (let i = 1; i < 18; i++)
      line(
        [
          [(105 * i) / 18, 0],
          [(105 * i) / 18, 68]
        ],
        '#16311920',
        0.65
      )
    c.save()
    poly(
      c,
      pts([
        [-3, -2.6],
        [108, -2.6],
        [108, 70.6],
        [-3, 70.6]
      ]),
      '#00000001'
    )
    c.clip()
    c.fillStyle = fade(c, 0, 0, w, h, ['#072f3857', '#d7f98512', '#ffc6650d', '#01362b46'])
    c.fillRect(0, 0, w, h)
    let seed = 33945
    function rand() {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    for (let j = 0; j < 2; j++) {
      c.fillStyle = j ? '#feffb20c' : '#0a210818'
      for (let k = 0; k < Math.min(4600, (w * h) / 69); k++) {
        const [x, y, s] = project(rand() * 106, rand() * 69)
        if (x >= -2 && y >= -2 && x < w && y < h)
          c.fillRect(x, y, Math.max(0.58, s * 0.146), Math.max(0.32, s * 0.058))
      }
    }
    c.restore()
    for (let x = -4, i = 0; x < 109; x += 8, i++) {
      const color = ['#14354b', '#edeace', '#467480', '#e9bf67', '#102c3a'][i % 5]
      fill(
        [
          [x, -4.4],
          [x + 7.9, -4.4],
          [x + 7.9, -4.4, 1],
          [x, -4.4, 1]
        ],
        color
      )
      line(
        [
          [x + 0.2, -4.4, 1],
          [x + 7.7, -4.4, 1]
        ],
        '#d4e5db94',
        0.66
      )
    }
    for (const x of [-4, 109]) {
      for (let y = 0, i = 0; y < 68; y += 6, i++) {
        fill(
          [
            [x, y],
            [x, y + 5.9],
            [x, y + 5.9, 1],
            [x, y, 1]
          ],
          i % 4 === 0 ? '#e3e0ba' : '#244552'
        )
      }
    }
  }
  chalk([
    [0, 0],
    [105, 0],
    [105, 68],
    [0, 68],
    [0, 0]
  ])
  chalk([
    [52.5, 0],
    [52.5, 68]
  ])
  arc(52.5, 34, 9.15)
  const dot = (x, y) => {
    const p = project(x, y)
    const radius = Math.max(1, p[2] * 0.15)
    oval(c, p, radius, radius * 0.83, white)
  }
  dot(52.5, 34)
  for (const sign of [1, -1]) {
    const x = sign > 0 ? 0 : 105,
      forward = (t) => x + sign * t
    for (const y of [0, 68]) {
      const offset = y === 0 ? (sign > 0 ? 0 : 0.5 * Math.PI) : sign > 0 ? 1.5 * Math.PI : Math.PI
      arc(x, y, 1, offset, offset + Math.PI * 0.5)
      if (tilt) {
        line(
          [
            [x, y],
            [x, y, 1.55]
          ],
          '#e8efd2',
          1
        )
        fill(
          [
            [x, y, 1.55],
            [x + 0.75, y, 1.34],
            [x, y, 1.14]
          ],
          '#ffae42'
        )
      }
    }
    for (const [a, b] of [
      [16.5, 13.84],
      [5.5, 24.84]
    ])
      chalk([
        [x, b],
        [forward(a), b],
        [forward(a), 68 - b],
        [x, 68 - b]
      ])
    dot(forward(11), 34)
    const offset = sign > 0 ? 0 : Math.PI
    arc(forward(11), 34, 9.15, offset - 0.926, offset + 0.926)
    const a = 30.34,
      b = 37.66,
      z = tilt ? 2.44 : 0
    const rear = forward(-2.1)
    if (tilt) {
      const after = forward(-1.55)
      fill(
        [
          [x, a],
          [x, b],
          [rear - 0.8, b + 1.2],
          [rear - 0.8, a + 1.2]
        ],
        '#122a1e58'
      )
      fill(
        [
          [x, a, z],
          [x, b, z],
          [after, b, 2],
          [after, a, 2]
        ],
        '#e9f8ec55'
      )
      fill(
        [
          [rear, a],
          [rear, b],
          [after, b, 2],
          [after, a, 2]
        ],
        '#def4ed33'
      )
      for (let j = 0; j <= 16; j++) {
        const y = a + ((b - a) * j) / 16
        line(
          [
            [x, y, z],
            [after, y, 2],
            [rear, y]
          ],
          '#ffffff86',
          0.55
        )
      }
      for (let j = 0; j < 6; j++) {
        const q = j / 6,
          xx = rear * (1 - q) + after * q
        line(
          [
            [xx, a, q * 2],
            [xx, b, q * 2]
          ],
          '#e5eee783',
          0.52
        )
      }
      for (const y of [a, b])
        line(
          [
            [x, y, z],
            [after, y, 2],
            [rear, y],
            [x, y]
          ],
          '#efefebca',
          1
        )
    } else
      chalk([
        [x, a],
        [rear, a],
        [rear, b],
        [x, b]
      ])
    const posts = [
      [x, a],
      [x, a, z],
      [x, b, z],
      [x, b]
    ]
    line(posts, '#13312588', thickness + 2)
    line(posts, '#ffffff', thickness + 1.05)
  }
  c.restore()
}

export function paintStadium(canvas, ctx, project, w, h, tilt) {
  const key = project.key && [canvas.width, canvas.height, project.key].join(':')
  // Only cache fixed cameras. A close tracking camera has no stable key.
  if (!key || !canvas.ownerDocument || ctx.canvas !== canvas) return stadium(ctx, project, w, h, tilt)
  let old = cache.get(canvas)
  if (!old || old.key !== key) {
    const bg = old?.bg || canvas.ownerDocument.createElement('canvas')
    bg.width = canvas.width
    bg.height = canvas.height
    const c = bg.getContext('2d')
    c.setTransform(bg.width / w, 0, 0, bg.height / h, 0, 0)
    stadium(c, project, w, h, tilt)
    old = { key, bg }
    cache.set(canvas, old)
  }
  ctx.drawImage(old.bg, 0, 0, w, h)
}

// Local offsets are in model metres. Only the replay moves the origin.
// Use the support leg to shift the pelvis, and solve each knee in the
// sagittal plane between the hip and the recovering or planted ankle.
function playerFrame(project, p, row, body, pose) {
  const [, , , left, top, right, bottom, x, y] = p
  const base = project(x, y)
  const scale = clamp(12 / Math.max(1, base[2]), 1, 3.5)
  const px = base[2] * scale
  const [a, b] = project.right || [1, 0]
  const speed = body?.speed || 0
  const moving = speed ? body.moving : 0
  const run = moving * clamp(speed / 6, 0, 1)
  const rig = body?.skeleton
  const amount = rig?.weight ?? moving
  const dx = rig ? Math.cos(rig.angle) : moving ? body.vx / speed : 0
  const dy = rig ? Math.sin(rig.angle) : moving ? body.vy / speed : 0
  const side = amount * (dx * a + dy * b)
  const front = amount * (dy * a - dx * b)
  // Keep the stance open as a slow runner blends back to rest. In
  // particular, opposing forward vectors can cancel at half speed.
  const across = 1 - amount + front
  const breadth = Math.abs(front) + 1 - amount
  const lateral = front < 0 ? -breadth : breadth
  const phase = moving ? (body.phase ?? 0) : 0
  const wave = Math.sin(phase),
    lift = Math.cos(phase)
  const shift = lift * moving * 0.061
  const bob = moving * (wave * wave * (0.052 + 0.065 * run) - 0.07)
  const lean = 0.05 + 0.19 * run
  const pos = (l, z, d = 0) => project(x + scale * (a * l - b * d), y + scale * (b * l + a * d), scale * z)
  function joint(i, l, z, along) {
    let natural = pos(l * lateral + side * along, z, across * along - l * side)
    if (rig) natural = mix(natural, rig.project(project, scale, i, x, y), rig.weight)
    if (!pose) return natural
    const measured = body?.pose?.[i]
    if (measured) return mix(natural, pos(measured[0], measured[1]), measured[2] * (i >= 8 ? 0.89 : 0.8))
    const j = 1 + i * 3,
      height = bottom - top
    if (!body && row && row[j + 2] >= 24 && height >= 18) {
      const dx = (row[j] - (left + right) / 2) / height,
        dy = (bottom - row[j + 1]) / height
      if (Math.abs(dx) < 0.86 && dy >= -0.1 && dy <= 1.15) return pos(1.85 * dx, Math.max(0.06, 1.85 * dy))
    }
    return natural
  }
  const limbs = (rig ? [1, -1] : [-1, 1]).map((s, i) => {
    const swing = -s * wave * moving
    const step = moving ? (-s * wave * body.stride) / scale : 0
    const recovery = Math.max(0, -s * lift)
    const foot = 0.098 + moving * recovery * (0.17 + 0.22 * run)
    const rise = 0.94 + bob - foot
    const reach = Math.hypot(step, rise)
    const bend = Math.sqrt(Math.max(0, 0.48 ** 2 - reach ** 2 / 4)) / reach
    const pump = swing * (0.16 + 0.18 * run)
    const shoulder = joint(i, s * 0.25 + shift * 0.48, 1.54 + bob - 0.05 * run, lean - 0.095 * swing)
    const elbow = joint(i + 2, s * 0.348 + shift, 1.21 + bob + moving * 0.066, lean - pump * 0.74 - 0.09)
    const wrist = joint(
      i + 4,
      s * 0.412 + shift,
      0.97 + bob + moving * (0.24 - 0.17 * swing),
      lean - pump + 0.11 + 0.11 * run
    )
    const hip = joint(i + 6, s * 0.154 + shift, 0.94 + bob, swing * 0.036)
    const knee = joint(i + 8, s * 0.18 + shift * 0.5, foot + rise / 2 + step * bend, step / 2 + rise * bend)
    const ankle = joint(i + 10, s * 0.192, foot, step)
    return { shoulder, elbow, wrist, hip, knee, ankle, s, recovery: recovery * moving, depth: -side * s }
  })
  const neck = mix(limbs[0].shoulder, limbs[1].shoulder, 0.5)
  const waist = mix(limbs[0].hip, limbs[1].hip, 0.5)
  return { base, px, side, across, lateral, neck, waist, limbs }
}

// A spherical cap and overlapping locks keep the head readable down to
// a few pixels. Turn the face out of view as the runner turns upfield.
function portrait(c, head, px, side, front, id, edge) {
  const at = (x, y) => [head[0] + x * px, head[1] + y * px]
  const spot = (x, y, w, h, color, angle = 0) => oval(c, at(x, y), px * w, px * h, color, null, 1, angle)
  const hair = ['#392334', '#633a2a', '#252236'][id % 3]
  const light = tint(hair, 0.24)
  const ink = '#19192c'
  const cap = fade(c, ...at(-0.1, -0.32), ...at(0.05, 0.16), [light, hair, ink])
  oval(c, head, px * 0.349, px * 0.335, cap, ink, edge)
  const face = clamp(1.34 + front * 1.86, 0, 1)
  if (face > 0) {
    const cx = side * (0.117 + (1 - face) * 0.19),
      cy = 0.075
    const skin = fade(c, ...at(-0.09, -0.11), ...at(0.08, 0.33), ['#fff1c0', '#ffbc87', '#ca6d48'])
    spot(cx, cy, 0.31 * face - 0.055 * side * side * face, 0.252 * Math.sqrt(face), skin)
    for (const s of [-1, 1]) {
      if (s * side < 0.75) spot(s * 0.311, 0.089, 0.056, 0.075, '#ef996b')
      const x = cx + 0.058 * side + s * 0.133 * face
      const visible = clamp(1.65 - 1.8 * s * side, 0, 1) * Math.sqrt(face)
      if (visible < 0.43) continue
      spot(x, 0.106, 0.046 * visible, 0.069 * Math.sqrt(face), ink)
      if (px > 15) {
        spot(x - 0.009, 0.081, 0.014 * visible, 0.017 * face, '#ffffff')
        spot(x, 0.195, 0.05 * visible, 0.022 * face, '#fa836c')
        spot(x, 0.013, 0.057 * visible, 0.015 * face, hair, -s * 0.22)
      }
    }
    if (px > 10 && face > 0.68) {
      const x = cx + 0.089 * side
      poly(
        c,
        [at(x - 0.045, 0.206), at(x, 0.226), at(x + 0.045, 0.206)],
        null,
        '#823d34',
        Math.max(0.56, px * 0.019)
      )
    }
  }
  const part = id % 2 ? 1 : -1
  spot(0, -0.16, 0.31, 0.177, cap)
  spot(-part * 0.118, -0.108, 0.214, 0.128, cap, -part * 0.42)
  spot(part * 0.184, -0.102, 0.153, 0.104, cap, part * 0.66)
  if (id % 3 === 0) {
    for (const x of [-0.2, -0.072, 0.08, 0.21]) spot(x, -0.273 + 1.21 * x * x, 0.118, 0.114, cap)
  } else if (id % 3 === 1) {
    spot(part * 0.079, -0.286, 0.151, 0.074, cap, -part * 0.44)
  }
  spot(-0.127, -0.215, 0.103, 0.035, '#ffffff3d', -0.47)
}

export function playerRig(c, project, p, row, color, ring, body, pose = true) {
  const { base, px, side, across, lateral, neck, waist, limbs } = playerFrame(project, p, row, body, pose)
  const mid = mix(neck, waist, 0.5)
  const keeper = p[2] === 'keeper',
    ref = p[2] === 'ref'
  const edge = Math.max(0.65, px * 0.042)
  const ink = '#101d2b',
    skin = '#f6aa76'
  const lower = tint(color, -0.44),
    bright = tint(color, 0.41)
  const shorts = ref ? '#151b21' : tint(color, -0.58)
  const trim = keeper || ref ? '#ffe369' : '#fff9e4'
  const offset = (q, x, y) => [q[0] + px * x, q[1] + px * y]
  const head = offset(neck, 0.081 * side, -0.301 + 0.039 * across)
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  oval(c, offset(base, 0.29, 0.058), 0.86 * px, 0.22 * px, '#071e1e45', null, 1, 0.19)
  oval(c, base, 0.46 * px, 0.15 * px, '#10241177')
  if (ring) {
    oval(c, base, 0.79 * px, 0.39 * px, '#10372838', '#112d2b', 3.2)
    oval(c, base, 0.79 * px, 0.39 * px, null, ring, 1.7)
  }
  const limb = (a, b, width, fill) => {
    poly(c, [a, b], null, ink, width * px + edge)
    poly(c, [a, b], null, fill, width * px)
  }
  function arm({ shoulder, elbow, wrist }) {
    limb(shoulder, elbow, 0.171, keeper ? lower : skin)
    limb(elbow, wrist, 0.149, keeper ? color : skin)
    const cuff = mix(shoulder, elbow, 0.61)
    const sleeve =
      px < 15 ? color : fade(c, ...offset(cuff, -0.11, 0), ...offset(cuff, 0.11, 0), [bright, color, lower])
    limb(shoulder, cuff, 0.239, sleeve)
    poly(c, [offset(cuff, -0.07, 0), offset(cuff, 0.07, 0)], null, trim, px * 0.045)
    oval(
      c,
      wrist,
      px * (keeper ? 0.15 : 0.096),
      px * (keeper ? 0.149 : 0.102),
      keeper ? '#fffcdd' : skin,
      ink,
      edge * 0.65
    )
    if (keeper) oval(c, offset(wrist, 0, 0.048), px * 0.112, px * 0.043, '#ffb53c')
  }
  // Soft silhouette centred on the same torso point used for picking.
  c.beginPath()
  c.arc(mid[0], mid[1], Math.max(3.25, px * 0.335), 0, tau)
  c.fillStyle = '#0b1b2454'
  c.fill()
  limbs.sort((a, b) => a.depth - b.depth)
  arm(limbs[0])
  for (const { hip, knee, ankle, s, recovery } of limbs) {
    limb(knee, ankle, 0.169, keeper ? bright : '#fffbea')
    limb(knee, mix(knee, ankle, 0.32), 0.183, color)
    limb(hip, knee, 0.197, skin)
    limb(hip, mix(hip, knee, 0.57), 0.268, shorts)
    let toe = offset(ankle, 0.181 * side + s * 0.072 * lateral, 0.035 + 0.085 * across + 0.082 * recovery)
    if (body?.skeleton) {
      const rig = body.skeleton
      const i = s === 1 ? 10 : 11
      const at = (j) => rig.project(project, px / base[2], j, p[7], p[8])
      const a = at(i),
        b = at(i + 2)
      toe = mix(toe, [ankle[0] + 1.3 * (b[0] - a[0]), ankle[1] + 1.3 * (b[1] - a[1])], rig.weight)
    }
    limb(ankle, toe, 0.183, ink)
    poly(c, [offset(ankle, 0, 0.052), offset(toe, 0, 0.052)], null, '#ff9752', px * 0.055)
    if (px > 13)
      poly(c, [offset(ankle, -0.036, -0.038), offset(ankle, 0.036, -0.038)], null, '#e5edf7', px * 0.036)
  }
  limb(limbs[0].hip, limbs[1].hip, 0.24, shorts)
  const r = 0.326 - 0.068 * side * side
  const shirt = [
    offset(neck, -r, 0),
    offset(neck, 0, -0.085),
    offset(neck, r, 0),
    offset(waist, r * 0.83, 0),
    offset(waist, 0, 0.035),
    offset(waist, -r * 0.83, 0)
  ]
  poly(
    c,
    shirt,
    fade(c, ...offset(mid, -r, 0), ...offset(mid, r, 0), [lower, bright, color, color, lower]),
    ink,
    edge
  )
  const stripe = (t, w, fill) =>
    poly(c, [mix(shirt[0], shirt[5], t), mix(shirt[2], shirt[3], t)], null, fill, w * px)
  stripe(0.89, 0.041, bright)
  if (keeper || ref) stripe(0.46, 0.097, trim)
  else if (px > 15) oval(c, offset(mid, 0.12, 0), px * 0.052, px * 0.062, trim)
  poly(c, [offset(neck, -0.17, 0), offset(neck, 0, 0.139), offset(neck, 0.17, 0)], null, trim, px * 0.056)
  arm(limbs[1])
  portrait(c, head, px, side, across, Math.abs(p[0]) || 0, edge)
  c.restore()
  // Include raised arms in the exclusion area used by names and tactics.
  let top = head[1] - 0.41 * px,
    radius = px * 0.59
  for (const { elbow, wrist } of limbs) {
    top = Math.min(top, elbow[1] - px * 0.12, wrist[1] - px * 0.16)
    radius = Math.max(radius, Math.abs(wrist[0] - mid[0]) + px * 0.16, Math.abs(elbow[0] - mid[0]) + px * 0.12)
  }
  return { mid, top, radius, base }
}

export function ballMarker(c, p, unit, estimated = false) {
  const r = clamp(unit * 0.125, 4.1, 8.2)
  c.save()
  oval(c, [p[0] + r * 0.45, p[1] + r * 0.58], 1.16 * r, 0.66 * r, '#102c2aa6')
  oval(c, p, r + 3.4, r + 3.4, '#ffff7536', '#263610bc', 2.4)
  if (estimated) c.setLineDash([3, 2])
  oval(c, p, r + 3.4, r + 3.4, null, estimated ? '#ffcf86' : '#f5ff63', 1.4)
  if (estimated) c.setLineDash([])
  oval(
    c,
    p,
    r,
    r,
    fade(c, p[0] - r, p[1] - r, p[0] + r, p[1] + r, ['#ffffff', '#fafaf5', '#a4b4ab']),
    '#14241e',
    0.92
  )
  const around = (a, scale) => [p[0] + r * Math.cos(a) * scale, p[1] + r * Math.sin(a) * scale]
  const star = Array.from({ length: 5 }, (_, i) => around((i * tau) / 5 + 0.2, 0.385))
  poly(c, star, '#103242')
  for (let i = 0; i < 5; i++) {
    const a = (i * tau) / 5 + 0.2
    poly(c, [star[i], around(a, 0.79)], null, '#43596999', r * 0.079)
    poly(c, [around(a - 0.29, 1), around(a, 0.72), around(a + 0.29, 1)], '#113039')
  }
  oval(c, [p[0] - r * 0.33, p[1] - r * 0.46], r * 0.27, r * 0.13, '#ffffffbe', null, 1, -0.48)
  c.restore()
}

// Try last frame's slot first. A one-frame overlap should not cause a tag
// to oscillate between two sides of its player or pass line.
function placements(values, slots, key) {
  const last = slots?.previous?.get(key)
  const choices = [...values.entries()]
  if (last > 0 && last < choices.length) choices.unshift(...choices.splice(last, 1))
  return choices
}

export function playerLabel(c, w, h, hit, other, slots) {
  const { cx, cy, top, text, color } = hit
  c.save()
  if (hit.alpha != null) c.globalAlpha = Math.max(0, Math.min(1, (hit.alpha - 0.42) / 0.44))
  c.font = 'bold ' + (w > 530 ? '12px' : '10px') + ' "Apple SD Gothic Neo","Malgun Gothic",system-ui'
  const width = Math.max(22, Math.min(96, c.measureText(text).width + 10)),
    height = w > 530 ? 19 : 16
  for (const [slot, [dx, dy]] of placements(
    [
      [0, -height - 4],
      [0, -height * 2 - 5],
      [width * 0.82, -height],
      [width * -0.82, -height],
      [0, height * 0.5 + 4]
    ],
    slots,
    hit.idx
  )) {
    const x = clamp(cx - width / 2 + dx, 3, w - width - 3),
      y = (dy < 0 ? top : cy) + dy
    if (
      y < 2 ||
      y + height > h - 3 ||
      other.some((q) => x < q.x + q.w + 3 && x + width + 3 > q.x && y < q.y + q.h + 1 && y + height + 1 > q.y)
    )
      continue
    if (dx || dy < -height - 5)
      poly(
        c,
        [
          [cx, top],
          [x + width / 2, y + height / 2]
        ],
        null,
        '#fbffffa3',
        0.88
      )
    c.fillStyle = '#0a2228ec'
    c.beginPath()
    if (c.roundRect) c.roundRect(x, y, width, height, 4)
    else c.rect(x, y, width, height)
    c.fill()
    c.fillStyle = color
    c.fillRect(x + 2, y + 3, 2, height - 6)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = 'white'
    c.fillText(text, x + width * 0.5 + 1, y + height * 0.51, width - 7)
    other.push({ x, y, w: width, h: height })
    slots?.current.set(hit.idx, slot)
    break
  }
  c.restore()
}

function halo(c, project, point, r, tint, edge) {
  const ring = Array.from({ length: 41 }, (_, i) =>
    project(point[0] + r * Math.cos((i * tau) / 40), point[1] + r * Math.sin((i * tau) / 40))
  )
  poly(c, ring, tint, edge, 1.2)
}
function arrow(c, ps, color, dashed = false) {
  if (ps.length < 2) return
  const end = ps.at(-1),
    prev = ps.at(-2)
  const length = Math.hypot(end[0] - ps[0][0], end[1] - ps[0][1])
  if (length < 6) return
  if (dashed) c.setLineDash([5, 4])
  poly(c, ps, null, '#10343299', 4)
  poly(c, ps, null, color, 2)
  if (dashed) c.setLineDash([])
  const a = Math.atan2(end[1] - prev[1], end[0] - prev[0])
  const unit = clamp(length * 0.18, 4, 10)
  const wing = (angle) => [end[0] - Math.cos(a + angle) * unit, end[1] - Math.sin(a + angle) * unit]
  poly(c, [wing(-0.43), end, wing(0.43)], color, '#0e363577', 0.75)
}

// Draw the actual preceding path as solid segments. A dashed line is the
// connection between pass endpoints, not an interpolation over missing video.
export function markTactics(c, project, layer, showBall, showPeople) {
  if (!layer) return
  const { routes, runs, wall, pressure } = layer
  c.save()
  c.lineJoin = 'round'
  c.lineCap = 'round'
  const map = (p) => project(...p)
  if (wall && showPeople) {
    const [gx, gy] = wall.goal
    if (showBall) poly(c, [wall.ball, [gx, gy - 3.66], [gx, gy + 3.66]].map(map), '#ffdf472e', '#fffb957d', 0.95)
    const row = wall.points.map(map)
    poly(c, row, null, '#55221170', 10)
    poly(c, row, null, '#ffb365bc', 6)
    for (const p of wall.points) halo(c, project, p, 0.96, '#ffd49217', '#ffc477')
  }
  if (pressure && showPeople) {
    c.setLineDash([4, 4])
    halo(c, project, pressure.point, 6, '#f6b03715', '#ffe4979c')
    if (pressure.rivals.length)
      poly(c, [map(pressure.point), map(pressure.rivals[0].point)], null, '#ffcf91e6', 1.5)
    c.setLineDash([])
    for (const p of pressure.rivals) halo(c, project, p.point, 1.05, '#ec86532d', '#ffaf77')
  }
  if (showPeople) for (const run of runs || []) arrow(c, run.map(map), '#8afffe')
  if (showPeople) for (const run of layer.defenders || []) arrow(c, run.map(map), '#ffad6a')
  if (showBall)
    for (const route of routes || []) {
      arrow(c, [map(route.a), map(route.b)], '#ffea7a', true)
      halo(c, project, route.a, 0.47, '#173d39b5', '#ffea7a')
    }
  c.restore()
}

// Reserve the body, name-tag and ball hit areas first. A small board can omit
// a measurement label without losing the corresponding detail below it.
export function tacticalLabels(c, project, w, h, layer, occupied, showBall, showPeople, slots) {
  if (!layer) return
  c.save()
  c.font = 'bold ' + (w > 570 ? '12' : '10') + 'px "Apple SD Gothic Neo","Malgun Gothic",system-ui'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const height = w > 570 ? 19 : 16
  function tag(a, b, label, color, arrow = false, key = label) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < 10) return
    const u = (b[0] - a[0]) / len,
      v = (b[1] - a[1]) / len
    const width = Math.max(height, Math.ceil(c.measureText(label).width) + 10) + (arrow ? 9 : 0)
    const fractions = [0.48, 0.33, 0.64, 0.21, 0.77]
    const offsets = [0.93, -0.93, 1.64, -1.64, 2.3, -2.3]
    const cases = fractions.flatMap((f) => offsets.map((k) => [f, height * k]))
    for (const [slot, [fraction, offset]] of placements(cases, slots, key)) {
      const q = mix(a, b, fraction)
      const x = q[0] - v * offset - width / 2,
        y = q[1] + u * offset - height / 2
      if (x < 4 || x + width > w - 4 || y < 3 || y + height > h - 3) continue
      if (
        occupied.some((r) => x < r.x + r.w + 3 && x + width + 3 > r.x && y < r.y + r.h + 2 && y + height + 2 > r.y)
      )
        continue
      const cx = x + width / 2,
        cy = y + height / 2
      poly(c, [q, [cx, cy]], null, '#1226269a', 2.6)
      poly(c, [q, [cx, cy]], null, color, 1.1)
      c.fillStyle = '#0a2627ed'
      c.beginPath()
      if (c.roundRect) c.roundRect(x, y, width, height, height * 0.48)
      else c.rect(x, y, width, height)
      c.fill()
      c.strokeStyle = color
      c.lineWidth = 1
      c.stroke()
      c.fillStyle = color
      c.fillText(label, cx - (arrow ? 4.6 : 0), cy + 0.24)
      if (arrow) {
        const end = cx + width / 2 - 9
        poly(
          c,
          [
            [end + u * 4.5, cy + v * 4.5],
            [end - u * 3.5 - v * 3, cy - v * 3.5 + u * 3],
            [end - u * 3.5 + v * 3, cy - v * 3.5 - u * 3]
          ],
          color
        )
      }
      occupied.push({ x, y, w: width, h: height })
      slots?.current.set(key, slot)
      return
    }
  }
  if (showBall && showPeople) {
    let number = 0
    for (const p of layer.routes || []) {
      const label = (p.pass ? 'P' + ++number : '전환') + (w > 600 ? '  ' + p.length.toFixed(1) + 'm' : '')
      tag(project(...p.a), project(...p.b), label, '#ffea7a', true)
    }
  }
  const enemy = layer.pressure?.rivals[0]
  if (showPeople && enemy && w >= 390) {
    tag(
      project(...layer.pressure.point),
      project(...enemy.point),
      enemy.d.toFixed(1) + 'm',
      '#ffcea1',
      false,
      'gap-' + layer.pressure.id + '-' + enemy.id
    )
  }
  if (showPeople && layer.wall) {
    const edge = layer.wall.points
    tag(project(...edge[0]), project(...edge.at(-1)), '수비벽 ' + edge.length + '명', '#ffcea1')
  }
  c.restore()
}
