// Three synthetic exercises. Coordinates and identities have no relation
// to a real match. They use the very same analysis and review paths.
const clamp = (x) => Math.max(0, Math.min(1, x))
const blend = (a, b, t) => a.map((v, i) => v + clamp(t) * (b[i] - v))
const player = (id, [x, y]) => [
  id,
  id <= 11 ? 'H' : 'A',
  id === 11 || id === 61 ? 'keeper' : 'player',
  Math.round(x * 10 - 5),
  Math.round(y * 10 - 16),
  Math.round(x * 10 + 5),
  Math.round(y * 10),
  x,
  y
]

export function transitionDemo() {
  const frames = [],
    events = []
  for (let k = 0; k < 3; k++) {
    const scene = k + 1,
      offset = k * 9
    const event = (type, side, track, other, start, t) =>
      events.push({
        type,
        scene,
        track,
        other,
        side,
        source: 'motion',
        id: 'd' + events.length,
        from: offset + start,
        t: offset + t,
        known: offset + t + 0.2,
        note: '모의 훈련 · 장면 ' + scene
      })
    event('turnover', 'A', 51, 1, 1.2, 2)
    if (k === 0) event('turnover', 'H', 4, 51, 3.6, 4.4)
    if (k === 2) event('pass', 'A', 51, 52, 3.3, 4.6)
    for (let i = 0; i < 90; i++) {
      const t = i / 10,
        dt = Math.max(t - 2, 0),
        active = clamp(dt / 1.1)
      const run = active * active * (3 - 2 * active)
      const carrier = [59 - 0.45 * Math.min(dt, 3), 34 + Math.sin(dt * 1.4) * 0.4]
      const wing = [44 - Math.min(6, Math.max(0, dt - 1)), 17 + Math.sin(t) * 1.3]
      const sender = [68 + Math.min(t - 1.2, 0) * 2, 38 - 0.45 * t]
      const cover = [52 - 1.8 * clamp(dt - 2.5), 42 - 2 * clamp(dt - 1.3)]
      const defenders =
        k === 0
          ? [
              [51.3 + 5.2 * run, 34],
              [59, 24 + 5.6 * run]
            ]
          : [
              [52 - 2 * clamp(dt * 0.55), 37],
              [62 - 3 * clamp(dt * 0.45), 44]
            ]
      const red = [
        sender,
        ...defenders,
        cover,
        [28, 15],
        [39, 36],
        [73, 57],
        [36, 48],
        [83, 34],
        [67, 25],
        [7, 34]
      ]
      const blue = [
        carrier,
        wing,
        [68, 43],
        [45, 56],
        [76, 58],
        [61, 55],
        [33, 12],
        [34, 51],
        [79, 16],
        [31, 27],
        [98, 34]
      ]
      const p = [...red.map((xy, j) => player(j + 1, xy)), ...blue.map((xy, j) => player(j + 51, xy))]
      let b = blend(sender, carrier, (t - 1.2) / 0.8),
        owner = i <= 12 ? 1 : i >= 20 ? 51 : null
      if (k === 0 && i > 36) {
        b = blend(carrier, cover, (t - 3.6) / 0.8)
        owner = i < 44 ? null : 4
      }
      if (k === 2 && i > 33) {
        b = blend(carrier, wing, (t - 3.3) / 1.3)
        owner = i < 46 ? null : 52
      }
      const missing = k === 1 && i > 32 && i < 45
      frames.push({
        t: (offset * 10 + i) / 10,
        scene,
        state: 'play',
        map: true,
        calibrated: true,
        p,
        owner: missing ? null : owner,
        b: missing ? [] : [b[0] * 10, b[1] * 10, 1, 'coordinates', ...b]
      })
    }
  }
  return {
    version: 1,
    fps: 10,
    exercise: 'transition',
    settings: {
      start: 0,
      end: 27,
      home: '그린',
      away: '코랄',
      skip: [],
      mode: 'detail',
      ocr: false,
      shirts: false,
      pose: 'off'
    },
    info: { sampleWidth: 1050, sampleHeight: 680, duration: 27, name: '수비 전환 모의 훈련' },
    projection: { method: 'coordinates' },
    colors: ['#128666', '#e15843'],
    frames,
    events
  }
}

export function wingDemo() {
  const frames = [],
    events = []
  const offsetY = (v, mirror) => (mirror ? 68 - v : v)
  for (let k = 0; k < 3; k++) {
    const base = k * 8,
      scene = k + 1,
      inside = k === 1
    const dest = inside ? 3 : 2
    const emit = k !== 2
    if (emit)
      events.push({
        id: 'w-pass-' + k,
        scene,
        type: 'pass',
        side: 'H',
        source: 'motion',
        from: base + 2.6,
        t: base + 3.4,
        known: base + 3.6,
        track: 1,
        other: dest
      })
    for (let i = 0; i < 80; i++) {
      const t = i / 10,
        pace = Math.min(t, 3.4) + 0.3 * Math.sin(Math.max(t - 3.4, 0))
      const carrier = [55 + Math.min(t, 2.6), 12 + 0.45 * Math.sin(t)]
      const runner = [48 + 5 * pace, (inside ? 18 : 6.6) + Math.sin(t * 1.5) * 0.35]
      const pivot = [62 + Math.sin(t), 25 + Math.cos(t)]
      const home = [
        carrier,
        runner,
        pivot,
        [42, 29],
        [39, 50],
        [77, 43],
        [66, 56],
        [22, 28],
        [34, 11],
        [55, 49],
        [7, 34]
      ]
      const watch = clamp((t - 0.8) / 2.2)
      const guard = inside ? [58.5 + watch, 11 + watch] : [57 + 6 * watch, 12.8 - 4.2 * watch]
      const away = [
        guard,
        [67, 12],
        [65, 32],
        [73, 45],
        [70, 22],
        [80, 61],
        [55, 37],
        [37, 53],
        [61, 57],
        [83, 31],
        [97, 34]
      ]
      const place = ([x, y]) => [x, offsetY(y, inside)]
      const p = [...home.map((v, i) => player(i + 1, place(v))), ...away.map((v, i) => player(i + 51, place(v)))]
      const b = place(emit ? blend(carrier, home[dest - 1], (t - 2.6) / 0.8) : carrier)
      const owner = !emit || i <= 26 ? 1 : i >= 34 ? dest : null
      frames.push({
        scene,
        t: (base * 10 + i) / 10,
        state: 'play',
        map: true,
        calibrated: true,
        p,
        owner,
        b: [b[0] * 10, b[1] * 10, 1, 'coordinates', ...b]
      })
    }
  }
  return {
    version: 1,
    fps: 10,
    exercise: 'wings',
    settings: {
      start: 0,
      end: 24,
      home: '그린',
      away: '코랄',
      skip: [],
      mode: 'detail',
      ocr: false,
      shirts: false,
      pose: 'off'
    },
    info: { sampleWidth: 1050, sampleHeight: 680, duration: 24, name: '측면 침투 모의 훈련' },
    projection: { method: 'coordinates' },
    colors: ['#128666', '#e15843'],
    frames,
    events
  }
}
