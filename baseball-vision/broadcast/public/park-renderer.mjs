import { platePose } from './park-pose.mjs'
import { watchHead, watchMitt, watchShirt, watchKit } from './park-uniform.mjs'
import { fence } from './defense-map.mjs'
import { base, bases, mound, plateGuide, baseDetail, nearBase, watchReference } from './park-scene.mjs'
import { pointRing } from '../../../web/watch-map.mjs'

const W = 440,
  H = 300
const tau = Math.PI * 2
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
function wall(t, extra = 0) {
  const angle = (t * Math.PI) / 4
  const r = fence(t) + extra
  return [Math.sin(angle) * r, Math.cos(angle) * r]
}
const arc = (extra) => range(49, (i) => wall((i - 24) / 24, extra))
const backstop = [
  [82, 62],
  [16, -6],
  [9, -11],
  [4, -13],
  [-4, -13],
  [-9, -11],
  [-16, -6],
  [-82, 62]
]

// Retain the same pinhole model during automatic reframing. Move the
// viewpoint and focal length together so every player stays on the field.
function perspective(lens) {
  const { ox, focus, distance, angle, elev, scale, cx, cy, detail } = lens
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  const up = Math.sin(elev),
    forward = Math.cos(elev)
  function project(x, y, z) {
    const u = (x - ox) * cos - (z - focus) * sin
    const v = (x - ox) * sin + (z - focus) * cos
    const depth = distance + forward * v - up * y
    const k = (scale * distance) / depth
    return [cx + k * u, cy - k * (v * up + y * forward), k, depth]
  }
  project.lens = lens
  project.closeBase = detail >= 0.5
  return project
}

const cameraWeight = (elapsed) => Math.exp(-elapsed / 110)

export function approachCamera(current, goal, elapsed) {
  if (!current || current === goal || elapsed < 0 || elapsed > 250) return goal
  if (!elapsed) return current
  return interpolateCamera(current, goal, cameraWeight(elapsed))
}

function interpolateCamera(current, goal, w) {
  const p = current.lens,
    q = goal.lens
  const lens = {}
  let remaining = 0
  for (const key of Object.keys(q)) {
    const unit = key === 'scale' || key === 'distance'
    const a = unit ? Math.log(p[key]) : p[key]
    const b = unit ? Math.log(q[key]) : q[key]
    const value = b + (a - b) * w
    lens[key] = unit ? Math.exp(value) : value
    remaining = Math.max(
      remaining,
      (Math.abs(a - b) * w) / (key === 'cx' || key === 'cy' ? 200 : key === 'ox' || key === 'focus' ? 40 : 1)
    )
  }
  return remaining < 0.001 ? goal : perspective(lens)
}

function detailSize(project, wide, close) {
  return wide + (close - wide) * (project.lens?.detail ?? Number(!!project.closeBase))
}

// Pinhole camera, with its rotation centre at the heart of the selected
// area. Fit the entire playing surface after orbiting, including foul ground.
export function camera({
  yaw = 0,
  tilt = 46,
  zoom = 1,
  infield = false,
  plate = false,
  bag = null,
  closeBase = false,
  pitch = false
} = {}) {
  const side = closeBase ? (bag === 3 ? -42 : 14) : 0
  const angle = ((yaw + side + (pitch ? 180 : 0)) * tau) / 360,
    elev = ((pitch ? tilt * 0.245 : tilt) * tau) / 360
  const [ox, focus] = bases[bag] ?? [0, pitch || plate ? 8 : infield ? 23 : 45]
  const distance = pitch ? 180 : plate || bag != null ? 92 : infield ? 126 : 240
  const lens = { ox, focus, distance, angle, elev, cx: 0, cy: 0, scale: 1, detail: Number(closeBase) }
  const project = perspective(lens)
  const radius = closeBase ? (bag === 3 ? 6.7 : 9.35) : 14
  const outline = pitch
    ? [
        [-4.25, -3.6],
        [4.25, -3.6],
        [-4.25, 2],
        [4.25, 2],
        [-1, 20],
        [1, 20]
      ]
    : bag != null
      ? range(24, (i) => [ox + radius * Math.cos((i * tau) / 24), focus + radius * Math.sin((i * tau) / 24)])
      : plate
        ? [
            [-5, -5],
            [5, -5],
            [-4, 22],
            [4, 22],
            [-12, 9],
            [12, 9]
          ]
        : infield
          ? [
              [0, -6],
              [-base, base],
              [base, base],
              [0, 55]
            ]
          : [...arc(4), ...backstop]
  const screen = outline.map(([x, z]) => project(x, 0, z))
  const xs = screen.map((p) => p[0]),
    ys = screen.map((p) => p[1])
  const l = Math.min(...xs),
    r = Math.max(...xs),
    t = Math.min(...ys),
    b = Math.max(...ys)
  const scale = zoom * Math.min((W - 24) / (r - l), (H - (pitch ? 90 : plate ? 55 : infield ? 36 : 46)) / (b - t))
  const cx = W * 0.5 - scale * (r + l) * 0.5
  const cy = H * 0.5 - scale * (b + t) * 0.5 + (pitch ? 28 : infield ? 0 : 9)
  return perspective({ ...lens, scale, cx, cy })
}

function path(c, points, fill, stroke, width = 1) {
  c.beginPath()
  for (const p of points) c.lineTo(p[0], p[1])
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
function dot(c, p, radius, color, ratio = 1) {
  c.fillStyle = color
  c.beginPath()
  c.ellipse(p[0], p[1], radius, radius * ratio, 0, 0, tau)
  c.fill()
}
function gradient(c, y1, y2, a, b) {
  const g = c.createLinearGradient(0, y1, 0, y2)
  g.addColorStop(0, a)
  g.addColorStop(1, b)
  return g
}
function setup(c) {
  c.save()
  c.setTransform(c.canvas.width / W, 0, 0, c.canvas.height / H, 0, 0)
  c.lineJoin = 'round'
  c.lineCap = 'round'
}

// The seating bowl closes at both foul corners. Build the shared section
// boundaries once, including the aisles along the long foul-line stands.
const outfieldBays = arc(0).filter((_, i) => i % 2 === 0)
const bowl = [
  ...outfieldBays,
  ...backstop.flatMap(([x, z], i) => {
    if (i !== 0 && i !== backstop.length - 2) return [[x, z]]
    const [endX, endZ] = backstop[i + 1]
    return range(6, j => [x + (endX - x) * j / 6, z + (endZ - z) * j / 6])
  })
]
const tiers = range(19, i => {
  const d = 0.6 + i * 1.65
  return bowl.map(([x, z], j) => {
    const far = j < outfieldBays.length
    const [u, v] = far ? wall(2 * j / (outfieldBays.length - 1) - 1, d)
      : [x + d * Math.max(-1, Math.min(1, x / 15)), z - d]
    return [u, (far ? 3 : 1) + i * 0.67, v]
  })
})
const baySeats = bowl.map(([x, z], j) => {
  const [u, v] = bowl[(j + 1) % bowl.length]
  return Math.ceil(Math.hypot(x - u, z - v) / 1.1)
})

function outsidePark(points) {
  return points.every(p => p[0] < -12) || points.every(p => p[0] > W + 12) ||
    points.every(p => p[1] < -12) || points.every(p => p[1] > H + 12)
}

function watchStands(c, project, broadcast) {
  const rows = tiers.map(row => row.map(([x, y, z]) => project(x, y, z)))
  const band = (inner, outer, fill) =>
    path(c, [...inner, inner[0], outer[0], ...outer.slice().reverse()], fill)
  const seats = broadcast ? '#285565' : '#397772'
  const walk = broadcast ? '#536971' : '#ad946d'
  path(c, rows.at(-1), seats, broadcast ? '#48606b' : '#8f8066', 2)
  c.lineCap = 'butt'
  for (let i = 0; i < rows.length - 1; i += 2) {
    const row = rows[i]
    const aisle = i === 0 || i === 8 || i === 16
    band(row, rows[i + 1], aisle ? walk : '#153d4b99')
    // Fixed seat counts per bay prevent the pattern from drifting as
    // the camera pans. Omit details smaller than the row itself.
    c.beginPath()
    for (let j = 0; j < row.length; j++) {
      const a = rows[i + 1][j], b = rows[i + 1][(j + 1) % row.length]
      if (outsidePark([a, b])) continue
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const count = baySeats[j]
      if (Math.abs(dx) + Math.abs(dy) < 2.4 * count) continue
      for (let k = 0; k < count; k++) {
        const start = (k + 0.12) / count, end = (k + 0.88) / count
        c.moveTo(a[0] + dx * start, a[1] + dy * start)
        c.lineTo(a[0] + dx * end, a[1] + dy * end)
      }
    }
    c.strokeStyle = broadcast ? '#507982' : '#759d88'
    c.lineWidth = Math.min(10, project.lens.scale * 0.47)
    c.stroke()
  }
  // The covered upper deck shades the seats behind the second walkway.
  band(rows[10], rows.at(-1), '#0a243637')
  for (let j = 0; j < bowl.length; j++) {
    if (j < outfieldBays.length && j % 2) continue
    if (Math.abs(bowl[j][0]) === 4) continue
    const stair = rows.map(row => row[j])
    if (outsidePark(stair)) continue
    const width = Math.min(18, stair[0][2] * 1.1)
    path(c, stair, null, broadcast ? '#4c626b' : '#817d69', width)
    if (width > 5) {
      c.setLineDash([1, width * 0.43])
      path(c, stair, null, '#273e4799', width)
      c.setLineDash([])
    }
    path(c, stair, null, '#9eb0a4', 0.9)
  }
  c.lineCap = 'round'
}

function watchDugout(c, project, side, broadcast) {
  const p = (u, h, d = 0) => project(side * (25 + u + d), h, 12 + u - d)
  const roof = [p(0, 2.3), p(18, 2.3), p(18, 2.3, 4.5), p(0, 2.3, 4.5)]
  const base = [p(0, 0), p(18, 0), p(18, 0, 4.5), p(0, 0, 4.5)]
  if (outsidePark([...base, ...roof])) return
  path(c, [p(-0.5, 0, -0.6), p(18, 0, -0.6), ...base.slice(2)], '#372a2c50')
  path(c, base, '#25434a')
  path(c, [base[2], base[3], roof[3], roof[2]], '#254c52')
  path(c, [base[0], base[1], roof[1], roof[0]], '#193742')
  for (const u of [0, 18]) path(c, [p(u, 0), p(u, 0, 4.5), p(u, 2.3, 4.5), p(u, 2.3)], '#326064')
  path(c, [p(0, 0.46), p(18, 0.46)], null, '#916f51', 3)
  for (let i = 0; i <= 18; i += 3) path(c, [p(i, 0), p(i, 2.3)], null, '#59807b', 2)
  path(c, [p(0, 0.9), p(18, 0.9)], null, '#86a69a', 1.5)
  const rear = p(9, 2.3, 4.5), front = p(9, 2.3)
  const canopy = c.createLinearGradient(rear[0], rear[1], front[0], front[1])
  canopy.addColorStop(0, broadcast ? '#264f60' : '#417372')
  canopy.addColorStop(1, broadcast ? '#3a7174' : '#649685')
  path(c, roof, canopy, '#1b4449', 1.6)
  path(c, [roof[0], roof[1], p(18, 2.3, 1), p(0, 2.3, 1)], broadcast ? '#7eadb440' : '#ffd89252')
  for (let i = 2; i < 18; i += 2) path(c, [p(i, 2.3), p(i, 2.3, 4.5)], null, '#143d494d', 1)
  path(c, roof.slice(0, 2), null, broadcast ? '#96bab4' : '#dabe87', 1.8)
}

// The ground, raised steps, rails and floodlights share one 3D camera. Cache
// this layer between viewpoint changes. Video frames redraw only the actors.
export function paintPark(c, project, watch = false) {
  setup(c)
  c.fillStyle = gradient(c, 0, H, '#082c32', '#123f42')
  c.fillRect(0, 0, W, H)
  const broadcast = watch && Math.cos(project.lens.angle) < 0
  const level = (points, h = 0) => points.map(([x, z]) => project(x, h, z))
  const floor = (points, color, edge, w) => path(c, level(points), color, edge, w)
  // Fixed seeds and world coordinates keep the infield texture in place
  // during camera rotation. Only the cached background pays this cost.
  let seed = 1181
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  function grain(x1, x2, z1, z2, n) {
    // A moving inset repaints the ground. Sample fewer flecks there, and
    // keep the seed fixed in world space through camera moves.
    if (watch) n = Math.ceil(n / (broadcast && n < 700 ? 2 : 8))
    for (const tone of ['#281b1821', '#fffed525']) {
      c.fillStyle = tone
      // Submit one clipped path per tone on the moving field. Overlapping
      // flecks of the same tone share coverage, so keep analysis unbatched.
      if (watch) c.beginPath()
      for (let i = 0; i < n; i++) {
        const [x, y, k] = project(x1 + (x2 - x1) * random(), 0, z1 + (z2 - z1) * random())
        if (x < 0 || x > W || y < 0 || y > H || k <= 0) continue
        const w = Math.min(1.5, Math.max(0.46, k * 0.105))
        const h = Math.min(0.63, Math.max(0.21, k * 0.032))
        if (watch) c.rect(x, y, w, h)
        else c.fillRect(x, y, w, h)
      }
      if (watch) c.fill()
    }
  }
  const circle = (x, z, r) =>
    range(48, (i) => [x + Math.cos((tau * i) / 48) * r, z + Math.sin((tau * i) / 48) * r])
  if (watch) watchStands(c, project, broadcast)
  else {
    const farSide = (d) => [[-82 - d, 62], ...arc(d), [82 + d, 62]]
    // Tiered stands with breaks at stairwells.
    for (let i = 16; i >= 0; i--) {
      const front = level(farSide(2.4 + i * 1.5), 2.4 + i * 0.74)
      path(c, front, null, i === 7 ? '#648083' : i % 2 ? '#16424b' : '#21525b', 4)
      if (i === 7) continue
      c.setLineDash([1.2, 2.6])
      path(c, front, null, i % 3 === 0 ? '#6d908d' : '#396971', 1.2)
      c.setLineDash([])
    }
    for (let j = -5; j <= 5; j++) {
      const col = wall(j / 5, 3),
        end = wall(j / 5, 26)
      path(c, [project(col[0], 3, col[1]), project(end[0], 15, end[1])], null, '#17343c', 3.5)
    }
  }
  const surround = [...arc(0), ...backstop]
  // Low concrete perimeter and amber warning track.
  floor(surround, '#976347', '#183538', watch ? 2 : 10)
  const grass = [...arc(-4.6), [76, 60], [13, -4], [6, -8], [-6, -8], [-13, -4], [-76, 60]]
  floor(grass, gradient(c, 12, H, '#488844', '#397843'))
  c.save()
  c.clip()
  for (let i = -200; i < 140; i += 21) {
    // Grass stays inside |x| - z <= 17. The two stripes start at i + 20.
    // Keep both if their outer corners straddle the camera plane, where
    // projection can fold a stripe back into the grass clip.
    if (watch && i >= 0 && [-1, 1].every(side =>
      project(side * (i + 10.5), 0, -20)[3] > 0 && project(side * (i + 150.5), 0, 120)[3] > 0
    )) continue
    floor(
      [
        [i, -20],
        [i + 10.5, -20],
        [i + 150.5, 120],
        [i + 140, 120]
      ],
      '#d8f47522'
    )
    floor(
      [
        [-i, -20],
        [-i - 10.5, -20],
        [-i - 150.5, 120],
        [-i - 140, 120]
      ],
      '#01462e13'
    )
  }
  const shine = c.createRadialGradient(W / 2, H * 0.55, 26, W / 2, H * 0.52, 220)
  shine.addColorStop(0, '#dfff6820')
  shine.addColorStop(1, '#02373155')
  c.fillStyle = shine
  c.fillRect(0, 0, W, H)
  grain(-78, 78, -9, 119, 6000)
  c.restore()
  const dirt = broadcast
    ? gradient(c, 36, 279, '#b77349', '#c98655')
    : gradient(c, 36, 279, '#a3613f', '#d5986c')
  const cutout = range(49, (i) => {
    const a = (i / 48 - 0.5) * 3.46
    return [Math.sin(a) * 27.8, mound + Math.cos(a) * 27.8]
  })
  const diamond = [
    [0, 0],
    [base, base],
    [0, 2 * base],
    [-base, base],
    [0, 0]
  ]
  // Keep the outfield dirt inside the foul lines except for the base cutouts.
  c.save()
  floor(
    [
      [0, -3],
      [56, 53],
      [-56, 53]
    ],
    null
  )
  c.clip()
  floor([[0, -3], ...cutout], dirt)
  c.clip()
  for (let i = 0; i < 16; i++) {
    const fade = range(51, (j) => {
      const a = (j / 50 - 0.5) * 3.2
      return [Math.sin(a) * (27.6 - 0.45 * i), mound + Math.cos(a) * (27.6 - 0.45 * i)]
    })
    floor(fade, null, i % 2 ? '#ffdcac17' : '#57231a15', 0.75)
  }
  grain(-27, 27, -1, 47, 5300)
  c.restore()
  const innerGrass = [
    [0, 3.2],
    [base - 3.2, base],
    [0, 2 * base - 3.2],
    [-base + 3.2, base]
  ]
  floor(innerGrass, watch
    ? gradient(c, 48, 256, '#38804a', '#68a247')
    : gradient(c, 48, 256, '#3f7e3d', '#548d40'))
  c.save()
  c.clip()
  for (let i = -40; i < 30; i += 11)
    floor(
      [
        [i, 0],
        [i + 5.5, 0],
        [i + 45.5, 40],
        [i + 40, 40]
      ],
      '#bad95f33'
    )
  if (watch) {
    for (let i = -18; i < 55; i += 7.2)
      floor([[i,0], [i+3.6,0], [i-36.4,40], [i-40,40]], '#0a512619')
  }
  grain(-16, 16, 3, 35, 2100)
  c.restore()
  for (const [x, z] of diamond.slice(0, 4)) {
    const size = x === 0 && z === 0 ? 5.5 : 3.3
    c.save()
    floor(circle(x, z, size), dirt)
    if (watch) {
      floor(circle(x, z, size - 0.17), null, '#fbd79764', 1.4)
      floor(circle(x, z, size - 0.32), null, '#7f361b35', 1.2)
    }
    c.clip()
    grain(x - size, x + size, z - size, z + size, 410)
    for (const side of [-1, 1]) floor(circle(x + side * size * 0.34, z, 0.71), '#692e1617')
    c.restore()
  }
  floor(circle(0, mound, 3.7), '#77452e66')
  if (watch) floor(circle(0, mound, 3.7), null, '#51290f57', 1.5)
  floor(circle(0, mound + 0.25, 3.5), '#c78952')
  floor(circle(0, mound + 0.6, 2.7), '#d99c6c')
  if (broadcast) {
    // Raked bands follow the mound ellipse in world space.
    for (let i = 0; i < 6; i++)
      floor(circle(0, mound + 0.23, 2.3 + i * 0.19), null, i % 2 ? '#80402746' : '#ffe0a976', 1.2)
  }
  c.save()
  floor(circle(0, mound, 3.5), null)
  c.clip()
  grain(-4, 4, mound - 4, mound + 4, 620)
  floor(circle(0.12, mound - 1.5, 0.83), '#57321936')
  c.restore()
  const chalk = '#fff9db'
  for (const side of [-1, 1]) {
    floor(
      [
        [side * 3, 0],
        [side * 3, 1.4],
        [side * 1, 1.4],
        [side * 1, -1.4],
        [side * 3, -1.4],
        [side * 3, 0]
      ],
      null,
      chalk,
      watch ? 1.55 : 0.7
    )
    floor([[0, 0], wall(side)], null, chalk, watch ? 1.8 : 1.1)
  }
  floor(
    [
      [-1, mound - 0.25],
      [1, mound - 0.25],
      [1, mound + 0.25],
      [-1, mound + 0.25]
    ],
    chalk
  )
  for (const [x, z] of diamond.slice(1, 4)) {
    const half = watch ? Math.max(0.59, 7.5 / project.lens.scale) : detailSize(project,1.6,.54)
    const bag = [
      [x - half, z],
      [x, z + half],
      [x + half, z],
      [x, z - half]
    ]
    floor(bag, '#734527')
    if (watch) floor(bag, null, '#75442a', 2)
    path(c, level(bag, detailSize(project,.36,.1)), 'white', '#fff4db', 0.5)
  }
  floor(
    [
      [-0.7, 0.8],
      [0.7, 0.8],
      [0.7, 0],
      [0, -0.8],
      [-0.7, 0]
    ],
    'white'
  )
  // Perimeter fence panels, top rail and foul poles.
  const rim = arc(0)
  for (let i = 1; i < rim.length; i++) {
    const section = [rim[i - 1], rim[i]]
    const panel = [...level(section), ...level(section, 3.9).reverse()]
    if (watch && outsidePark(panel)) continue
    path(
      c,
      panel,
      i % 4 === 0 ? '#165759' : '#10464c',
      '#0a4145',
      0.7
    )
  }
  path(c, level(rim, 3.9), null, '#ffcf67', 1.5)
  for (const side of [-1, 1]) {
    const [x, z] = wall(side)
    path(c, [project(x, 0, z), project(x, 14, z)], null, '#ffcd53', 1.9)
    if (watch) continue
    const a = side * 43
    const b = side * 25
    const dugout = [
      [a, 30],
      [b, 12],
      [b + side * 3, 9],
      [a + side * 3, 27]
    ]
    floor(dugout, '#061f29')
    path(c, level(dugout, 2.3), '#21545c', '#679491', 0.85)
  }
  // Close rows wrap around the backstop.
  if (!watch) {
    for (let i = 0; i < 10; i++) {
      const row = backstop.map(([x, z]) => [x + Math.sign(x) * i * 1.45, z - 1 - i * 1.45])
      const line = level(row, 1 + i * 0.25)
      path(c, line, null, i % 2 ? '#173b44' : '#0c3039', 4)
      c.setLineDash([1.6, 2.5])
      path(c, line, null, i % 3 ? '#27505a' : '#386067', 1.6)
      c.setLineDash([])
    }
  } else if (!broadcast) {
    path(c, level(backstop), null, '#234c50', 4)
    path(c, level(backstop), null, '#b6a67e', 1.3)
  }
  // Padded wall behind the catcher in the centre-field broadcast shot.
  if (broadcast) {
    for (let i = 1; i < backstop.length; i++) {
      const segment = [backstop[i - 1], backstop[i]]
      const [a, b] = segment
      const foot = level(segment)
      const cap = level(segment, 1.28)
      if (outsidePark([...foot, ...cap])) continue
      const pieces = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2)
      path(c, [...foot, cap[1], cap[0]], '#165c61', '#082b37', 1.6)
      path(c, [...foot, ...level(segment, 0.31).reverse()], '#082e3b66')
      for (let j = 0; j < pieces; j++) {
        const x = a[0] + (b[0] - a[0]) * j / pieces
        const z = a[1] + (b[1] - a[1]) * j / pieces
        const bottom = project(x, 0.06, z)
        if (bottom[0] < -5 || bottom[0] > W + 5) continue
        const top = project(x, 1.2, z)
        path(c, [bottom, top], null, '#082e38', 2)
        path(c, [[bottom[0] + 1, bottom[1]], [top[0] + 1, top[1]]], null, '#5c9891', 0.8)
        if (j % 2 === 0) path(c, [project(x, 1.28, z), project(x, 1.62, z)], null, '#28424a', 2.5)
      }
      path(c, cap, null, '#97cbbe', 2.1)
      path(c, level(segment, 0.14), null, '#092a3c', 2.4)
      path(c, level(segment, 1.6), null, '#1c444e', 3.4)
      path(c, level(segment, 1.66), null, '#78a3a4', 0.8)
    }
    path(c, level(backstop, 1.12), null, '#77afa981', 1.6)
  }
  // Both roofs sit in front of the padding along the foul lines.
  if (watch) {
    for (const side of [-1, 1]) watchDugout(c, project, side, broadcast)
  }
  c.restore()
}

// Rings stay fixed to the bags even when the camera rotates. They are
// drawn before the people and ball and never count as player detections.
// Keep analysis camera history local to each surface.
export function parkView() {
  let project, target, scene = { ms: 0, people: [], ball: [] },
    lastSeen = -Infinity, plate = false, bag = null, detail = false, inner = false
  return (frame, view, changed, yaw = 0, tilt = 46, zoom = 1) => {
    const blank = !(frame.people.length || frame.ball.length)
    const elapsed = frame.ms - scene.ms
    const follow =
      view === 'follow' &&
      !changed &&
      frame.smooth &&
      scene.smooth &&
      frame.shot === scene.shot &&
      elapsed >= 0 &&
      elapsed <= 250
    // Hold the framing through a brief occlusion. A new angle, a seek or a
    // manual adjustment is immediate, even when the media clock is paused.
    const coast = follow && blank && frame.ms - lastSeen <= 220
    if (!blank) lastSeen = frame.ms
    else if (!coast) lastSeen = -Infinity
    scene = frame
    const outgoing = frame.ball.at(-1)?.layout === 'contact'
    const close = coast
      ? plate
      : view === 'follow' &&
        frame.people.length <= 5 &&
        !frame.people.some((p) => p.role === 'moving') &&
        (outgoing ||
          (!frame.ball.at(-1)?.layout &&
            frame.people.some((p) => p.role === 'pitcher' || p.role === 'catcher' || p.role === 'batter')))
    const nearby = coast ? bag : view === 'follow' && !close ? nearBase(frame, bag) : null
    const tight = coast ? detail : baseDetail(frame, nearby, nearby === bag && detail)
    const last = frame.ball.at(-1)
    const flat = view === 'flat'
    const infield =
      view === 'infield' ||
      (view === 'follow' &&
        !close &&
        nearby == null &&
        (coast
          ? inner
          : Boolean(last && Math.abs(last.x) < (inner ? 21 : 18) && last.z > -4 && last.z < (inner ? 45 : 40))))
    if (!target || changed || plate !== close || nearby !== bag || detail !== tight || inner !== infield) {
      inner = infield
      detail = tight
      plate = close
      bag = nearby
      target = flat
        ? flatPark()
        : camera({
            yaw,
            tilt,
            zoom,
            plate,
            bag,
            closeBase: detail,
            infield,
            pitch: view === 'pitch'
          })
    }
    project = follow ? approachCamera(project, target, elapsed) : target
    return { next: project, bag, detail, plate, outgoing }
  }
}

// The commentary names a role. A second person it could mean leaves nobody, and
// a batter on the way to first is not the runner who was already on base.
const batting = (p) => p.role === 'batter' || p.fromBatter
const roles = {
  batter: batting,
  pitcher: (p) => p.role === 'pitcher',
  runner: (p) => p.fromBatter || (p.role === 'moving' && p.squad !== 'defense')
}
function ringRole(c, project, people, pointed) {
  const found = people.filter(roles[pointed?.role] || (() => false))
  const [p] = found
  if (found.length !== 1 || p.estimated || p.opacity < 0.58 || (pointed.role === 'runner' && (p.fromBatter || p.squad !== 'attack')))
    return
  const place = (x, z) => project(x, 0, z)
  const [x, y] = place(p.x, p.z)
  if (x < 0 || y < 0 || x > W || y > H) return
  setup(c)
  pointRing(c, place, [p.x, p.z], { unit: W / 456, size: 0.95 })
  c.restore()
}

// Screen-relative tracks have no reliable relation to a fence, bag or
// baseline. Continue the turf under their original projected coordinates
// without placing landmarks that would imply a calibrated position.
function relativeTurf(c, project) {
  setup(c)
  c.fillStyle = gradient(c, 0, H, '#266c48', '#54994e')
  c.fillRect(0, 0, W, H)
  const { ox, focus, scale } = project.lens
  const radius = Math.min(120, 530 / scale)
  const cell = 8
  const x0 = Math.floor((ox - radius) / cell)
  const z0 = Math.floor((focus - radius) / cell)
  const count = Math.ceil((2 * radius) / cell) + 1
  const at = (x, z) => project(x * cell, 0, z * cell)
  for (let i = 0; i < count; i++) {
    const x = x0 + i
    const z = z0 + i
    if (x % 2) path(c, [at(x, z0), at(x + 1, z0), at(x + 1, z0 + count), at(x, z0 + count)], '#c8ee701e')
    if (z % 2) path(c, [at(x0, z), at(x0, z + 1), at(x0 + count, z + 1), at(x0 + count, z)], '#113a2e20')
  }
  // Seed short flecks by field cell so the texture stays fixed in a pan.
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const x = x0 + i,
        z = z0 + j
      let seed = Math.imul(x, 73856093) ^ Math.imul(z, 19349663)
      const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
      const center = at(x + 0.5, z + 0.5)
      if (
        Math.abs(center[0] - W / 2) > W / 2 + cell * scale ||
        Math.abs(center[1] - H / 2) > H / 2 + cell * scale
      )
        continue
      c.fillStyle = (x + z) % 2 ? '#f0ffa729' : '#042f282b'
      for (let n = 0; n < 28; n++) {
        const [u, v] = at(x + rand(), z + rand())
        c.fillRect(u, v, 2, 0.85)
      }
    }
  }
  const shade = c.createRadialGradient(W / 2, H / 2, 16, W / 2, H / 2, W * 0.6)
  shade.addColorStop(0, '#edff8a17')
  shade.addColorStop(1, '#00333170')
  c.fillStyle = shade
  c.fillRect(0, 0, W, H)
  c.restore()
}

// If the shot opens without a batter, use a side-on pitch in close-up,
// a shallow offset behind the mound in real, and leave room for the
// catcher and umpire in tilt. Both boxes fit without crossing the axis.
const openPlate = {
  tilt: { angle: 12, elev: 38, scale: 8.7, focus: 16, cy: 155 },
  follow: { angle: 78, elev: 36, scale: 15.6, focus: 7.5, cy: 178 },
  real: { angle: 196, elev: 17, scale: 25, focus: 8, cy: 181 }
}

function atPlate(actors) {
  return (
    actors.every((p) => Math.abs(p.x) <= 6 && p.z >= -5 && p.z <= 21) &&
    actors.some(
      (p) =>
        ['batter', 'catcher', 'pitcher', 'umpire'].includes(p.role) ||
        p.fromBatter ||
        (!p.role && p.layout !== 'diamond' && p.layout !== 'relative')
    )
  )
}

// Use only the visible sample for framing. Never pan ahead to the end of a
// route. Fixed shots keep the turf cache useful during a pitch or a close play.
function watchLens(mode, scene, actors, side, relative, plate) {
  const real = mode === 'real'
  const wide = mode === 'tilt'
  if (plate) {
    const opening = side === 0 ? openPlate[mode] : undefined
    const angle = opening?.angle ?? (real ? 180 + 27 * side : (wide ? 26 : 58) * side)
    const elev = opening?.elev ?? (real ? 16 : wide ? 38 : 24)
    return {
      ox: 0,
      focus: opening?.focus ?? (wide ? 16 : 8),
      distance: 174,
      detail: wide ? 0.4 : 0.8,
      angle: (angle * tau) / 360,
      elev: (elev * tau) / 360,
      scale: opening?.scale ?? (real ? 25 : wide ? 8.7 : 18),
      cx: 220,
      cy: opening?.cy ?? (real ? 181 : 178)
    }
  }
  const bag = nearBase(scene)
  const [x, z] = bases[bag] ?? [0, base]
  const near = (u, v, r) => actors.every((p) => Math.hypot(p.x - u, p.z - v) <= r)
  const close = !wide && bag != null && near(x, z, 12)
  const field = !relative && near(0, base, 25)
  const bearing = close ? (bag % 2 ? -34 : 34) : wide ? 26 * (side || 1) : 16
  const angle = (((real ? 180 : 0) + bearing) * tau) / 360
  const elev = ((real ? 28 : wide ? 38 : 32) * tau) / 360
  let ox = 0,
    focus = wide ? 16 : base,
    scale = wide ? 8.7 : 7.4
  if (close) {
    ox = x
    focus = z
    scale = near(x, z, 7) ? 22 : baseDetail(scene, bag) ? 17 : 13
  } else if (!relative && !wide && near(0, 0, 10)) {
    focus = 1
    scale = 16
  } else if (!field && actors.length >= 7 && near(0, 42, 57)) {
    // Preserve the field in a multi-player shot, even as a runner moves.
    focus = 42
    scale = wide ? 2.95 : 3.25
  } else if (!field) {
    // Centre on a coarse patch of grass so a moving track does not force
    // a new background for every frame. Fit the entire active group.
    const mid = (values) => 6 * Math.round((Math.max(...values) + Math.min(...values)) / 12)
    ox = mid(actors.map((p) => p.x))
    focus = mid(actors.map((p) => p.z))
    const radius = Math.max(...actors.map((p) => Math.hypot(p.x - ox, p.z - focus)))
    const scales = wide ? [relative ? 9 : 5, 3.3, 2.2] : [relative ? 17 : 12, 8, 5, 3.3, 2.2]
    scale = scales.find((k) => k * radius <= 157) ?? 1.45
  }
  return { ox, focus, distance: 240, detail: scale >= 12 ? 1 : 0, angle, elev, scale, cx: 220, cy: 174 }
}

// Account for elevated balls and edge-of-frame runners. Quantise the
// correction to avoid a small zoom on every sample of the same flight.
function framedLens(mode, scene, actors, side, relative, plate, orbit) {
  const lens = watchLens(mode, scene, actors, side, relative, plate)
  if (orbit) {
    lens.angle += orbit.yaw * tau / 360
    lens.elev *= orbit.tilt / 46
  }
  const project = perspective(lens)
  let fit = 1
  for (const p of actors) {
    const [u, v] = project(p.x, p.y, p.z)
    const top = p.role ? watchSize(lens.scale, mode === 'real') + 5 : 13
    fit = Math.min(
      fit,
      (W / 2 - (p.role ? 32 : 13)) / Math.abs(u - lens.cx),
      v < lens.cy ? (lens.cy - top) / (lens.cy - v) : (H - lens.cy - 19) / (v - lens.cy)
    )
  }
  if (fit < 1) lens.scale *= Math.max(0.1, Math.floor(fit * 10) / 10)
  if (orbit) lens.scale *= orbit.zoom
  return lens
}

function insideFrame(project, actors, real) {
  return actors.every((p) => {
    const [x, y, k] = project(p.x, p.y, p.z)
    return x >= 18 && x <= W - 18 && y >= (p.role ? watchSize(k, real) + 5 : 13) && y <= H - 18
  })
}

// Keep the last wider composition through short gaps in field tracking.
// Only the lens survives, never an old point or a prediction of its return.
function fieldTarget(park, lens, actors, ms, real) {
  const previous = park.target
  // Follow a displaced group without waiting for the zoom hold to expire.
  // Measure the new centre in the old view so small grid shifts stay quiet.
  const [x, y] = previous(lens.ox, 0, lens.focus)
  const pan = lens.angle === previous.lens.angle && lens.scale <= previous.lens.scale * 1.1 &&
    Math.hypot(x - lens.cx, y - lens.cy) > H / 5
  // Give a missing fielder 400 ms of playback time to return.
  if (!pan && lens.scale >= previous.lens.scale && insideFrame(previous, actors, real)) {
    park.reframeAt ??= ms + 400
    if (ms < park.reframeAt) return previous
  }
  park.reframeAt = undefined
  return perspective(lens)
}

// Advance just far enough along the camera move to include a newly
// detected player or ball. The final framing is the safe fallback.
function fieldTransition(current, target, elapsed, actors, real) {
  if (current === target) return target
  // A wide-to-base change can span several doublings. Ease back in at
  // most one doubling per 200 ms, without delaying a necessary zoom out.
  const zoom = Math.log2(target.lens.scale / current.lens.scale)
  const weight = Math.max(cameraWeight(elapsed), zoom > 0 ? 1 - elapsed / (200 * zoom) : 0)
  const next = elapsed ? interpolateCamera(current, target, weight) : current
  if (next === target || insideFrame(next, actors, real)) return next
  let safe = target
  // Six bisections bound the excess move to 1/64 of the remaining path.
  let lo = 0, hi = 1
  for (let i = 0; i < 6; i++) {
    const w = (lo + hi) / 2
    const candidate = interpolateCamera(next, target, w)
    if (insideFrame(candidate, actors, real)) {
      safe = candidate
      lo = w
    } else hi = w
  }
  return safe
}

function watchSample(frame) {
  if (!frame || !Number.isFinite(frame.ms)) return null
  const visible = (p) =>
    p &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.z) &&
    (p.y == null || Number.isFinite(p.y)) &&
    (p.ms == null || (Number.isFinite(p.ms) && p.ms <= frame.ms && p.ms >= (frame.shot ?? 0))) &&
    (p.opacity == null || p.opacity > 0)
  // A missing point or camera cut breaks a trail. Do not connect a return
  // to a pitch, or show an old ball in place of a missing current sample.
  function trail(points, currentLayout) {
    const past = points.filter((p) => p?.ms == null || p.ms <= frame.ms)
    const layout = currentLayout ?? past.at(-1)?.layout
    const start = Math.max(
      past.findLastIndex((p) => !visible(p) || p.layout !== layout) + 1,
      past.findLastIndex((p) => p?.cut)
    )
    return past.slice(start).map((p) => (p.y == null ? { ...p, y: 0 } : p))
  }
  const people = (frame.people ?? []).filter(visible).map((p) => ({
    ...p,
    y: p.y ?? 0,
    ms: p.ms ?? frame.ms,
    path: trail(p.path ?? [], p.layout),
    direction: Number.isFinite(p.direction)
      ? p.direction
      : p.role === 'catcher' || p.role === 'umpire'
        ? 0
        : p.role === 'batter'
          ? -Math.sign(p.x) * 1.3
          : Math.PI,
    bunt: p.bunt?.ms > frame.ms || !Number.isFinite(p.bunt?.tilt) ? undefined : p.bunt
  }))
  const ball = trail(frame.ball ?? [])
  return people.length || ball.length ? { ...frame, people, ball } : null
}

// A relative track has no common origin with the diamond. Give it its own
// small, unmarked view. The main projection never depends on its extent.
function relativeBox(project, field, mode, local) {
  // A trail is one ball, regardless of how many samples it contains.
  const solo = local.people.length === 1 && !local.ball.length
  const ballOnly = !local.people.length
  const [w, h] = ballOnly ? [56, 52] : solo ? [66, 66] : [124, 80]
  const pad = 7
  const obstacles = [...field.people, ...field.ball].map((p) => {
    const [x, y, k] = project(p.x, p.y, p.z)
    const size = p.role ? watchSize(k, mode === 'real') : 16
    return { x, y, width: p.role ? size * 0.72 : size, above: size * 1.35, below: size * 0.45 + 9 }
  })
  for (const [bx, bz] of bases) {
    const [x, y] = project(bx, 0, bz)
    obstacles.push({ x, y, width: 22, above: 18, below: 18, base: true })
  }
  // In a plate view prefer the high corner away from home even when
  // the catcher drops out. Search other slots before covering a base.
  const right = W - w - pad
  const corners = mode === 'real' && project(0, 0, 0)[0] > W / 2 ? [pad, right] : [right, pad]
  const positions = [...corners, (W - w) / 4, 3 * (W - w) / 4, (W - w) / 2]
  let best
  for (const y of [pad, H - h - pad, (H - h) / 2]) {
    for (const x of positions) {
      let hits = 0
      for (const p of obstacles) {
        if (p.x + p.width > x && p.x - p.width < x + w && p.y + p.below > y && p.y - p.above < y + h)
          hits += p.base ? 1 : 10
      }
      if (!hits) return { x, y, w, h }
      if (!best || hits < best.hits) best = { x, y, w, h, hits }
    }
  }
  return best
}

function relativeWindow(c, project, field, local, mode, pointed, lines) {
  const box = relativeBox(project, field, mode, local)
  const { x, y, w, h } = box
  const points = [...local.people, ...local.ball]
  const ballOnly = !local.people.length
  const mid = (axis) => {
    const values = points.map((p) => p[axis])
    if (points.length > 1) return (Math.min(...values) + Math.max(...values)) / 2
    // Follow a lone runner from the observed trail, keeping small steps
    // visible without snapping the view to a new grid cell on every stride.
    const start = local.people[0]?.path?.[0]?.[axis]
    if (start == null) return 2 * Math.round(values[0] / 2)
    return values[0] + Math.max(-1, Math.min(1, start - values[0]))
  }
  const lens = {
    ox: mid('x'), focus: mid('z'), angle: 0.6, elev: 0.63, distance: 360,
    scale: 1, cx: x + w / 2, cy: y + (ballOnly ? h / 2 : h / 2 + 15), detail: 0
  }
  const unit = perspective(lens)
  // Keep the ball halo and the whole rig inside the unmarked surface.
  lens.scale = mode === 'real' ? 9 : 7.5
  for (const p of points) {
    const [u, v] = unit(p.x, p.y, p.z)
    const dx = w / 2 - (p.role ? 21 : 14)
    const dy = p.role ? h / 2 - 25 : Math.min(lens.cy - y, y + h - lens.cy) - 14
    lens.scale = Math.min(lens.scale, dx / Math.abs(u - lens.cx), dy / Math.abs(v - lens.cy))
  }
  const view = perspective(lens)
  view.bounds = box
  setup(c)
  c.beginPath()
  if (c.roundRect) c.roundRect(x, y, w, h, h / 4)
  else c.rect(x, y, w, h)
  c.fillStyle = '#29545a'
  c.fill()
  c.clip()
  c.save()
  c.strokeStyle = '#c4ded760'
  c.lineWidth = 3
  c.setLineDash([7, 6])
  c.stroke()
  c.restore()
  ringRole(c, view, local.people, pointed)
  paintPlay(c, view, local, undefined, { watch: mode, lines })
  c.restore()
  return box
}

const watchFields = new WeakMap()

// Re-sample the current record on every draw, including a pause. Only the
// sampling mode and lens can continue across the same playback instant.
export function watchParkAt(canvas, mode, reader, view, sequence) {
  const previous = watchFields.get(canvas)
  const prior = previous?.playback
  const { t, playing, pointed, drawTactics, reduced } = view
  const { width, height } = canvas
  const review = view.review ?? view.replay
  const last = prior?.source
  const same = last && last.reader === reader && last.sequence === sequence && last.review === review
  const source = same ? last : { reader, sequence, review }
  const hold = !playing && !reduced && mode !== 'flat' && same && prior.smooth && prior.t === t &&
    prior.mode === mode && prior.width === width && prior.height === height
  const smooth = !reduced && (view.smooth || !!hold)
  const frame = reader?.frame(t, smooth)
  const playback = { source, mode, width, height, t, smooth }
  const caption = watchPark(canvas, mode, frame, pointed, { drawTactics, playing, smooth, hold, playback, reduced })
  // An empty sample releases the park. Only its detached, unmarked floor
  // can decorate the wait. A blocked reader or a stop returns no sample.
  if (view.onParkSample && playing && smooth && !review && sequence != null &&
      Number.isFinite(frame?.ms) && frame.ms / 1000 <= t && Number.isFinite(frame.shot) && frame.shot <= frame.ms &&
      (caption || (frame.people?.every(p => p?.opacity === 0) && frame.ball?.every(p => p?.opacity === 0)))) {
    view.onParkSample({ source, mode, ms: frame.ms, shot: frame.shot, scene: view.cue?.scene,
      floor: !caption && same ? previous?.floor : undefined })
  }
  return caption
}

export function watchPark(canvas, mode, frame, pointed, options = {}) {
  return drawWatchPark(canvas, mode, frame, watchSample(frame), pointed, options)
}

// Share the spectator camera and visibility rules with the interactive park.
// Return the visible sample so the accessibility label matches the drawing.
export function paintRealPark(canvas, frame, options) {
  // The normal panel stays open between shots. Draw an empty field with
  // no inherited tracks, camera interpolation or suggested play.
  const scene = watchSample(frame) ?? { ms: frame.ms, people: [], ball: [] }
  drawWatchPark(canvas, 'real', frame, scene, null, options)
  return scene
}

function drawWatchPark(canvas, mode, frame, scene, pointed, options) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  if (!scene || !canvas.width || !canvas.height) {
    // A faded observation must stay invisible on pause. Discard the lens
    // and floor, keeping only the sampling choice for this instant.
    if (frame && options.playback && canvas.width && canvas.height)
      watchFields.set(canvas, { playback: options.playback })
    else watchFields.delete(canvas)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    return null
  }
  let park = watchFields.get(canvas)
  if (!park?.floor || park.floor.width !== canvas.width || park.floor.height !== canvas.height) {
    const floor =
      canvas.ownerDocument?.createElement('canvas') ?? new canvas.constructor(canvas.width, canvas.height)
    floor.width = canvas.width
    floor.height = canvas.height
    park = { floor }
    watchFields.set(canvas, park)
  }
  const flat = mode === 'flat'
  const isLocal = (p) => p.layout === 'relative'
  const samples = [...scene.people, ...scene.ball.slice(-1)]
  const relative = samples.some(isLocal)
  const uncalibrated = !flat && relative && samples.every(isLocal)
  const mixed = !flat && relative && !uncalibrated
  const group = (local) => ({
    people: scene.people.filter((p) => isLocal(p) === local),
    ball: scene.ball.filter((p) => isLocal(p) === local)
  })
  const field = mixed ? group(false) : scene
  const actors = mixed ? samples.filter((p) => !isLocal(p)) : samples
  const reference = watchReference(frame)
  const smooth = !flat && (options.playing !== false || options.hold) && (options.smooth ?? scene.smooth)
  const elapsed = scene.ms - park.ms
  const continuing =
    !options.changed &&
    smooth &&
    park.smooth &&
    park.playback?.source === options.playback?.source &&
    mode === park.mode &&
    scene.shot === park.shot &&
    reference && reference.key === park.key &&
    uncalibrated === park.uncalibrated &&
    elapsed >= 0 &&
    elapsed <= 250
  // A frame without shot provenance cannot establish the opening side.
  // The hitter still uses the current observation for stance and motion.
  const side = uncalibrated ? 1 : reference?.side ?? 0
  const plate = !flat && atPlate(actors)
  const lens = flat ? null : framedLens(mode, field, actors, side, uncalibrated, plate, options.orbit)
  const sameLens = (other) => other && Object.keys(lens).every((k) => lens[k] === other[k])
  // During a hold the observed framing can differ from the retained target.
  const move = continuing && side === park.side && (elapsed > 0 || sameLens(park.request))
  const defense = move && !uncalibrated && !plate && !park.plate
  const changed = mode !== park.mode || (!flat && !sameLens(park.target.lens))
  if (defense && changed) {
    park.target = fieldTarget(park, lens, actors, scene.ms, mode === 'real')
  } else {
    park.reframeAt = undefined
    if (changed) park.target = flat ? flatPark() : perspective(lens)
  }
  let next = park.target
  if (defense) next = fieldTransition(park.project, park.target, elapsed, actors, mode === 'real')
  else if (move) next = approachCamera(park.project, park.target, elapsed)
  if (
    !defense &&
    next !== park.target &&
    actors.some((p) => {
      const [x, y] = next(p.x, p.y, p.z)
      return x < 12 || x > W - 12 || y < (p.role ? 38 : 12) || y > H - 12
    })
  )
    next = park.target
  if (park.project !== next || park.uncalibrated !== uncalibrated) {
    const floor = park.floor.getContext('2d')
    if (flat) paintDiamond(floor, next)
    else if (uncalibrated) relativeTurf(floor, next)
    else paintPark(floor, next, true)
    park.project = next
  }
  Object.assign(park, {
    mode, smooth, side, uncalibrated, plate, request: lens, ms: scene.ms, shot: scene.shot, key: reference?.key,
    playback: options.playback
  })
  ctx.drawImage(park.floor, 0, 0)
  if (!relative && options.bases) paintOccupancy(ctx, next, options.bases)
  let tactics
  if (!flat && !relative && typeof options.drawTactics === 'function') {
    const ground = (x, z) => (Number.isFinite(x) && Number.isFinite(z) ? next(x, 0, z).slice(0, 2) : null)
    setup(ctx)
    try {
      tactics = options.drawTactics(ctx, ground, scene.ms / 1000)
    } finally {
      ctx.restore()
    }
  }
  if (flat) {
    paintDiamondPlay(ctx, next, scene)
    ringRole(ctx, next, scene.people, pointed)
  } else {
    if (options.smooth === false) {
      // With reduced motion retain measured poses, but suppress the
      // procedural run cycle when the tracker provided only a heading.
      for (const p of scene.people) if (p.running && p.gait == null) p.gait = Math.PI / 2
    }
    const role = roles[pointed?.role]
    const focus = mixed && role && scene.people.filter(role).length !== 1 ? null : pointed
    const inset = mixed && relativeWindow(ctx, next, field, group(true), mode, focus, options.lines)
    ringRole(ctx, next, field.people, focus)
    paintPlay(ctx, next, field, options.names, { watch: mode, inset, tactics, lines: options.lines, reduced: options.reduced })
  }
  const basis = relative ? '상대 위치 추정' : '선수·심판'
  return [basis + ' ' + scene.people.length + '명', scene.ball.length ? '공 표시' : '공 미확인'].join(' · ')
}

export function paintOccupancy(c, project, mask) {
  if (!mask) return
  setup(c)
  for (let n = 1; n <= 3; n++) {
    if (!(mask & (1 << (n - 1)))) continue
    const [x, z] = bases[n]
    const y = detailSize(project,.42,.14)
    const [u, v, k] = project(x, y, z)
    if (u < -4 || u > W + 4 || v < -4 || v > H + 4) continue
    const r = Math.max(detailSize(project,2.6,.82), 9 / k)
    const rim = range(41, (i) =>
      project(x + r * Math.sin((i * tau) / 40), y, z + r * Math.cos((i * tau) / 40))
    )
    path(c, rim, '#ffdf7642', '#233f33', 4.8)
    path(c, rim, null, '#ffdf76', 2.6)
  }
  c.restore()
}

function trace(c, points, color, width) {
  if (points.length < 2) return
  path(c, points, null, '#082f32aa', width + 1.9)
  path(c, points, null, color, width)
}

const rigSize = (k) =>
  k > 24 ? Math.min(85, Math.max(49, 1.75 * k)) : Math.min(49, Math.max(20, Math.min(31, k * 6.7), k * 3.8))

function watchSize(scale, real) {
  return real
    ? Math.min(86, Math.max(29, 16 + scale * 2.58))
    : Math.min(77, Math.max(28, Math.min(scale * 6, 25 + scale * 2.35)))
}

function player(c, project, p, watch, reduced) {
  // Oversize the rig for a small inset. Feet stay at the field coordinates.
  // Rotate each joint around the athlete's vertical axis before projection.
  const foot = project(p.x, 0, p.z)
  const real = watch === 'real'
  const mini = watch && !real
  const s = watch ? watchSize(foot[2], real) : detailSize(project,rigSize(foot[2]),Math.min(48, Math.max(28, foot[2] * 1.94)))
  const size = s / foot[2]
  const dir = p.direction
  const right = Math.cos(dir),
    front = Math.sin(dir)
  const dive = p.dive ?? 0
  const seated = p.seated ?? 0
  const tilt = dive * Math.PI * 0.487
  const at = (x, h, z) => {
    // Rotate the rig about the pelvis, lower its centre of mass onto
    // the dirt and reach along the measured direction of travel.
    if (dive) {
      const rise = h - 0.42
      const along = rise * Math.sin(tilt) + z * Math.cos(tilt)
      h = Math.max(0.049, 0.42 - 0.258 * dive + rise * Math.cos(tilt) - z * Math.sin(tilt))
      z = along
    }
    return project(p.x + size * (x * right + z * front), h * size, p.z + size * (z * right - x * front))
  }
  const moving = p.role === 'moving',
    hitter = p.role === 'batter',
    first = p.role === 'baseUmpire',
    umpire = p.role === 'umpire' || first,
    catcher = p.role === 'catcher'
  const attack = p.squad === 'attack' || (!p.squad && (p.approaching || p.fromBatter))
  const blue = hitter || (moving && p.squad !== 'defense')
  const pitcher = p.role === 'pitcher'
  const phase = p.gait ?? (p.ms * tau) / (p.walking ? 835 : 520)
  const drive = p.drive ?? (p.running ? 1 : 0)
  const stride = drive * (p.walking ? 0.61 : 1) * Math.sin(phase) * (1 - dive - seated) ** 2
  const gather = p.gather ?? 0,
    toss = p.toss ?? 0,
    receive = p.receive ?? 0
  const crouch = catcher ? 0.24 : p.bunt ? 0.065 : gather * 0.21 + receive * 0.05
  const hips = (mini ? 0.4 : 0.47) - crouch - 0.34 * seated + 0.025 * Math.abs(stride)
  const lean = seated
    ? 0.13 - 0.26 * seated
    : dive
      ? 0.13 - 0.21 * dive
      : catcher
        ? 0.14
        : p.bunt
          ? 0.16
          : p.walking
            ? 0.045
            : 0.05 + Math.abs(p.lean ?? 0) * 0.18 + 0.12 * drive + 0.19 * gather + 0.13 * receive
  const arms = p.arms ?? 0
  const rig = reduced && p.pitchCue ? { ...p, pitchCue: null } : p
  const pose = watch || (pitcher && rig.pitchCue) ? platePose(rig, mini ? 0.4 : 0.47) : null
  const head = pose ? at(...pose.head) : at(0, hips + (mini ? 0.44 : 0.404), lean * 1.25)
  const shoulder = pose ? at(...pose.chest) : at(0, hips + 0.29, lean)
  const belt = pose ? at(...pose.belt) : at(0, hips, 0)
  const ink = '#122530',
    trim = '#eff1e9'
  const offense = attack || hitter
  const kit = watch && watchKit({
    umpire, offense, catcher, real, defense: pitcher || catcher || p.squad === 'defense',
    facing: dir + (pose?.twist ?? 0) * (pose?.direction ?? 1) - project.lens.angle
  })
  const shade = kit ? kit.shade : umpire ? '#38445d' : attack ? '#c04144' : catcher ? '#9361c4' : blue ? '#117fc2' : '#08776e'
  const jersey = kit ? kit.jersey : umpire ? '#eff3ff' : attack ? '#ff967a' : catcher ? '#e3c6ff' : blue ? '#6fddff' : '#a2ffcd'
  const skin = '#d29b70'
  const cap = kit ? kit.cap : umpire ? '#1c2238' : attack ? '#942e4d' : catcher ? '#522e7e' : blue ? '#154787' : '#094238'
  const parts = []
  function limb(a, b, width, color, edge = 0.023) {
    if (mini) width *= 1.26
    if (real) edge *= 0.7
    parts.push({
      depth: (a[3] + b[3]) / 2,
      paint: () => {
        path(c, [a, b], null, ink, s * (width + edge))
        path(c, [a, b], null, color, s * width)
        if (width >= 0.055) {
          const shift = (p, k) => [p[0] + s * width * k, p[1]]
          path(c, [shift(a, 0.24), shift(b, 0.24)], null, '#1926374a', s * width * 0.4)
          path(c, [shift(a, -0.2), shift(b, -0.2)], null, real ? '#ffffff36' : '#ffffff51', s * width * 0.22)
        }
      }
    })
  }
  // Keep both hands on the same shaft as the barrel moves. The visible
  // segment gives its inclination, not a measured 3D contact point.
  const grip = (t) =>
    at(
      Math.sign(p.x) * (0.07 - 0.3 * t),
      hips + 0.23 + Math.sin(p.bunt.tilt) * t,
      lean + 0.18 + 0.95 * Math.cos(p.bunt.tilt) * t
    )
  for (const side of [-1, 1]) {
    const joints = pose?.limb(side)
    const step = stride * side
    const raise = pitcher && side === 1 ? (p.lift ?? 0) : 0
    // One leg extends ahead, the other flexes alongside the lowered
    // pelvis. Keep both knees and the heel above the dirt.
    const straight = side === 1
    const z =
      step * (watch ? 0.31 : 0.25) + raise * 0.2 + (pitcher ? side * arms * 0.16 : 0) + seated * (straight ? 0.402 : 0.17)
    const knee = joints ? at(...joints.knee) : at(
      side * (0.109 + (!straight ? 0.07 * seated : 0)),
      hips / 2 + 0.03 + raise * 0.23 + (straight ? 0.03 : 0.2) * seated,
      0.04 + z * (seated ? 0.42 : 0.63) + (catcher ? 0.21 : 0)
    )
    const heel = Math.max(0, side * Math.cos(phase)) * drive * 0.158 * (1 - dive - seated) ** 2
    const stance = side * (catcher ? 0.17 : 0.115)
    const ankle = joints ? at(...joints.ankle) : at(stance, 0.052 + heel + raise * 0.22, z)
    const toe = joints ? at(...joints.toe) : at(
      stance,
      0.045 + heel + raise * 0.22 + 0.067 * seated,
      z + 0.079 - 0.041 * seated
    )
    const hip = joints ? at(...joints.hip) : at(side * 0.055, hips, 0)
    if (pose) limb(belt, hip, 0.097, trim, 0.009)
    limb(hip, knee, 0.101, trim)
    limb(knee, ankle, 0.076, catcher ? cap : '#d8e3e3')
    const cuff = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f)
    limb(cuff(knee, ankle, 0.63), ankle, 0.069, shade, 0.012)
    if (joints && joints.ankle[1] < 0.09) {
      const contact = at(joints.ankle[0], 0, joints.ankle[2])
      if (pitcher) {
        const under = at(pose.belt[0], 0, pose.belt[2])
        path(c, [contact, under], null, '#14201c46', s * 0.125)
      }
      dot(c, contact, s * 0.1, '#20271984', 0.4)
    }
    limb(ankle, toe, watch ? 0.072 : 0.058, cap)
    if (watch) {
      limb(cuff(knee, ankle, 0.58), cuff(knee, ankle, 0.65), 0.075, jersey, 0.004)
      limb(cuff(ankle, toe, 0.25), cuff(ankle, toe, 0.42), 0.074, shade, 0.004)
    }
    const hand = p.hand ?? 0
    const xHand = (side > 0 ? p.leftX : p.rightX) ?? 0.14
    const yHand = (side > 0 ? p.leftY : p.rightY) ?? 0.06
    const raised = p.raised ?? 0
    const elbow = joints ? at(...joints.elbow) : seated
      ? at(side * 0.22, hips + 0.18, lean - 0.1)
      : dive
        ? at(side * 0.18, hips + 0.15 + dive * 0.27, lean + 0.12)
        : first
          ? at(side * (0.15 + 0.32 * xHand), hips + 0.085 + 0.53 * yHand, lean + 0.038)
          : umpire
            ? watch
              ? at(side * (0.18 + 0.12 * raised), hips + 0.15 + 0.13 * raised, lean + 0.015)
              : at(side * 0.3, hips + 0.28, lean + 0.015)
            : p.bunt
              ? at(side * 0.14, hips + 0.145, lean + 0.12)
              : at(
                  side * (0.18 + arms * 0.11),
                  hips + 0.15 + arms * 0.13 - gather * 0.12 + (side > 0 ? toss * 0.23 : receive * 0.04),
                  lean -
                    0.03 -
                    step * 0.16 +
                    (side < 0 ? receive * 0.24 : toss * ((p.release ?? 0) * 0.38 - 0.15))
                )
    const handPos = joints ? at(...joints.hand) : seated
      ? at(
          side * 0.26,
          side === 1 ? hips + 0.23 + 0.2 * seated : Math.max(0.064, hips + 0.08 - 0.13 * seated),
          lean + (side === 1 ? 0.03 : -0.13)
        )
      : dive
        ? at(side * 0.16, hips + 0.2 + dive * 0.415, 0.13)
        : first
          ? at(side * xHand, hips + yHand, lean + 0.1)
          : umpire
            ? at(
                side * (watch ? 0.17 + 0.18 * raised : 0.435 - 0.085 * raised),
                hips + (watch ? 0.05 + 0.42 * raised : 0.385 + 0.085 * raised),
                lean + 0.05
              )
            : hitter
              ? p.bunt
                ? grip(side === Math.sign(p.x) ? 0 : 0.19)
                : at(hand * 0.23, hips + 0.24 + side * 0.02, lean + 0.21)
              : catcher && side === -1
                ? at(0.34 * (p.reach ?? -0.3), hips + 0.29 + 0.25 * (p.glove ?? -0.4), lean + 0.36)
                : at(
                    side * (0.14 + arms * 0.26),
                    hips +
                      0.075 +
                      (pitcher && side === 1 ? arms * 0.54 : arms * 0.33) +
                      Math.abs(step) * 0.13 -
                      gather * 0.245 +
                      (side > 0 ? toss * 0.44 : receive * 0.12),
                    lean +
                      0.1 -
                      step * 0.27 +
                      (catcher ? 0.21 : 0) +
                      (side < 0 ? receive * 0.35 + gather * 0.1 : toss * ((p.release ?? 0) * 0.68 - 0.29))
                  )
    const sleeve = joints ? at(...joints.shoulder) : at(side * 0.095, hips + 0.27, lean)
    limb(sleeve, elbow, 0.084, shade)
    if (real) {
      limb(sleeve, cuff(sleeve, elbow, 0.46), 0.095, jersey, 0.011)
      limb(cuff(sleeve, elbow, 0.51), cuff(sleeve, elbow, 0.57), 0.09, cap, 0.005)
    }
    limb(elbow, handPos, 0.058, hitter ? trim : skin)
    if (watch) {
      limb(cuff(elbow, handPos, 0.7), cuff(elbow, handPos, 0.85), 0.063, cap, 0.006)
      limb(cuff(elbow, handPos, 0.9), handPos, 0.078, hitter ? trim : skin, 0.012)
    }
    if ((catcher || pitcher || (p.squad === 'defense' && (p.role === 'player' || moving))) && side === -1)
      parts.push({
        depth: handPos[3],
        paint: () => {
          if (watch) {
            const angle = Math.atan2(handPos[0] - elbow[0], Math.abs(handPos[1] - elbow[1]) + s * 0.06)
            return watchMitt(c, handPos, s * (mini ? 0.116 : 0.089), angle)
          }
          dot(c, handPos, (catcher ? 0.096 : 0.079) * s, ink)
          dot(c, handPos, (catcher ? 0.081 : 0.066) * s, '#a86633')
          dot(c, [handPos[0] - 0.017 * s, handPos[1]], 0.046 * s, '#6f3d21', 0.83)
        }
      })
    if (pose?.shaft && side === 1) {
      const knob = at(...pose.shaft(-0.055))
      const neck = at(...pose.shaft(0.32))
      const tip = at(...pose.shaft(0.68))
      limb(knob, neck, 0.034, '#ffe4ad', 0.03)
      limb(neck, tip, 0.06, '#ffc36a', 0.034)
    } else if (hitter && side === 1 && p.bunt) {
      limb(grip(-0.05), grip(0.27), 0.035, '#ffe5aa', 0.038)
      limb(grip(0.27), grip(0.51), 0.054, '#ffac72', 0.04)
    } else if (hitter && side === 1) {
      const bat = at(0.31 + hand * 0.26, hips + 0.71 - Math.abs(hand) * 0.26, lean + 0.2 - hand * 0.47)
      limb(handPos, bat, 0.034, '#ffe5aa', 0.023)
    }
  }
  if (watch) {
    parts.push({ depth: (belt[3] + shoulder[3]) / 2, paint: () => watchShirt(c, belt, shoulder, s, kit) })
    // A hitter stands side-on but looks down the line to the mound.
    const gaze = hitter ? Math.atan2(-p.x, mound - p.z) : dir
    parts.push({ depth: head[3], paint: () => watchHead(c, head, s * (mini ? 0.235 : 0.084),
      gaze - project.lens.angle, kit) })
    parts.sort((a, b) => b.depth - a.depth)
    for (const part of parts) part.paint()
    return
  }
  limb(belt, shoulder, 0.181, shade, 0.032)
  limb(pose ? belt : at(0, hips + 0.08, lean * 0.35), shoulder, 0.172, jersey, 0.011)
  const waist = (side) => pose ? at(...pose.limb(side).hip) : at(side * 0.08, hips + 0.01, 0)
  limb(waist(-1), waist(1), 0.036, cap, 0.009)
  if (catcher) limb(at(0, hips + 0.1, 0.06), at(0, hips + 0.26, lean + 0.06), 0.169, cap, 0.02)
  parts.sort((a, b) => b.depth - a.depth)
  for (const part of parts) part.paint()
  dot(c, head, 0.082 * s, ink, 1.18)
  dot(c, head, 0.069 * s, skin, 1.15)
  const crown = pose?.head ?? [0, hips + 0.404, lean * 1.25]
  const hat = at(crown[0], crown[1] + 0.05, crown[2])
  const radius = hitter || catcher ? 0.099 : 0.089
  dot(c, hat, (radius + 0.012) * s, ink, 0.88)
  dot(c, hat, radius * s, cap, 0.83)
  const brim = at(crown[0], crown[1] + 0.034, crown[2] + 0.086)
  if (brim[3] < head[3] + 0.032) dot(c, brim, 0.078 * s, cap, 0.43)
  dot(c, [hat[0] - 0.018 * s, hat[1] - 0.023 * s], 0.057 * s, shade, 0.68)
  dot(c, [hat[0] - 0.029 * s, hat[1] - 0.035 * s], 0.022 * s, jersey, 0.58)
}

// Keep each tag outside all of the projected players. Recompute the side
// after an orbit, using the same perspective camera as the rig and ball.
function paintNames(c, project, scene, names, watch, inset) {
  const obstacles = scene.people.map((p) => {
    const [x, y, k] = project(p.x, 0, p.z)
    const s = watch ? watchSize(k, watch === 'real') : rigSize(k)
    return { x: x - s * 0.49, y: y - s * 1.24, w: s * 0.98, h: s * 1.45 }
  })
  if (scene.ball.length) {
    const b = scene.ball.at(-1),
      [x, y] = project(b.x, b.y, b.z)
    obstacles.push({ x: x - 12, y: y - 12, w: 24, h: 24 })
    if (b.guide) {
      const half = plateGuide.width * 0.5,
        center = plateGuide.center
      const [u, v, k] = project(0, center, 0)
      obstacles.push({
        x: u - half * k - 4,
        y: v - k * plateGuide.height * 0.5 - 4,
        w: 2 * half * k + 8,
        h: k * plateGuide.height + 8
      })
      for (const p of scene.ball.slice(-12)) {
        const [a, b] = project(p.x, p.y, p.z)
        obstacles.push({ x: a - 4, y: b - 4, w: 8, h: 8 })
      }
    }
  }
  if (inset) obstacles.push(inset)
  const bounds = project.bounds
  c.font = 'bold 13px system-ui, sans-serif'
  c.textAlign = 'left'
  c.textBaseline = 'middle'
  const tags = Object.entries(names ?? {}).map(([role, name]) => [
    scene.people.find((p) => p.role === role),
    name
  ])
  for (const p of scene.people) if (p.number) tags.push([p, (bounds ? '' : '등번호 #') + p.number])
  for (const [p, name] of tags) {
    if (!p || p.estimated || p.opacity < .58) continue
    const role = p.role
    const [x, y, k] = project(p.x, 0, p.z)
    const s = watch ? watchSize(k, watch === 'real') : rigSize(k)
    if (x < 0 || x > W || y < 0 || y > H) continue
    const nearEdge = Math.min(x, W - x) - s * 0.56 - 38
    const padding = bounds ? 6 : 22
    const w = Math.ceil(Math.min(Math.max(124, Math.min(164, nearEdge)), c.measureText(name).width)) + padding
    const h = bounds ? 17 : 24
    const left = role === 'pitcher' ? x < W * 0.63 : x < W / 2
    const choices = []
    const clear = (a, b) =>
      (!bounds || (a >= bounds.x + 2 && a + w <= bounds.x + bounds.w - 2 &&
        b >= bounds.y + 2 && b + h <= bounds.y + bounds.h - 2)) &&
      a >= 5 &&
      a + w <= W - 5 &&
      b >= 5 &&
      b + h <= H - 5 &&
      !obstacles.some((r) => a < r.x + r.w + 3 && a + w > r.x - 3 && b < r.y + r.h + 3 && b + h > r.y - 3)
    for (const first of [left, !left])
      for (const delta of [0, -28, 28, -56, 56, 84, -84]) {
        const edge = x + (first ? -1 : 1) * (bounds ? s * 0.5 + 4 : s * 0.56 + 9)
        const a = first ? edge - w : edge,
          b = Math.max(6, Math.min(H - h - 6, y - s * 0.69 - h / 2 + delta))
        if (!clear(a, b)) continue
        choices.push({ a, b, edge, cost: Math.abs(delta) + (first === left ? 0 : 15) })
      }
    // At the side of a close-up the other box can cover the catcher.
    // Only use an unobstructed space directly below or above the actor.
    if (!choices.length) {
      const a = Math.max(6, Math.min(W - w - 6, x - w / 2))
      const edge = Math.max(a + 4, Math.min(a + w - 4, x))
      for (const below of [true, false]) {
        const b = below ? y + s * 0.21 + 10 : y - s * 1.24 - 10 - h
        if (!clear(a, b)) continue
        const anchor = below ? y + s * 0.08 : y - s * 1.12
        const target = below ? b : b + h
        const crosses = obstacles.some(
          (r, i) =>
            i !== scene.people.indexOf(p) &&
            Math.max(edge, x) >= r.x &&
            Math.min(edge, x) <= r.x + r.w &&
            Math.max(anchor, target) >= r.y &&
            Math.min(anchor, target) <= r.y + r.h
        )
        if (!crosses) choices.push({ a, b, edge, anchor, target, cost: below ? 0 : 1 })
      }
    }
    const box = choices.sort((a, b) => a.cost - b.cost)[0]
    if (!box) continue
    const { a, b, edge, anchor, target } = box
    const color = role === 'pitcher' ? '#a2ffcd' : '#86e2ff'
    const connector = [
      [anchor == null ? x + Math.sign(edge - x) * s * 0.27 : x, anchor ?? y - s * 0.64],
      [edge, target ?? b + h / 2]
    ]
    path(c, connector, null, '#092738', 3.5)
    path(c, connector, null, color, 1.6)
    c.fillStyle = '#082b32f2'
    c.beginPath()
    if (c.roundRect) c.roundRect(a, b, w, h, 8)
    else c.rect(a, b, w, h)
    c.fill()
    if (!bounds) dot(c, [a + 9, b + h / 2], 3, color)
    c.fillStyle = '#f8fffc'
    c.fillText(name, a + (bounds ? 3 : 16), b + h / 2 + 0.5, w - padding)
    obstacles.push({ x: a, y: b, w, h })
  }
}

function drawPlateGuide(c, project) {
  const { center, width, height } = plateGuide
  const xy = (u, v) => project(width * u, center + height * v, 0)
  const edge = [xy(-0.5, -0.5), xy(0.5, -0.5), xy(0.5, 0.5), xy(-0.5, 0.5), xy(-0.5, -0.5)]
  if (Math.hypot(edge[0][0] - edge[1][0], edge[0][1] - edge[1][1]) < 6) return
  path(c, edge, '#0b393d65', '#123632d9', 3.6)
  path(c, edge, null, '#eefffac9', 1.45)
  for (const v of [-1 / 6, 1 / 6]) {
    path(c, [xy(v, -0.5), xy(v, 0.5)], null, '#d9fff48c', 0.75)
    path(c, [xy(-0.5, v), xy(0.5, v)], null, '#d9fff48c', 0.75)
  }
}

function direction(c, points, color) {
  if (points.length < 2) return
  const to = points.at(-1)
  const from = points.findLast((p) => Math.hypot(to[0] - p[0], to[1] - p[1]) > 16)
  if (!from) return
  const a = Math.atan2(to[1] - from[1], to[0] - from[0])
  const tip = [to[0] - Math.cos(a) * 10, to[1] - Math.sin(a) * 10]
  const wing = (angle) => [tip[0] - Math.cos(a + angle) * 6, tip[1] - Math.sin(a + angle) * 6]
  path(c, [wing(-0.48), tip, wing(0.48)], null, '#0d262f', 3.7)
  path(c, [wing(-0.48), tip, wing(0.48)], null, color, 1.8)
}
function estimatedRing(c, center, r, color, ratio = 1) {
  c.save()
  c.strokeStyle = color
  c.lineWidth = 1.1
  c.setLineDash([2.6, 2.6])
  c.beginPath()
  c.ellipse(center[0], center[1], r, r * ratio, 0, 0, tau)
  c.stroke()
  c.restore()
}
function markDeparture(c, points) {
  const [x, y] = points[0]
  const end = points.at(-1)
  const cyan = '#62faff'
  const rim = '#072433'
  trace(c, points, cyan, 3.6)
  // Two coincident symbols would look like a ball or a selection ring.
  if (Math.hypot(end[0] - x, end[1] - y) > 10) {
    dot(c, end, 4.5, rim)
    dot(c, end, 3, cyan)
  }
  // A clipped square marks the origin even when the entire trace fits
  // beneath it. Its outline stays distinct from the circular role cue.
  const corners = [[-4, -6], [4, -6], [6, -4], [6, 4], [4, 6], [-4, 6], [-6, 4], [-6, -4]]
  path(c, corners.map(([dx, dy]) => [x + dx, y + dy]), cyan, rim, 1.8)
  c.fillStyle = rim
  c.fillRect(x - 2, y - 2, 4, 4)
}

export function paintPlay(c, project, scene, names, { lines = true, watch, inset, tactics, reduced } = {}) {
  setup(c)
  reduced ??= globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  const onScreen = (p) => project(p.x, p.y, p.z)
  const people = [...scene.people].sort((a, b) => onScreen(b)[3] - onScreen(a)[3])
  for (const p of people) {
    c.save()
    c.globalAlpha *= p.opacity ?? 1
    const spot = project(p.x, 0, p.z)
    const radius = watch ? watchSize(spot[2], watch === 'real') * 0.2 : Math.max(6, Math.min(10, spot[2] * 2.2))
    const shade = watch
      ? project(p.x + 1.6 * radius / spot[2], 0, p.z + 1.1 * radius / spot[2])
      : project(p.x + 1.16, 0, p.z + 1.63)
    path(c, [spot, shade], null, '#112a2438', radius * 1.24)
    dot(c, [spot[0] + radius * 0.2, spot[1] - radius * 0.22], radius * 1.14, '#09272d30', 0.53)
    if (p.role === 'moving' || (p.trailAlpha > 0 && p.path?.length)) {
      c.save()
      if (p.trailAlpha != null) c.globalAlpha *= p.trailAlpha
      const tint =
        p.squad === 'defense'
          ? '#69ffcf'
          : p.squad === 'attack' || p.approaching || p.fromBatter
            ? '#ff997e'
            : '#8ce2ff'
      if (lines) {
        const route = p.path.map(onScreen)
        trace(c, route, tint, p.squad || p.approaching || p.fromBatter ? 2.3 : 1.8)
        direction(c, route, tint)
      }
      dot(c, spot, radius + 1, '#092c46', 0.57)
      dot(c, spot, radius, tint, 0.55)
      c.restore()
    }
    if (!watch || p.role !== 'pitcher')
      dot(c, spot, radius * 0.87, watch ? '#16261f77' : '#0a322d9e', 0.49)
    if (p.estimated) estimatedRing(c, spot, radius + 2, '#d4edff', 0.58)
    c.restore()
  }
  const last = scene.ball.at(-1)
  if (watch && last && lines) {
    c.save()
    c.globalAlpha *= last.opacity ?? 1
    if (tactics?.pitch) {
      // Only the last two recorded segments follow the ball in flight.
      // Reserve the long yellow stroke for its ground diagram.
      trace(c, scene.ball.slice(-3).map(onScreen), '#f1faff', 3)
    } else trace(c, scene.ball.map(onScreen), '#ffde62', 3.1)
    c.restore()
  }
  for (const p of people) {
    c.save()
    c.globalAlpha *= p.opacity ?? 1
    player(c, project, p, watch, reduced)
    c.restore()
  }
  if (tactics?.departure) markDeparture(c, tactics.departure)
  if (scene.ball.at(-1)?.guide) {
    c.save()
    c.globalAlpha *= scene.ball.at(-1).opacity ?? 1
    drawPlateGuide(c, project)
    c.restore()
  }
  if (names || scene.people.some((p) => p.number)) paintNames(c, project, scene, names, watch, inset)
  if (last) {
    c.globalAlpha *= last.opacity ?? 1
    const end = onScreen(last)
    const shadow = project(last.x, 0, last.z)
    dot(c, shadow, 4, '#103028b0', 0.53)
    if (lines && !watch) {
      const route = scene.ball.map(onScreen)
      trace(c, route, '#ffdb62', 2.2)
      direction(c, route, '#ffdb62')
    }
    if (last.estimated) estimatedRing(c, end, watch ? 11 : 8, '#fff377')
    if (watch) {
      dot(c, end, 12, '#ffdd3c66')
      c.save()
      c.translate(end[0], end[1])
      c.scale(1.32, 1.32)
      c.translate(-end[0], -end[1])
    }
    dot(c, end, 9, '#fff37733')
    dot(c, end, 5.7, '#65400f')
    dot(c, end, 4.6, '#ffed70')
    dot(c, [end[0] - 0.38, end[1] - 0.38], 3.6, '#fffdeb')
    for (const side of [-1, 1])
      path(
        c,
        [
          [end[0] + side * 2.1, end[1] - 2.5],
          [end[0] + side * 1.5, end[1]],
          [end[0] + side * 2.1, end[1] + 2.5]
        ],
        null,
        '#b25637',
        0.57
      )
    if (watch) c.restore()
    // Point toward an off-screen ball while zoomed into the infield.
    const dx = end[0] - W / 2,
      dy = end[1] - H / 2
    if (Math.abs(dx) > W / 2 || Math.abs(dy) > H / 2) {
      const t = Math.min((W / 2 - 12) / Math.abs(dx), (H / 2 - 12) / Math.abs(dy))
      c.translate(W / 2 + dx * t, H / 2 + dy * t)
      c.rotate(Math.atan2(dy, dx))
      path(
        c,
        [
          [8, 0],
          [-6, -6],
          [-3, 0],
          [-6, 6]
        ],
        '#ffdb62',
        '#453014',
        1.3
      )
    }
  }
  c.restore()
}

// Top-down tactics use the ground plane of the same scene as the rigs.
// Stadium y is height. Changing a ball's height cannot move it across a base.
export function flatPark({ infield = false } = {}) {
  const k = infield ? 4.55 : 2.09
  const project = (x, y, z) => [W / 2 + x * k, (infield ? 251 : 266) - z * k, k, 0]
  project.infield = infield
  project.ground = (x, y) => ({ x: (x - W / 2) / k, z: ((infield ? 251 : 266) - y) / k })
  return project
}

export function paintDiamond(c, project) {
  setup(c)
  const xy = (x, z) => project(x, 0, z)
  const map = (points) => points.map(([x, z]) => xy(x, z))
  const chalk = '#f9f5d7'
  c.fillStyle = gradient(c, 0, H, '#0c3438', '#062a30')
  c.fillRect(0, 0, W, H)
  const outline = [...arc(0), ...backstop]
  const outer = map(outline)
  path(c, outer, '#a3734b', '#052229', 7)
  path(c, outer, null, '#65a191', 1.6)
  c.save()
  const grass = map([...arc(-4), ...backstop.slice(1, -1)])
  path(c, grass, gradient(c, 0, H, '#1e7355', '#34874c'))
  c.clip()
  for (let z = -30; z <= 160; z += 14)
    path(
      c,
      map([
        [-115, z],
        [115, z],
        [115, z + 7],
        [-115, z + 7]
      ]),
      '#daffb412'
    )
  const sand = [
    [0, -3],
    ...range(49, (i) => [29 * Math.sin((tau * (i - 24)) / 96), mound + 29 * Math.cos((tau * (i - 24)) / 96)])
  ]
  path(c, map(sand), '#c9905b', '#a56a47', 1)
  const inner = bases.map(([x, z]) => [x * 0.81, mound + (z - mound) * 0.81])
  path(c, map(inner), '#479760')
  for (const [x, z] of bases) dot(c, xy(x, z), xy(0, 0)[2] * 3.1, '#c9905b')
  dot(c, xy(0, mound), xy(0, 0)[2] * 2.83, '#c58c56')
  c.restore()
  path(
    c,
    map([
      [-70, 70],
      [0, 0],
      [70, 70]
    ]),
    null,
    chalk,
    1.4
  )
  c.save()
  c.setLineDash([3, 3])
  path(c, map(bases.slice(1)), null, '#fceaca', 1)
  c.restore()
  path(
    c,
    map([
      [-0.85, mound],
      [0.85, mound]
    ]),
    null,
    chalk,
    1.72
  )
  for (const [i, [x, z]] of bases.entries()) {
    const [a, b] = xy(x, z)
    const size = project.infield ? 4.4 : 3.2
    const bag = i
      ? [
          [-1, 0],
          [0, 1],
          [1, 0],
          [0, -1]
        ]
      : [
          [-0.86, 0],
          [0, 0.96],
          [0.86, 0],
          [0.86, -0.8],
          [-0.86, -0.8]
        ]
    path(
      c,
      bag.map(([u, v]) => [a + size * u, b + size * v]),
      '#fff',
      '#66452f',
      0.68
    )
  }
  for (const [x, z] of [
    [-69, 69],
    [69, 69]
  ])
    dot(c, xy(x, z), 2.9, '#f6c869')
  c.restore()
}

export function paintDiamondPlay(c, project, scene, names, { lines = true } = {}) {
  setup(c)
  const at = (p) => project(p.x, 0, p.z)
  const colors = (p) =>
    p.squad === 'attack' || p.role === 'batter' || p.fromBatter
      ? ['#bc411e', '#ffbb88']
      : p.squad === 'defense' || p.role === 'pitcher' || p.role === 'catcher'
        ? ['#00554e', '#7ffad3']
        : ['#285d8c', '#a6deff']
  if (lines)
    for (const p of scene.people)
      if (p.path?.length > 1) {
        c.save()
        c.globalAlpha *= (p.opacity ?? 1) * (p.trailAlpha ?? 1)
        const color = colors(p)[1]
        const route = p.path.map(at)
        trace(c, route, color, 1.8)
        direction(c, route, color)
        c.restore()
      }
  const size = project.infield ? 7.5 : 5.55
  for (const p of scene.people) {
    const spot = at(p),
      [dark, bright] = colors(p)
    c.save()
    c.globalAlpha *= p.opacity ?? 1
    dot(c, spot, size + 1.1, '#071e28')
    dot(c, spot, size, bright)
    dot(c, spot, size - 1.68, dark)
    if (p.estimated) estimatedRing(c, spot, size + 2, bright, 1)
    c.restore()
  }
  if (names || scene.people.some((p) => p.number)) paintNames(c, project, scene, names)
  const last = scene.ball.at(-1)
  if (last) {
    c.globalAlpha *= last.opacity ?? 1
    const end = at(last)
    if (lines) {
      const track = scene.ball.map(at)
      trace(c, track, '#ffdf77', 2)
      direction(c, track, '#ffdf77')
    }
    dot(c, end, 6, '#102329')
    dot(c, end, 4.9, '#ffdb4c')
    dot(c, end, 3.2, '#fffde7')
    if (last.estimated) estimatedRing(c, end, 8, '#ffe76f', 1)
  }
  c.restore()
}

// Lavender is reserved for the coach's illustrative route. It never enters
// the observed tracks and cannot move an actor or affect a scoring decision.
const schemes = {
  start: [[bases[0], bases[1]]],
  reach: [[bases[0], bases[1]]],
  bunt: [
    [bases[0], [-6, 10]],
    [bases[1], bases[2]]
  ],
  steal: [[bases[1], bases[2]]],
  control: [[[0, mound], bases[0]]],
  cover: [
    [[14, 34], bases[2]],
    [[-14, 34], bases[2]]
  ],
  extra: [[bases[0], [23, 18], [1, 42], bases[2]]]
}
export function paintScheme(c, project, kind) {
  const arrows = schemes[kind]
  if (!Array.isArray(arrows)) return
  setup(c)
  const color = '#e3bcff'
  for (const route of arrows) {
    const points = route.map(([x, z]) => project(x, 0.12, z))
    const end = points.at(-1)
    c.setLineDash([4.6, 3])
    path(c, points, null, '#34165d', 4)
    path(c, points, null, color, 2.3)
    c.setLineDash([])
    direction(c, points, color)
    c.beginPath()
    c.arc(end[0], end[1], 6.2, 0, tau)
    c.strokeStyle = '#34165d'
    c.lineWidth = 3.5
    c.stroke()
    c.strokeStyle = color
    c.lineWidth = 1.8
    c.stroke()
  }
  c.restore()
}

export function paintFormation(c, project, field, active) {
  if (!field?.length) return
  setup(c)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 8.5px system-ui, sans-serif'
  for (const { x, z, role } of field) {
    const point = project(x, 0.08, z)
    if (point[0] < 1 || point[0] > W - 1 || point[1] < 1 || point[1] > H - 1) continue
    const selected = active === role
    const accent = selected ? '#fff18c' : '#e7cfff'
    const r = selected ? 12 : 10
    if (selected) dot(c, point, r + 5, '#ffef927f')
    dot(c, point, r + 1, '#1d0b2e')
    dot(c, point, r, accent)
    dot(c, point, r - 1.5, selected ? '#59361a' : '#502076')
    c.fillStyle = accent
    c.fillText(role, point[0], point[1] + 0.1)
  }
  c.restore()
}
