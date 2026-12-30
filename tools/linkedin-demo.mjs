// Silent, portrait edit of three measured plays. Never uses the simulated
// infield example, a made-up scoreboard, remote media or an audio stream.
// From MightySports: node tools/linkedin-demo.mjs --out reports/linkedin
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { resolve, join } from 'node:path'
import { readFileSync, mkdirSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { bb, foot, directory } from './sources.mjs'

const require = createRequire(new URL('../package.json', foot))
const { createCanvas, ImageData } = require('@napi-rs/canvas')
const { drawPitch, drawVideo, interpolate } = await import(new URL('pitch.mjs', foot))
const { tacticalLayer, tacticSequences } = await import(new URL('tactics.mjs', foot))
const { empty, validate, sample } = await import(new URL('match.mjs', foot))
const { fieldMotion } = await import(new URL('motion.mjs', foot))
const { camera, paintPark, paintPlay } = await import(new URL('park-renderer.mjs', bb))
const { replayScene } = await import(new URL('park-scene.mjs', bb))
const { visibleEvents } = await import(new URL('observations.mjs', bb))
const { measuredAt } = await import(new URL('live.mjs', bb))
const { baseballTactics } = await import(new URL('tactics.mjs', bb))
const { parseArchive } = await import(new URL('analysis.mjs', bb))
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    batting: { type: 'string' },
    proof: { type: 'boolean' }
  }
})
const out = values.out ? resolve(values.out) : fileURLToPath(new URL('reports/linkedin', directory))
mkdirSync(out, { recursive: true })
const W = 1080,
  H = 1350,
  FPS = 60
const main = createCanvas(W, H),
  c = main.getContext('2d')
const srcY = 88,
  srcH = 576,
  band = 86,
  boardY = srcY + srcH + band,
  boardH = 552
const ink = '#081717',
  lime = '#d4ff63',
  white = '#f6faf8',
  sub = '#acc4bb'
const kr = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR",sans-serif'
const sans = '"Helvetica Neue","Arial",sans-serif'
const mono = 'Menlo,"DejaVu Sans Mono",monospace'
const limit = (a, low = 0, high = 1) => Math.min(high, Math.max(low, a))
const mix = (a, b, k) => a + (b - a) * k
const ease = (a) => limit(a) ** 2 * (3 - 2 * limit(a))
const sec = (f) => f / FPS
const z = (n) => String(n).padStart(2, '0')
function text(value, x, y, size, color = white, weight = 700, face = kr, align = 'left', max = 1020) {
  c.textBaseline = 'middle'
  c.textAlign = align
  c.font = weight + ' ' + size + 'px ' + face
  c.fillStyle = color
  c.fillText(value, x, y, max)
  return c.measureText(value).width
}
function rect(x, y, w, h, color, r = 0) {
  c.fillStyle = color
  if (!r) {
    c.fillRect(x, y, w, h)
    return
  }
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
function line(p, points, col, width) {
  p.beginPath()
  p.lineJoin = 'round'
  p.lineCap = 'round'
  p.strokeStyle = col
  p.lineWidth = width
  for (let i = 0; i < points.length; i++) p[i ? 'lineTo' : 'moveTo'](...points[i])
  p.stroke()
}
function circle(p, x, y, r, color, stroke, n = 1) {
  p.beginPath()
  p.arc(x, y, r, 0, 2 * Math.PI)
  if (color) {
    p.fillStyle = color
    p.fill()
  }
  if (stroke) {
    p.strokeStyle = stroke
    p.lineWidth = n
    p.stroke()
  }
}
function wordmark() {
  c.save()
  c.translate(38, 23)
  for (const [x, y, sx, sy] of [
    [0, 0, 1, 1],
    [41, 0, -1, 1],
    [0, 41, 1, -1],
    [41, 41, -1, -1]
  ])
    line(
      c,
      [
        [x + sx * 10, y],
        [x, y],
        [x, y + sy * 10]
      ],
      lime,
      4.8
    )
  circle(c, 20.5, 20.5, 9.5, lime)
  c.restore()
  const dx = text('SPORTS', 99, 46, 36, white, 800, sans)
  text('VISION', 110 + dx, 46, 36, lime, 800, sans)
}
const battingURL = new URL('batting.mp4', bb)
const shotJSON = values.batting ? resolve(values.batting) : join(out, 'batting.json')
if (!existsSync(shotJSON)) {
  const { verifyGame } = await import(new URL('../verify.mjs', bb))
  const result = await verifyGame(fileURLToPath(battingURL), { autoBoard: true }, '')
  writeFileSync(shotJSON, JSON.stringify(result), { flag: 'wx' })
}
const data = parseArchive(readFileSync(shotJSON, 'utf8'))
const events = data.analysis.vision.events
const play = baseballTactics(events, data.spans).find((p) => p.steps.some((q) => q.label === '스윙'))
if (
  !play ||
  data.example ||
  !events.some((e) => e.kind === 'pitch' && e.ball.length > 2) ||
  Math.abs(data.sourceMs - 16000) > 100
)
  throw Error('자막 없는 batting.mp4의 자동 분석 기록을 지정하세요.')
const baseball = {
  id: 'batting',
  title: '투구와 타격',
  source: battingURL,
  credit: {
    author: '巨人 坂本 ファンちゃんねる',
    name: '坂本勇人「逆方向 弾丸ライナーHR！」',
    url: 'https://www.youtube.com/watch?v=GU7Nxi2HnaM',
    license: 'CC BY 3.0'
  },
  stops: play.steps.slice(0, 3).map((s) => [s.ms / 1000, s.label]),
  clock: [
    [0, 2.52],
    [74, 3.53],
    [96, 3.74],
    [156, 4.09],
    [204, 4.36]
  ],
  proof: [2.52, 3.43, 3.8, 4.08, 4.21, 4.35]
}
function soccer(id, kind, title, clock, proof) {
  const r = validate(JSON.parse(readFileSync(new URL(id + '.json', foot), 'utf8')))
  const ed = r.edits || empty()
  const card = tacticSequences(r, ed).find((p) => p.kind === kind)
  if (!card) throw Error('전술 동작을 찾을 수 없습니다. ' + kind)
  const stops = card.steps.map((s) => [s.t, s.label])
  if (kind === 'wall') {
    stops.splice(
      0,
      stops.length,
      [card.start, '수비벽'],
      [r.frames.find((f) => f.contact?.state === 'single').t, '킥'],
      [card.steps[2].t, '공 궤적']
    )
  }
  return { r, ed, card, stops, credit: r.credit, id, title, clock, proof, source: new URL(id + '.mp4', foot) }
}
const plays = [
  baseball,
  soccer(
    'kick',
    'wall',
    '프리킥',
    [
      [0, 2.12],
      [60, 2.72],
      [94, 2.9],
      [121, 3.03],
      [186, 3.48]
    ],
    [2.14, 2.59, 2.81, 2.91, 3.17, 3.46]
  ),
  soccer(
    'demo',
    'oneTwo',
    '원투패스',
    [
      [0, 17.4],
      [98, 18.69],
      [121, 18.91],
      [166, 19.49],
      [188, 19.68],
      [220, 20.12]
    ],
    [17.48, 17.92, 18.54, 18.91, 19.45, 19.75]
  )
]
const total = plays.reduce((n, p) => n + p.clock.at(-1)[0], 0)
// Soccer's sample clock is a resampled stream (fps=...:round=up). The
// detector observes the last source frame at or before each nominal time.
// Interpolate on those frame numbers, including alternating 2/3-frame spans.
function frameAt(p, t, fps) {
  if (!p.r) {
    const index = Math.round(t * fps)
    return { index, at: index / fps }
  }
  const rate = p.r.fps
  const i = Math.floor(t * rate + 1e-6),
    a = p.r.frames[i],
    b = p.r.frames[i + 1]
  const first = Math.floor((i * fps) / rate + 1e-6),
    last = Math.floor(((i + 1) * fps) / rate + 1e-6)
  const index = Math.round(mix(first, last, limit((t - a.t) / (b.t - a.t))))
  return { index, at: mix(a.t, b.t, (index - first) / (last - first)) }
}
// Hermite time remap with continuous playback rate across the slowdown.
// The source frame and both visualisations always share this one clock.
function recordingTime(keys, index) {
  const i = Math.min(
    keys.length - 2,
    keys.findLastIndex((k) => k[0] <= index)
  )
  const a = keys[i],
    b = keys[i + 1],
    len = b[0] - a[0],
    u = limit((index - a[0]) / len)
  const slope = (l, h) => (h[1] - l[1]) / (h[0] - l[0])
  const s = slope(a, b)
  const m0 = i ? 2 / (1 / s + 1 / slope(keys[i - 1], a)) : s
  const m1 = keys[i + 2] ? 2 / (1 / s + 1 / slope(b, keys[i + 2])) : s
  return mix(a[1], b[1], ease(u)) + u * (1 - u) * len * ((1 - u) * m0 - u * m1)
}
// Decode just the picture samples in the edit, starting from their original
// integer frame numbers. Do not run motion interpolation on the broadcast.
function decode(p) {
  const file = fileURLToPath(p.source)
  const stream = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,r_frame_rate,nb_frames',
      '-of',
      'json',
      file
    ])
  ).streams[0]
  const [n, d] = stream.r_frame_rate.split('/').map(Number),
    fps = n / d
  const { width: w, height: h } = stream,
    stride = w * h * 4
  const first = frameAt(p, p.clock[0][1], fps).index,
    end = frameAt(p, p.clock.at(-1)[1], fps).index + 1
  if (!(first >= 0 && end <= Number(stream.nb_frames))) throw Error('표본 구간을 확인하세요.')
  const raw = execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      file,
      '-map',
      '0:v:0',
      '-an',
      '-sn',
      '-dn',
      '-vf',
      'trim=start_frame=' + first + ':end_frame=' + end + ',setpts=PTS-STARTPTS',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      'pipe:1'
    ],
    { maxBuffer: stride * (end - first + 1) }
  )
  if (raw.length !== stride * (end - first)) throw Error('원본 프레임 누락')
  const photo = createCanvas(w, h),
    pc = photo.getContext('2d')
  let previous
  return (time) => {
    const { index, at } = frameAt(p, time, fps)
    if (index !== previous) {
      const bytes = new Uint8ClampedArray(raw.buffer, raw.byteOffset + (index - first) * stride, stride)
      pc.putImageData(new ImageData(bytes, w, h), 0, 0)
      previous = index
    }
    return { photo, at, index }
  }
}

// One broadcast frame, optionally reframed around the measured action.
function video(photo, overlay, focusX, focusY, zoom) {
  const sw = photo.width / zoom,
    sh = (sw * srcH) / W
  const left = limit(photo.width * focusX - sw / 2, 0, photo.width - sw)
  const top = limit(photo.height * focusY - sh / 2, 0, photo.height - sh)
  c.save()
  c.beginPath()
  c.rect(0, srcY, W, srcH)
  c.clip()
  for (const img of [photo, overlay]) {
    const k = img.width / photo.width
    c.drawImage(img, left * k, top * k, sw * k, sh * k, 0, srcY, W, srcH)
  }
  c.restore()
}
// A small close-up of the same decoded frame shows the foot and ball
// observations at the setup. Hide it before the ball leaves the crop.
function closeUp(photo, f, t) {
  const opacity = ease((t - 2.44) / 0.14) * ease((2.915 - t) / 0.043)
  if (opacity <= 0 || f.b.length < 2) return
  const row = f.joints?.find((q) => q[0] === 2)
  if (!row || row[36] < 20) return
  const [bx, by] = f.b
  const ax = row[34],
    ay = row[35],
    left = 832 - 69,
    top = 520
  const w = 324,
    h = 186,
    x = 28,
    y = srcY + srcH - h - 26,
    k = w / 138
  c.save()
  c.globalAlpha = opacity
  rect(x - 4, y - 4, w + 8, h + 8, '#0b201fe3', 16)
  c.beginPath()
  c.roundRect(x, y, w, h, 13)
  c.clip()
  c.drawImage(photo, left, top, 138, h / k, x, y, w, h)
  const a = [x + (ax - left) * k, y + (ay - top) * k]
  const b = [x + (bx - left) * k, y + (by - top) * k]
  c.setLineDash([4, 6])
  line(c, [a, b], white, 2)
  c.setLineDash([])
  for (const [q, rad, col] of [
    [b, 20, white],
    [a, 10, lime]
  ]) {
    circle(c, ...q, rad, null, '#102d2bac', 7)
    circle(c, ...q, rad, null, col, 3)
  }
  c.restore()
}
function joinFlight(top, p, frame, t, w) {
  const a = sample(p.r, p.ed, t)?.b,
    b = frame.b
  if (!a?.length || !b?.length) return
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    l = Math.hypot(dx, dy)
  const r = (8 * 1280) / w
  if (l < r || l > 1280 * 0.16) return
  const path = [a.slice(0, 2), [b[0] - (dx * r) / l, b[1] - (dy * r) / l]]
  const ctx = top.getContext('2d')
  ctx.save()
  ctx.resetTransform()
  ctx.globalCompositeOperation = 'destination-over'
  line(ctx, path, '#e3ff53', (1.6 * 1280) / w)
  line(ctx, path, '#0b171e98', (3.5 * 1280) / w)
  ctx.restore()
}
function fieldScene(p) {
  const { r, ed, card } = p
  const isKick = p.id === 'kick'
  const viewW = isKick ? 570 : 556
  const pad = isKick ? 0 : 192
  const field = createCanvas(W, boardH + pad)
  field.ownerDocument = { createElement: () => createCanvas(1, 1) }
  const top = createCanvas(1280, 720)
  const overlaySize = isKick ? 720 : 896
  const viewport = { width: viewW, height: (viewW * (boardH + pad)) / W, ratio: W / viewW }
  return (photo, at, t) => {
    const f = interpolate(r, ed, t)
    const captured = interpolate(r, ed, at)
    if (!f?.map || captured?.state !== 'play') throw Error('사용할 수 없는 표본 ' + p.id + ' ' + t)
    const layer = tacticalLayer(r, ed, t, f, card)
    const motion = fieldMotion(r, ed, at)
    const people = captured.p.filter(
      (p) => card.people.includes(p[0]) || (motion?.bodies.has(p[0]) && !motion.bodies.get(p[0]).brief)
    )
    const track = {
      ...captured,
      p: people,
      owner: card.people.includes(captured.owner) ? captured.owner : null,
      joints: captured.joints?.filter((row) => people.some((p) => p[0] === row[0]))
    }
    drawVideo(top, r, ed, at, track, {
      people: true,
      ball: true,
      pose: true,
      selected: card.people[0],
      viewport: { width: overlaySize, height: (overlaySize * 9) / 16, ratio: 1280 / overlaySize }
    })
    joinFlight(top, p, captured, at, overlaySize)
    if (isKick) {
      video(photo, top, 0.5, 0.5, 1)
      closeUp(photo, captured, t)
    } else video(photo, top, 0.36 + 0.068 * ease((t - 17.6) / 1.4), 0.641, 1.49)
    drawPitch(field, r, ed, t, f, {
      viewport,
      tilt: true,
      smooth: true,
      animate: true,
      ball: true,
      pose: true,
      people: true,
      selected: card.people[0],
      tactic: layer,
      yaw: isKick ? -13 : -4,
      elevation: isKick ? 33 : 36,
      zoomFactor: isKick ? 1.05 : 1.075
    })
    c.drawImage(field, 0, pad, W, boardH, 0, boardY, W, boardH)
  }
}
const pairs = [
  [0, 1],
  [0, 2],
  [2, 4],
  [1, 3],
  [3, 5],
  [0, 6],
  [1, 7],
  [6, 7],
  [6, 8],
  [8, 10],
  [7, 9],
  [9, 11]
]
function diamondScene() {
  const view = camera({ plate: true, yaw: 67, tilt: 34 })
  const scale = 4
  const back = createCanvas(440 * scale, 300 * scale),
    diamond = createCanvas(back.width, back.height)
  paintPark(back.getContext('2d'), view)
  const d = diamond.getContext('2d')
  const overlay = createCanvas(1920, 1080),
    trace = overlay.getContext('2d')
  const next = new WeakMap()
  for (const e of events) {
    for (const track of [e.player, e.ball, ...Object.values(e.platePlayers || {})]) {
      for (let i = 1; i < track.length; i++)
        if (track[i].ms > track[i - 1].ms && track[i].ms - track[i - 1].ms <= 145) next.set(track[i - 1], track[i])
    }
  }
  // Magnify the application's measured pose strokes for a phone display.
  // Do not infer an occluded joint, or connect tracks from different roles.
  function atPoint(a, ms) {
    const b = next.get(a)
    if (!b || ms <= a.ms || ms > b.ms) return a
    const u = (ms - a.ms) / (b.ms - a.ms)
    return {
      x: mix(a.x, b.x, u),
      y: mix(a.y, b.y, u),
      ms,
      joints: a.joints?.map((v, i) => (v >= 0 && b.joints?.[i] >= 0 ? mix(v, b.joints[i], u) : v))
    }
  }
  function skeleton(q, tint, ms) {
    if (!q.joints || ms - q.ms > 150) return
    const joints = Array.from({ length: 12 }, (_, i) => q.joints.slice(i * 2, 2 * i + 2))
    const ok = (j) => j[0] > 0 && j[1] > 0
    trace.save()
    trace.globalAlpha *= 1 - ease((ms - q.ms - 85) / 65)
    for (const [a, b] of pairs)
      if (ok(joints[a]) && ok(joints[b])) {
        line(trace, [joints[a], joints[b]], '#001c23b4', 5.4)
        line(trace, [joints[a], joints[b]], tint, 2.9)
      }
    for (const j of joints) if (ok(j)) circle(trace, ...j, 3.15, 'white', '#0d2528', 1.35)
    trace.restore()
  }
  return (photo, at, t) => {
    const ms = Math.round(t * 1000),
      stamp = Math.round(at * 1000)
    const visible = visibleEvents(events, data.spans, stamp)
    const measured = measuredAt(visible, stamp)
    trace.setTransform(2, 0, 0, 2, 0, 0)
    trace.clearRect(0, 0, 960, 540)
    for (const { points, color } of measured.paths) {
      const current = atPoint(points.at(-1), stamp)
      // The foreground umpire obscures the pitcher during his follow-through.
      // Retire that pose while the ball, catcher and batter remain measurable.
      const alpha = color === '#69ffcf' ? 1 - ease((stamp - 3380) / 190) : 1
      if (alpha <= 0) continue
      trace.save()
      trace.globalAlpha = alpha
      const path = points
        .filter((p) => p.ms >= stamp - 560)
        .concat(current)
        .map((q) => [q.x, q.y])
      if (path.length > 1) {
        line(trace, path, '#06202289', 4.2)
        line(trace, path, color, 2.35)
      }
      skeleton(current, color, stamp)
      trace.restore()
    }
    if (measured.ball.length) {
      const end = atPoint(measured.ball.at(-1), stamp)
      const path = measured.ball.map((p) => [p.x, p.y]).concat([[end.x, end.y]])
      trace.save()
      trace.globalAlpha = 1 - ease((stamp - end.ms - 120) / 250)
      line(trace, path, '#081a18cb', 6)
      line(trace, path, '#ffee68', 3)
      for (const xy of path) circle(trace, ...xy, 2.4, '#fff99c')
      circle(trace, end.x, end.y, 13, null, '#112424', 6)
      circle(trace, end.x, end.y, 13, null, '#fff36a', 3.4)
      trace.restore()
    }
    video(photo, overlay, 0.5, 0.5, 1)
    const scene = replayScene(visibleEvents(events, data.spans, ms), ms)
    if (!scene.people.length) throw Error('선수 기록이 없는 야구 장면 ' + ms)
    d.drawImage(back, 0, 0)
    paintPlay(d, view, scene)
    const width = 388,
      height = (width * boardH) / W
    c.drawImage(
      diamond,
      24 * scale,
      (139 - height / 2) * scale,
      width * scale,
      height * scale,
      0,
      boardY,
      W,
      boardH
    )
  }
}
function rail(p, t) {
  const y = srcY + srcH
  rect(0, y, W, band, '#0c2121')
  const stops = p.stops
  const active = Math.max(
    0,
    stops.findLastIndex((s) => s[0] <= t + 0.0001)
  )
  const col = W / stops.length
  const yy = y + band / 2
  for (const [i, [start, label]] of stops.entries()) {
    const x = i * col + col / 2
    const weight = i === active ? 800 : 600
    c.font = weight + ' 34px ' + kr
    const len = c.measureText(label).width
    const left = x - len / 2 - 12
    const accent = i === active ? lime : i < active ? '#76d8b8' : '#8ca5a3'
    if (i === active) {
      const u = ease((t - start) / 0.18)
      circle(c, left, yy, 15 + u * 2, '#d4ff6321')
      circle(c, left, yy, 7, lime)
    } else if (i < active) {
      line(
        c,
        [
          [left - 9, yy],
          [left - 3, yy + 5],
          [left + 7, yy - 7]
        ],
        accent,
        3.5
      )
    } else circle(c, left, yy, 6.5, null, accent, 2)
    text(
      label,
      x + 13,
      yy + 2,
      34,
      i === active ? lime : i < active ? '#c0e1d9' : '#91a7a5',
      weight,
      kr,
      'center',
      col - 62
    )
    if (i > 0) {
      const cx = i * col
      line(
        c,
        [
          [cx - 5, yy - 8],
          [cx + 3, yy],
          [cx - 5, yy + 8]
        ],
        i <= active ? '#88bfae' : '#467268',
        3
      )
    }
  }
}
function chrome(p, t, i, elapsed) {
  rect(0, 0, W, srcY, ink)
  wordmark()
  text(p.title, 866, 46, 39, white, 800, kr, 'right')
  rect(898, 30, 2, 29, '#38544c')
  text(z(i + 1), 928, 45, 29, lime, 700, mono)
  text('/ 03', 975, 45, 25, sub, 500, mono)
  const y = H - 48
  rect(0, y, W, H - y, ink)
  text('3D 재현  ·  위치 추정', 33, y + 25, 20, sub, 600, kr)
  const credit = p.credit.author + '   ·   ' + p.credit.license
  text(
    credit,
    W - 32,
    y + 25,
    20,
    '#b1c6bf',
    500,
    p.id === 'batting' ? '"Hiragino Sans",sans-serif' : sans,
    'right'
  )
  rail(p, t)
  const k = elapsed / p.clock.at(-1)[0]
  const step = (W - 8) / plays.length
  for (let n = 0; n < 3; n++) {
    const x = n * (step + 4)
    rect(x, srcY + srcH - 5, step, 5, '#24463b')
    if (n <= i) rect(x, srcY + srcH - 5, step * (n < i ? 1 : k), 5, lime)
  }
}
function picture(i) {
  const p = plays[i]
  const frame = decode(p)
  const show = p.id === 'batting' ? diamondScene() : fieldScene(p)
  return (t, j) => {
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'high'
    const { photo, at } = frame(t)
    show(photo, at, t)
    chrome(p, t, i, j)
    return main
  }
}
function proof() {
  for (const [i, p] of plays.entries()) {
    const draw = picture(i)
    const cell = 420,
      height = (cell * H) / W
    const sheet = createCanvas(cell * 3, height * 2),
      pc = sheet.getContext('2d')
    for (const [k, t] of p.proof.entries()) {
      const j =
        Array.from({ length: p.clock.at(-1)[0] }, (_, n) => n).find((n) => recordingTime(p.clock, n) >= t) ??
        p.clock.at(-1)[0]
      const pic = draw(t, j)
      pc.drawImage(pic, (k % 3) * cell, Math.floor(k / 3) * height, cell, height)
      if (k === 3) writeFileSync(join(out, p.id + '.png'), pic.toBuffer('image/png'))
    }
    writeFileSync(join(out, p.id + '-grid.jpg'), sheet.toBuffer('image/jpeg', 93))
  }
}
function attribution() {
  const credits = plays.map(({ credit: { author, name, url } }) => author + ' — ' + name + '\n' + url)
  return (
    '원본 영상 출처 · CC BY 3.0\nhttps://creativecommons.org/licenses/by/3.0/\n' +
    '일부 발췌, 무음 편집, 화면 재구성, 속도 조절 및 추적 결과 표시\n\n' +
    credits.join('\n\n')
  )
}
function publication() {
  return [
    '야구 투구부터 축구 원투패스까지.',
    '경기 영상 속 선수와 공의 움직임을 추적하고 같은 순간을 3D로 재현했습니다.',
    '',
    '#MightySports #ComputerVision #SportsTech',
    '',
    attribution(),
    ''
  ].join('\n')
}
async function movie() {
  const title = 'Mighty Sports'
  const file = join(out, 'MightySports-LinkedIn.mp4'),
    temp = join(out, 'render.partial.mp4')
  if (existsSync(file) || existsSync(temp)) throw Error('새 폴더를 --out으로 지정하세요.')
  const cuts = [0]
  for (const p of plays.slice(0, -1)) cuts.push(cuts.at(-1) + p.clock.at(-1)[0])
  const ff = spawn(
    'ffmpeg',
    [
      '-n',
      '-nostdin',
      '-v',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      W + 'x' + H,
      '-r',
      String(FPS),
      '-i',
      'pipe:0',
      '-map',
      '0:v:0',
      '-an',
      '-sn',
      '-dn',
      '-vf',
      'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd,format=yuv420p,setsar=1',
      '-colorspace',
      'bt709',
      '-color_trc',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_range',
      'tv',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '16',
      '-preset',
      'medium',
      '-profile:v',
      'high',
      '-level:v',
      '4.2',
      '-maxrate',
      '16M',
      '-bufsize',
      '32M',
      '-g',
      '120',
      '-force_key_frames',
      cuts.map(sec).join(','),
      '-map_metadata',
      '-1',
      '-metadata',
      'title=' + title,
      '-metadata',
      'comment=' + attribution(),
      '-movflags',
      '+faststart',
      temp
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  )
  const ended = once(ff, 'close')
  let broken,
    written = 0
  ff.stdin.on('error', (e) => {
    broken = e
  })
  try {
    for (const [i, p] of plays.entries()) {
      const draw = picture(i)
      let prev = -1
      for (let j = 0; j < p.clock.at(-1)[0]; j++) {
        const t = recordingTime(p.clock, j)
        if (t <= prev) throw Error('영상 시계 역전')
        if (broken) throw broken
        const pic = draw(t, j)
        if (!ff.stdin.write(Buffer.from(pic.data()))) await once(ff.stdin, 'drain')
        prev = t
        written++
      }
      console.log(p.title + ' · ' + written + '장')
    }
  } finally {
    ff.stdin.end()
  }
  const [exitCode] = await ended
  if (exitCode || broken || written !== total) throw broken || Error('동영상 생성에 실패했습니다.')
  const streams = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', temp])
  ).streams
  const [v] = streams
  if (
    streams.length !== 1 ||
    v.codec_name !== 'h264' ||
    v.pix_fmt !== 'yuv420p' ||
    v.width !== W ||
    v.height !== H ||
    Number(v.nb_frames) !== total ||
    v.avg_frame_rate !== FPS + '/1'
  )
    throw Error('출력 스트림을 확인하세요.')
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', temp, '-an', '-f', 'null', '-'])
  renameSync(temp, file)
  const hero = 150
  execFileSync('ffmpeg', [
    '-n',
    '-nostdin',
    '-v',
    'error',
    '-ss',
    String(sec(hero)),
    '-i',
    file,
    '-an',
    '-frames:v',
    '1',
    '-vf',
    'scale=in_color_matrix=bt709:out_color_matrix=bt601:out_range=full',
    '-q:v',
    '1',
    join(out, 'MightySports-Cover.jpg')
  ])
  writeFileSync(join(out, 'LinkedIn-post.txt'), publication(), { flag: 'wx' })
  console.log('검증 완료 · ' + sec(total).toFixed(2) + '초 · ' + file)
}
if (values.proof) proof()
else await movie()
