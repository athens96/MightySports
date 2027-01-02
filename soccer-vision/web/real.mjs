// A sideline lens in metres. Framing and facing ease between samples. Every joint and
// contact shadow is reconstructed from the current media-time sample.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const tau = 2 * Math.PI

export function broadcastCamera(w, h, { ball, players, pointed, owner, liveFeed }, previous, dt, route) {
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
  // Keep the goal in the crop for a group in the box, even after the
  // ball has passed it. The posts are geometry, never tracking samples.
  const goal = [0, 105].find((end) => {
    const near = (x, y) => Math.abs(x - end) <= 22 && Math.abs(y - 34) <= 19
    return (
      route?.filter(([u, v]) => near(u, v)).length >= 2 ||
      (target && Math.abs(target[0] - end) < 32 && rows.filter((a) => near(a[7], a[8])).length >= 5)
    )
  })
  let setup
  let anchors = route
  if (goal != null) {
    // Preserve the original owner's framing through a short release. Use
    // only their current track and discard it on a cut or disappearance.
    const prior = previous?.setup
    const retained = prior?.goal === goal && prior.remaining > dt && rows.find((a) => a[0] === prior.id)
    const current = rows.find((a) => a[0] === owner)
    if (retained || current) {
      setup =
        retained && current !== retained
          ? { ...prior, remaining: prior.remaining - dt }
          : { goal, id: current[0], remaining: 1.15 }
    }
    anchors = [...(route ?? []), [goal, 30.34], [goal, 37.66]]
    if (target) anchors.push(target)
    if (setup) anchors.push((retained || current).slice(7))
  }
  // A loose ball can be farther from play than half a close-up. Frame
  // the chase using current tracks only, including the keeper near goal.
  const action = ball ?? (goal != null ? [goal, 34] : null)
  let separation
  if (action && rows.length) {
    const distance = (p) => Math.hypot(p[7] - action[0], p[8] - action[1])
    const nearest = rows.sort((a, b) => distance(a) - distance(b))
    const keeper = nearest.find(
      (p) => p[2] === 'keeper' && distance(p) < 25 && Math.min(p[7], 105 - p[7]) < 17 && Math.abs(p[8] - 34) < 16
    )
    const radius = distance(nearest[0])
    if (ball) separation = radius
    if (radius > 9 || keeper || goal != null) {
      const chase = nearest.filter((p) => p[2] !== 'keeper' && distance(p) <= Math.max(22, radius + 8))
      anchors = [...(anchors ?? []), action, ...chase.slice(0, 3).map((p) => p.slice(7))]
      if (keeper || !chase.length) anchors.push((keeper ?? nearest[0]).slice(7))
    }
  }
  // Convert the vertical margin to field depth for wider viewports.
  const depthInset = Math.min(0.46, (0.38 * h) / (0.475 * w))
  if (anchors) {
    const xs = anchors.map((a) => a[0]),
      ys = anchors.map((a) => a[1])
    x = (Math.min(...xs) + Math.max(...xs)) / 2
    y = (Math.min(...ys) + Math.max(...ys)) / 2
    const yaw = (52.5 - x) * 0.006
    if (goal != null) {
      const back = goal === 0 ? -2.3 : 107.3
      anchors.push([back, 30.34], [back, 37.66])
    }
    span = goal == null ? 26 : 30
    for (const [u, v] of anchors) {
      const right = (u - x) * Math.cos(yaw) + (v - y) * Math.sin(yaw)
      const depth = (v - y) * Math.cos(yaw) - (u - x) * Math.sin(yaw)
      span = Math.max(span, (Math.max(Math.abs(right) / 0.4, Math.abs(depth) / depthInset) * 84) / (84 - 0.88 * depth))
    }
  }
  // Compensate for zoom lag as the ball runs away from the nearest player.
  // Ignore discontinuous detections and changes of shot.
  if (separation > 6 && previous?.separation != null && dt > 0) {
    const speed = (separation - previous.separation) / dt
    if (speed > 0 && speed <= 38) span = Math.max(span, (separation + speed * 0.4) / 0.8)
  }
  // Hold the lens through a brief loss without drawing a stale ball.
  const gap = ball ? 0 : (previous?.gap ?? Infinity) + dt
  if (!target && !anchors && gap < 0.46) {
    x = previous.x
    y = previous.y
    span = previous.span
  }
  const travel = previous ? previous.span * 0.85 * dt : 0
  if (previous) {
    // Bound travel and zoom in fractions of the visible width per second.
    const distance = Math.hypot(x - previous.x, y - previous.y)
    const pan = Math.min(-Math.expm1(-dt / 0.19), travel / Math.max(0.001, distance))
    x = previous.x + (x - previous.x) * pan
    y = previous.y + (y - previous.y) * pan
    const zoom = Math.log(span / previous.span) * -Math.expm1(-dt / 0.4)
    span = previous.span * Math.exp(clamp(zoom, -dt * 0.9, dt * 0.9))
  }
  // Fit the visible ball after smoothing, in lens space. Scale only the
  // offset that would carry it outside the inset, not the whole viewport.
  for (let i = 0; ball && i < 3; i++) {
    const yaw = (52.5 - x) * 0.006
    const dx = ball[0] - x,
      dy = ball[1] - y
    const side = dx * Math.cos(yaw) + dy * Math.sin(yaw)
    const depth = dy * Math.cos(yaw) - dx * Math.sin(yaw)
    const limit = Math.max(Math.abs(side) / 0.41, Math.abs(depth) / (depthInset + 0.01)) / span + (0.88 * depth) / 84
    if (limit <= 1) break
    x = ball[0] - dx / limit
    y = ball[1] - dy / limit
  }
  // A distant detection after a gap can pull the lens across the pitch
  // in one tick. Keep limiting the final fit until it catches up, even
  // if the next frames confirm the new location. Continuous kicks retain
  // the usual inset. Use the same jump threshold as the ball track.
  let catchingUp = false
  const live = liveFeed?.growing && previous?.liveFeed === liveFeed
  if (ball && previous && (live || rows.some((p) => p !== key))) {
    const last = previous.ball
    if (previous.catchingUp || !last || Math.hypot(ball[0] - last[0], ball[1] - last[1]) > 0.68 + 38 * dt) {
      const distance = Math.hypot(x - previous.x, y - previous.y)
      if (distance > travel + 1e-9) {
        x = previous.x + (x - previous.x) * (travel / distance)
        y = previous.y + (y - previous.y) * (travel / distance)
        catchingUp = true
      }
    }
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
  const headings = new Map()
  project.facing = (id, angle) => {
    const old = previous?.headings.get(id)
    if (old != null) {
      const turn = Math.atan2(Math.sin(angle - old), Math.cos(angle - old))
      angle = old + clamp(turn * -Math.expm1(-dt / 0.11), -9 * dt, 9 * dt)
    }
    headings.set(id, angle)
    return angle
  }
  project.framing = { x, y, span, headings, setup, gap, separation, liveFeed, ball, catchingUp }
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

function goal(ctx, p, x, sign, pulse) {
  const front = (y, z) => p(x, y, z)
  // Only the free mesh flexes. Leave posts and attachment rails fixed.
  const back = (y, z) => {
    const bow = pulse * Math.cos((y - 34) * Math.PI / 7.32) * Math.sin(z * Math.PI / 2.44)
    return p(x - sign * (2.3 - 0.38 * z + bow), y, z)
  }
  const white = '#fafff8'
  const net = '#eaf6ffd1'
  const a = 30.34,
    b = 37.66,
    h = 2.44
  line(ctx, [front(a, 0), back(a, 0), back(b, 0), front(b, 0)], '#142f2438', 1, true)
  const shadow = (y) => p(x + h * 0.39, y + h * 0.42)
  const frameShadow = [front(a, 0), shadow(a), shadow(b), front(b, 0)]
  line(ctx, frameShadow, '#11322729', 3.4)
  line(ctx, frameShadow, '#11272545', 1.7)
  for (let i = 0; i <= 28; i++) {
    const y = a + ((b - a) * i) / 28
    line(ctx, [shadow(y), back(y, 0)], '#12282124', 0.55)
    const strand = pulse ? Array.from({ length: 11 }, (_, j) => back(y, h * (1 - j / 10))) : [back(y, h), back(y, 0)]
    line(ctx, [front(y, h), ...strand], net, 0.43)
  }
  for (let i = 0; i <= 10; i++) {
    const z = (h * i) / 10
    const strand = pulse ? Array.from({ length: 29 }, (_, j) => back(a + (b - a) * j / 28, z)) : [back(a, z), back(b, z)]
    line(ctx, [front(a, z), ...strand, front(b, z)], net, 0.52)
  }
  for (let n = 1; n < 7; n++) {
    const d = n / 7
    for (const y of [a, b]) line(ctx, [p(x - sign * 1.37 * d, y, h), p(x - sign * 2.3 * d, y)], net, 0.42)
    line(ctx, [p(x - sign * 1.37 * d, a, h), p(x - sign * 1.37 * d, b, h)], net, 0.42)
  }
  for (const y of [a, b]) line(ctx, [front(y, h), back(y, h), back(y, 0), front(y, 0)], '#e0eee3', 1.2)
  const frame = [front(a, 0), front(a, h), front(b, h), front(b, 0)]
  line(ctx, frame, '#17362b80', 3.4)
  line(ctx, frame, '#c4d0d0', 2.55)
  line(
    ctx,
    frame.map(([u, v]) => [u - 0.42, v - 0.52]),
    white,
    1.3
  )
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

export function paintGrass(ctx, p, w, h, end, pulse = 0) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.fillStyle = gradient(ctx, 0, 0, 0, h, '#162836', '#385145', '#173730')
  ctx.fillRect(0, 0, w, h)
  const quad = (x, y, u, v, ink) => line(ctx, [p(x, y), p(u, y), p(u, v), p(x, v)], ink, 1, true)
  // Recessed perimeter boards with a lit upper lip, beyond the run-off.
  for (const x of [-5, 110]) {
    for (let y = -5; y < 73; y += 6) {
      const a = p(x, y),
        b = p(x, y + 6),
        top = p(x, y, 1),
        end = p(x, y + 6, 1)
      line(ctx, [a, b, end, top], y % 12 === 1 ? '#31728c' : '#235467', 1, true)
      line(ctx, [top, end], '#b3dae0', 1.1)
      line(ctx, [a, top], '#163539', 1.2)
    }
  }
  for (const y of [-5, 73]) {
    line(ctx, [p(-5, y), p(110, y), p(110, y, 1), p(-5, y, 1)], '#264e62', 1, true)
    line(ctx, [p(-5, y, 1), p(110, y, 1)], '#bcdae0', 1.05)
  }
  quad(-5, -5, 110, 73, '#346b39')
  for (let i = 0; i < 18; i++) quad((i * 105) / 18, 0, ((i + 1) * 105) / 18, 68, i % 2 ? '#59963b' : '#488637')
  for (let y = 0; y < 68; y += 8) quad(0, y, 105, y + 4, '#e2ffba09')
  // Faint, fixed wear in front of each goal. Seeded in pitch space to
  // avoid screen-space shimmer during a pan.
  for (const end of [0, 105]) {
    const [u, v] = p(end, 34)
    if (u < -130 || u > w + 130 || v < -120 || v > h + 120) continue
    for (let i = 1; i <= 95; i++) {
      const [a, b, k] = p(
        end + (end ? -1 : 1) * (0.3 + (((i * 37) % 97) / 97) ** 2 * 5),
        34 + 5 * Math.sin(i * 11.47) * ((i % 29) / 29)
      )
      oval(ctx, [a, b], k * (0.08 + 0.027 * (i % 9)), k * 0.063, i % 3 ? '#ccba6b20' : '#26382522')
    }
  }
  ctx.fillStyle = gradient(ctx, 0, 0, w * 0.45, h, '#163c4073', '#edffae1a', '#123b304a')
  ctx.fillRect(0, 0, w, h)
  const lights = ctx.createRadialGradient(w * 0.52, h * 0.43, h * 0.16, w * 0.52, h * 0.43, w * 0.66)
  lights.addColorStop(0, '#ffffb60d')
  lights.addColorStop(1, '#091d2b5c')
  ctx.fillStyle = lights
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
    if (left > -100 && left < w + 100 && top > -100 && top < h + 100) goal(ctx, p, x, sign, x === end ? pulse : 0)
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
  const rig = body?.skeleton
  const facing = p.facing(
    id,
    moving > 0.15
      ? Math.atan2(body.vy, body.vx)
      : ball
        ? Math.atan2(ball[1] - y, ball[0] - x)
        : side === 'H'
          ? 0.28
          : Math.PI - 0.28
  )
  const heading = rig
    ? facing + rig.weight * Math.atan2(Math.sin(rig.angle - facing), Math.cos(rig.angle - facing))
    : facing
  const c = Math.cos(heading),
    s = Math.sin(heading)
  const joint = (f, l, z) => p(x + (c * f - s * l) * scale, y + (s * f + c * l) * scale, z * scale)
  const phase = body?.phase ?? 0
  const step = Math.sin(phase),
    swing = Math.cos(phase)
  const ready = role === 'keeper' && ball ? clamp((17 - Math.hypot(ball[0] - x, ball[1] - y)) / 12, 0, 1) * (1 - moving) : 0
  const lean = 0.06 + moving * 0.15 + ready * 0.08
  const pelvis = 0.92 - ready * 0.13 + moving * (0.06 * step * step - 0.045)
  const skin = ['#bd8364', '#e5ac87', '#955b40'][id % 3] ?? '#bd8364'
  const shorts = role === 'ref' ? '#1a2026' : side === 'H' ? '#eef4ef' : '#1f3142'
  const sock = side === 'H' ? kit : '#ecf1f5'
  const sides = c * p.right[0] + s * p.right[1] > 0 ? [-1, 1] : [1, -1]
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  const limb = (a, b, width, ink) => line(ctx, [a, b], ink, unit * width)
  const shift = ([u, v], dx, dy) => [u + unit * dx, v + unit * dy]
  const between = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
  // Taper a section along the projected bone. The rim stays on the
  // floodlit side when the limb rotates past the camera.
  function section(a, b, top, bottom, ink) {
    const length = Math.hypot(a[0] - b[0], a[1] - b[1])
    if (length < unit * 0.045) return oval(ctx, a, unit * top, unit * top, ink)
    const dx = (b[1] - a[1]) / length,
      dy = (a[0] - b[0]) / length
    const path = [
      shift(a, -dx * top, -dy * top),
      shift(a, dx * top, dy * top),
      shift(b, dx * bottom, dy * bottom),
      shift(b, -dx * bottom, -dy * bottom)
    ]
    line(ctx, path, ink, 1, true)
    const m = between(a, b, 0.5)
    const radius = (top + bottom) * 0.5 * (dx + dy * 0.6 < 0 ? -1 : 1)
    line(
      ctx,
      path,
      gradient(
        ctx,
        ...shift(m, -dx * radius, -dy * radius),
        ...shift(m, dx * radius, dy * radius),
        '#ffffff42',
        '#ffffff08',
        '#0d1c288a'
      ),
      1,
      true
    )
  }
  const shoulder = pelvis + 0.525
  const legs = sides.map((sign) => {
    // Body detail is enlarged slightly at distance. Compensate the support
    // foot so its backward velocity still cancels ground travel at midstance.
    const forward = (sign * (body?.stride ?? 0) * step) / scale
    const lateral = sign * (0.156 + ready * 0.12 - 0.055 * moving)
    const lift = moving * Math.max(0, sign * swing) ** 2 * (0.25 - 0.14 * step * sign)
    const height = Math.max(0.09 + lift, pelvis - Math.sqrt(0.88 ** 2 - forward ** 2))
    const rise = pelvis - height
    const length = Math.hypot(forward, rise)
    const bend = Math.sqrt(Math.max(0, 0.45 ** 2 - length ** 2 / 4)) / length
    return {
      hip: joint(0, 0.104 * sign, pelvis),
      knee: joint(forward / 2 + bend * rise, lateral, pelvis - rise / 2 + bend * forward),
      ankle: joint(forward, lateral, height),
      heel: joint(forward - 0.06, lateral, height - 0.028),
      toe: joint(forward + 0.166, lateral + 0.014 * sign, height - 0.038 - lift * 0.32),
      foot: joint(forward, lateral, 0),
      lift
    }
  })
  const arms = sides.map((sign) => {
    const drive = sign * step * moving
    const a = joint(lean - 0.078 * drive, sign * 0.203, shoulder)
    const b = joint(lean - 0.085 - 0.216 * drive, sign * (0.295 + ready * 0.13), shoulder - 0.286 + ready * 0.08 + 0.072 * Math.abs(drive))
    const hand = joint(lean + 0.033 + ready * 0.12 - 0.264 * drive, sign * (0.333 + ready * 0.25), shoulder - 0.54 + ready * 0.24 + moving * 0.163 - 0.15 * drive)
    return { a, b, hand }
  })
  if (rig) {
    const at = (i) => rig.project(p, scale, i, x, y)
    function bone(i, fallback) {
      const target = between(fallback, at(i), rig.weight)
      const measured = body.pose?.[i]
      if (!measured) return target
      const [dx, z, confidence] = measured
      const observed = p(x + scale * p.right[0] * dx, y + scale * p.right[1] * dx, scale * z)
      return between(target, observed, confidence * (i >= 8 ? 0.89 : 0.8))
    }
    for (let n = 0; n < 2; n++) {
      const i = sides[n] === -1 ? 0 : 1
      const arm = arms[n],
        leg = legs[n]
      arm.a = bone(i, arm.a)
      arm.b = bone(i + 2, arm.b)
      arm.hand = bone(i + 4, arm.hand)
      leg.hip = bone(i + 6, leg.hip)
      leg.knee = bone(i + 8, leg.knee)
      const ankle = at(i + 10),
        toe = at(i + 12)
      const old = leg.ankle
      leg.ankle = bone(i + 10, old)
      const shoe = (q, f) =>
        [0, 1].map((j) => leg.ankle[j] + (q[j] - old[j]) * (1 - rig.weight) + f * (toe[j] - ankle[j]) * rig.weight)
      const ground = rig.project((u, v, z) => [...p(u, v).slice(0, 2), z / scale], scale, i + 10, x, y)
      leg.foot = between(leg.foot, ground, rig.weight)
      leg.lift += (ground[2] - 0.1 - leg.lift) * rig.weight
      leg.heel = shoe(leg.heel, -0.32)
      leg.toe = shoe(leg.toe, 1.15)
    }
  }
  // A single compound footprint avoids doubled density at joint overlaps.
  // Three nested silhouettes soften the penumbra without a canvas blur.
  const cast = (f, l, z) => p(x + (c * f - s * l + 0.39 * z) * scale, y + (s * f + c * l + 0.42 * z) * scale)
  const hipShade = cast(0, 0, pelvis),
    chestShade = cast(lean, 0, shoulder)
  for (const [spread, alpha] of [
    [0.082, '19'],
    [0.036, '27'],
    [0, '35']
  ]) {
    ctx.beginPath()
    const patch = (a, b, r) => {
      const dx = b[0] - a[0],
        dy = b[1] - a[1]
      const major = Math.hypot(dx, dy) / 2 + (r + spread) * unit
      const minor = (r + spread) * unit * 0.63
      const mid = between(a, b, 0.5)
      const angle = Math.atan2(dy, dx)
      ctx.moveTo(mid[0] + major * Math.cos(angle), mid[1] + major * Math.sin(angle))
      ctx.ellipse(...mid, major, minor, angle, 0, tau)
    }
    for (const { foot } of legs) patch(foot, hipShade, 0.08)
    patch(hipShade, chestShade, 0.186)
    patch(chestShade, cast(lean + 0.05, 0, shoulder + 0.215), 0.103)
    for (const sign of sides)
      patch(chestShade, cast(lean - 0.2 * sign * step * moving, sign * 0.29, shoulder - 0.32), 0.065)
    ctx.fillStyle = '#081f20' + alpha
    ctx.fill()
  }
  oval(ctx, base, unit * 0.39, unit * 0.115, '#09280f40')
  if (ring) {
    ctx.beginPath()
    ctx.ellipse(base[0], base[1], unit * 0.62, unit * 0.25, 0, 0, tau)
    ctx.strokeStyle = ring
    ctx.lineWidth = 1.35
    ctx.stroke()
  }
  for (const { hip, knee, ankle, heel, toe, foot, lift } of legs) {
    if (lift < 0.08) oval(ctx, foot, 0.159 * unit, 0.06 * unit, '#081c13aa')
    const hem = between(hip, knee, 0.64)
    const calf = between(knee, ankle, 0.33)
    const cuff = between(knee, ankle, 0.14)
    section(hip, knee, 0.105, 0.064, skin)
    oval(ctx, knee, 0.068 * unit, 0.075 * unit, skin)
    section(hip, hem, 0.109, 0.103, shorts)
    limb(shift(hem, -0.07, 0), shift(hem, 0.07, 0.009), 0.025, '#091a2b52')
    section(knee, calf, 0.068, 0.077, sock)
    section(calf, ankle, 0.078, 0.044, sock)
    limb(knee, cuff, 0.127, skin)
    limb(ankle, heel, 0.093, '#222834')
    limb(shift(heel, 0, 0.032), shift(toe, 0, 0.032), 0.096, '#121d25')
    limb(heel, toe, 0.105, side === 'A' ? '#fa6d39' : '#e9f143')
    limb(shift(heel, 0, -0.025), between(heel, toe, 0.56), 0.034, '#f0fff9')
  }
  function arm({ a, b, hand }) {
    const cuff = between(a, b, 0.63)
    section(a, b, 0.077, 0.058, skin)
    oval(ctx, b, 0.057 * unit, 0.059 * unit, skin)
    section(b, hand, 0.058, 0.036, skin)
    section(a, cuff, 0.096, 0.078, kit)
    limb(between(a, cuff, 0.9), cuff, 0.138, shorts)
    if (role === 'keeper') oval(ctx, hand, unit * 0.083, unit * 0.097, '#fffce2')
    else oval(ctx, hand, unit * 0.05, unit * 0.066, skin)
  }
  arm(arms[0])
  const hips = between(legs[0].hip, legs[1].hip, 0.5)
  const shoulders = between(arms[0].a, arms[1].a, 0.5)
  const waist = rig ? shift(hips, 0, -0.046) : joint(0, 0, pelvis + 0.046)
  const chest = rig ? between(shoulders, hips, 0.25) : joint(lean * 0.86, 0, shoulder - 0.13)
  const neck = rig ? shift(shoulders, 0, -0.034) : joint(lean, 0, shoulder + 0.034)
  const width = 0.148 + 0.073 * Math.abs(s * p.right[0] - c * p.right[1])
  section(waist, rig ? shift(hips, 0, 0.104) : joint(0, 0, pelvis - 0.104), 0.162, 0.196, shorts)
  const shirt = [
    shift(neck, -0.085, 0),
    shift(neck, -width, 0.055),
    shift(chest, -width, 0.016),
    shift(waist, -0.154, -0.09),
    shift(waist, -0.17, 0.006),
    shift(waist, 0.05, 0.025),
    shift(waist, 0.17, 0.006),
    shift(waist, 0.154, -0.125),
    shift(chest, width, 0.026),
    shift(neck, width, 0.055),
    shift(neck, 0.085, 0)
  ]
  line(ctx, shirt, kit, 1, true)
  line(
    ctx,
    shirt,
    gradient(
      ctx,
      ...shift(chest, -width, -0.07),
      ...shift(chest, width, 0.08),
      '#ffffff7a',
      '#ffffff12',
      '#00000008',
      '#0713279c'
    ),
    1,
    true
  )
  line(
    ctx,
    [shift(waist, -0.16, -0.05), shift(waist, 0.127, -0.12), shift(waist, -0.09, -0.043)],
    '#0f1a3048',
    1,
    true
  )
  limb(shift(waist, -0.12, -0.027), shift(waist, 0.055, -0.06), 0.018, '#fffce658')
  limb(shift(neck, -width, 0.065), shift(neck, -0.08, 0.015), 0.038, '#fffbd6bf')
  limb(shift(neck, -0.068, 0.016), shift(neck, 0.068, 0.016), 0.064, shorts)
  arm(arms[1])
  const head = rig
    ? shift(shoulders, 0.052 * (c * p.right[0] + s * p.right[1]), -0.219)
    : joint(lean + 0.052, 0, shoulder + 0.219)
  const face = c * p.right[0] + s * p.right[1]
  limb(neck, head, 0.122, skin)
  oval(ctx, head, 0.107 * unit, 0.136 * unit, skin)
  oval(
    ctx,
    head,
    0.108 * unit,
    0.138 * unit,
    gradient(
      ctx,
      ...shift(head, -0.091, -0.073),
      ...shift(head, 0.08, 0.076),
      '#ffdb9c79',
      '#522d2415',
      '#26171cb5'
    )
  )
  oval(ctx, shift(head, 0.097 * face, 0.015), unit * 0.026, unit * 0.031, skin)
  const hair = shift(head, -0.016 * face, -0.066)
  oval(
    ctx,
    hair,
    0.117 * unit,
    (0.101 + 0.036 * Math.max(0, c * p.right[1] - s * p.right[0])) * unit,
    gradient(ctx, ...shift(hair, -0.08, -0.08), ...shift(hair, 0.06, 0.06), '#655042', '#241c18', '#141417')
  )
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
