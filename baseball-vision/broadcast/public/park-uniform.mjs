// Accessories are drawn in the camera plane at the projected joints. The
// visor and face turn with the athlete, including when seen from behind.
const ink = '#102032'

// Colour encodes a known role, never a guessed team or roster identity.
const kits = {
  official: { shade: '#56647b', jersey: '#afc2d5', cap: '#1b2334' },
  attack: { shade: '#e63442', jersey: '#ffad78', cap: '#8e142f' },
  defense: { shade: '#008f91', jersey: '#91ffe2', cap: '#073954' },
  neutral: { shade: '#3289ec', jersey: '#a2e4ff', cap: '#123772' }
}

export function watchKit({ umpire, offense, defense, catcher, real, facing }) {
  const colors = umpire ? kits.official : offense ? kits.attack : defense ? kits.defense : kits.neutral
  return { ...colors, real, facing, back: Math.cos(facing) > 0, catcher, helmet: offense || catcher }
}

function oval(c, x, y, rx, ry, color, rotation = 0) {
  c.beginPath()
  c.ellipse(x, y, rx, ry, rotation, 0, 2 * Math.PI)
  c.fillStyle = color
  c.fill()
}

function stripe(c, color, width, ...points) {
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

function gloss(c, highlight, color, shade) {
  const g = c.createRadialGradient(-0.42, -0.64, 0.04, 0, -0.33, 1.22)
  g.addColorStop(0, highlight)
  g.addColorStop(0.52, color)
  g.addColorStop(1, shade)
  return g
}

export function watchHead(c, center, radius, facing, { cap, shade, jersey, helmet, catcher, real }) {
  c.save()
  c.translate(center[0], center[1])
  c.scale(radius, radius * (real ? 1.15 : 1))
  const side = Math.sin(facing)
  const front = -Math.cos(facing)
  const face = side * 0.55
  oval(c, 0, 0, 1.04, 1.04, ink)
  oval(c, 0, 0.06, 0.94, 0.9, '#512d2b')
  if (front > -0.7) {
    oval(c, face * 0.48, 0.18, 0.89 - Math.abs(side) * 0.19, 0.75, gloss(c, '#fff2c7', '#ffcf97', '#c36b4b'))
    oval(c, -side * 0.77, 0.34, 0.19, 0.23, '#da8159')
    for (const sign of [-1, 1]) {
      if (side * sign > 0.73) continue
      const x = face + sign * (0.38 - Math.abs(side) * 0.21)
      oval(c, x, 0.31, 0.103, real ? 0.08 : 0.175, ink)
      if (!real) {
        oval(c, x - 0.028, 0.24, 0.038, 0.055, 'white')
        oval(c, x, 0.57, 0.16, 0.07, '#ef9876')
      }
    }
    if (real) stripe(c, '#8e4939', 0.08, [face - 0.11, 0.64], [face + 0.17, 0.64])
  }
  const dome = gloss(c, jersey, shade, cap)
  oval(c, 0, -0.48, 1.09, 0.78, ink)
  oval(c, 0, -0.49, 1, 0.69, dome)
  oval(c, 0, -1.17, 0.14, 0.1, cap)
  if (helmet && front > -0.7) {
    const ear = side < 0 ? 0.82 : -0.82
    oval(c, ear, 0.18, 0.25, 0.44, cap)
    oval(c, ear, 0.25, 0.105, 0.14, ink)
    oval(c, -0.39, -0.83, 0.32, 0.09, '#ffffff9a', -0.31)
  }
  if (front > -0.7) {
    oval(c, side * 0.65, -0.08, 0.99, 0.19, ink, -0.09 * side)
    oval(c, side * 0.65, -0.15, 0.98, 0.14, cap, -0.09 * side)
    oval(c, face, -0.53, 0.115, 0.17, '#fff9dc')
    if (catcher) {
      for (const x of [-0.62, 0.62]) stripe(c, ink, 0.14, [x, 0], [x * 0.8, 0.85])
      for (const y of [0.45, 0.75]) {
        stripe(c, ink, 0.19, [-0.84, y], [face, y + 0.12], [0.84, y])
        stripe(c, '#becdd9', 0.068, [-0.84, y], [face, y + 0.12], [0.84, y])
      }
    }
  } else {
    oval(c, 0, 0.05, 0.94, 0.48, cap)
    stripe(c, jersey, 0.13, [-0.27, 0.32], [0.27, 0.32])
  }
  c.restore()
}

export function watchMitt(c, hand, r, angle) {
  c.save()
  c.translate(hand[0], hand[1])
  c.rotate(angle)
  c.scale(r, r)
  oval(c, 0, 0, 1.15, 1.21, ink)
  oval(c, 0, 0, 1, 1.04, gloss(c, '#ffd288', '#d77d33', '#70341c'))
  oval(c, 0.08, 0.15, 0.56, 0.62, '#753619')
  for (const x of [-0.55, -0.15, 0.25]) stripe(c, '#ffcb80', 0.11, [x, -0.82], [x + 0.17, -0.42])
  stripe(c, '#e68a3f', 0.32, [0.82, -0.14], [0.46, 0.57])
  c.restore()
}

export function watchShirt(c, belt, shoulder, size, { jersey, shade, cap, catcher, real, back, facing }) {
  c.save()
  c.translate(belt[0], belt[1])
  const dx = shoulder[0] - belt[0],
    dy = shoulder[1] - belt[1]
  c.rotate(Math.atan2(dx, -dy))
  const profile = Math.sin(facing)
  const width = size * (real ? 0.137 : 0.17) * (1 - 0.21 * profile ** 2)
  c.scale(width, Math.max(width, Math.hypot(dx, dy)))
  const tint = c.createLinearGradient(-1, 0, 1, 0)
  tint.addColorStop(0, shade)
  tint.addColorStop(0.3, jersey)
  tint.addColorStop(1, shade)
  c.fillStyle = tint
  c.beginPath()
  c.moveTo(-0.76, 0)
  c.quadraticCurveTo(-0.73, -0.42, -1, -0.9)
  c.quadraticCurveTo(0, -1.47, 1, -0.9)
  c.quadraticCurveTo(0.73, -0.42, 0.76, 0)
  c.closePath()
  c.lineWidth = 0.12
  c.strokeStyle = ink
  c.stroke()
  c.fill()
  if (real) {
    for (const x of [-0.54, -0.18, 0.18, 0.54]) {
      stripe(c, '#fafaec74', 0.035, [x * 1.22, -0.92], [x, -0.1])
    }
    stripe(c, cap, 0.12, [-0.93, -0.98], [profile * 0.5, -1.04], [0.93, -0.98])
  }
  stripe(c, cap, 0.14, [-0.74, 0], [0.74, 0])
  stripe(c, '#d4e0dc', 0.08, [profile * 0.51 - 0.1, 0], [profile * 0.51 + 0.1, 0])
  if (back) {
    stripe(c, cap, 0.12, [-0.86, -0.9], [0, -0.82], [0.86, -0.9])
    stripe(c, jersey, 0.08, [-0.78, -0.82], [0, -0.74], [0.78, -0.82])
  } else {
    stripe(
      c,
      cap,
      0.1,
      [profile * 0.52 - 0.38, -1.08],
      [profile * 0.52, -0.72],
      [profile * 0.52 + 0.38, -1.08]
    )
    stripe(c, '#ffffffaa', 0.07, [profile * 0.52, -0.73], [profile * 0.43, -0.15])
  }
  if (catcher && back) {
    for (const sign of [-1, 1]) stripe(c, cap, 0.22, [sign * 0.64, -1], [-sign * 0.63, -0.14])
  } else if (catcher) {
    for (let i = 0; i < 4; i++) {
      const x = 0.84 - i * 0.09
      stripe(c, cap, 0.2, [-x, -0.92 + i * 0.21], [x, -0.92 + i * 0.21])
    }
  }
  c.restore()
}
