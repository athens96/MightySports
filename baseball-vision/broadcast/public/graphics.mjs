import { captionCodes, graphicFields, teams, opposite, recapCodes } from './lineup.mjs'
import {
  readTitleName,
  readHangulName,
  readCompactName,
  wordWidth as cols,
  wordHeight as rows
} from './hangul-name.mjs'
import { stackHalf } from './stacked-board.mjs'
import { readPitchBand, readPitchTally, isSpeed } from './pitch-caption.mjs'
import { readStripName } from './strip-name.mjs'

export const teamNameBoxes = { awayPlayer: '원정 선수명', homePlayer: '홈 선수명' }

export function nameField(boxes, side, role) {
  const teamField = side + 'Player'
  return boxes[teamField] ? teamField : boxes[role] ? role : null
}

export const sameName = (a, b) => a?.side === b?.side && a?.slot === b?.slot && a?.name === b?.name

// A roster edit leaves the video and the crop unchanged. Retain captured
// glyphs for the exact player only, including names with no local system font.
export function rosterWords(createCanvas, board, lineup) {
  const words = wordBank(createCanvas, board.boxes, lineup)
  const refs = []
  for (const [key, old] of Object.entries(board.words)) {
    const list = words[key]
    if (!list) continue
    for (const { value, shapes } of old) {
      for (const shape of shapes) {
        const ref = shape.reference
        if (!ref || !lineup.some((player) => sameName(ref, player))) continue
        let entry = list.find((item) => item.value === value)
        if (!entry) list.push((entry = { value, shapes: [] }))
        entry.shapes.push(shape)
        refs.push(ref)
      }
    }
  }
  return { words, refs }
}

// The file profile contains only times and roster keys. Rebuild the comparison
// shapes from the selected local video, never from an imported bitmap.
export function nameReferences(refs, lineup) {
  if (refs === undefined) return []
  if (!Array.isArray(refs) || refs.length > 100) throw new Error('이름 자막은 100개까지 연결할 수 있습니다.')
  const seen = new Set()
  return refs.map((r) => {
    const p = lineup.find((p) => p.side === r?.side && p.slot === r?.slot && p.name === r?.name)
    if (!p || !Number.isSafeInteger(r.at) || r.at < 0 || seen.has(p))
      throw new Error('연결한 자막의 시각과 출전 명단을 확인하세요.')
    seen.add(p)
    return { at: r.at, side: p.side, slot: p.slot, name: p.name }
  })
}

const channel = (data, k) => (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) >> 8

// A selected label must have margin, contrast and a mostly uniform background.
// Both light-on-dark and dark-on-light captions use the same shape dictionary.
function tile({ data, width: w, height: h }) {
  if (h < 8 || w < 5 || w * h > 160000) return null
  const pixels = new Uint8Array(w * h)
  const histogram = new Uint32Array(256)
  let border = 0
  for (let i = 0; i < pixels.length; i++) {
    const v = channel(data, i * 4)
    pixels[i] = v
    histogram[v]++
    if (i < w || i >= pixels.length - w || !(i % w) || i % w === w - 1) border += v
  }
  let lo = 0,
    hi = 255,
    total = 0
  const min = Math.max(2, w * h * 0.022)
  while (lo < 255 && (total += histogram[lo]) < min) lo++
  total = 0
  while (hi > 0 && (total += histogram[hi]) < min) hi--
  if (hi - lo < 54) return null
  const light = border / (2 * w + 2 * h - 4) < (hi + lo) / 2
  const range = hi - lo
  let top = h,
    bottom = -1,
    left = w,
    right = -1,
    ink = 0,
    edges = 0
  for (let i = 0; i < pixels.length; i++) {
    const v = (light ? pixels[i] - lo : hi - pixels[i]) / range
    pixels[i] = Math.round(255 * Math.max(0, Math.min(1, (v - 0.17) / 0.66)))
    if (v < 0.48) continue
    const x = i % w,
      y = Math.floor(i / w)
    if (x === 0 || x === w - 1 || y === 0 || y === h - 1) edges++
    top = Math.min(y, top)
    bottom = Math.max(y, bottom)
    left = Math.min(x, left)
    right = Math.max(x, right)
    ink++
  }
  const width = right - left + 1,
    height = bottom - top + 1
  if (
    height < 7 ||
    width < 4 ||
    height < h * 0.36 ||
    edges > (h + w) * 0.08 ||
    ink < width * height * 0.13 ||
    ink > width * height * 0.83
  )
    return null
  return { pixels, stride: w, left, top, width, height }
}

// Compare the mass of the upper and lower thirds of a filled up/down arrow.
export function readHalf(image) {
  const t = tile(image)
  if (!t || t.width / t.height < 0.55 || t.width / t.height > 2.3) return null
  let top = 0,
    center = 0,
    bottom = 0,
    skew = 0
  const thickness = []
  for (let y = 0; y < t.height; y++) {
    const row = (t.top + y) * t.stride + t.left
    let amount = 0
    for (let x = 0; x < t.width; x++) {
      const pixel = t.pixels[row + x] / 255
      amount += pixel / t.width
      skew += pixel * ((x + 0.5) / t.width - 0.5)
    }
    thickness.push(amount)
    // Weight fractional rows so even a 10 px triangle has three equal sampling bands.
    const first = Math.max(0, Math.min(1, t.height / 3 - y))
    const last = Math.max(0, Math.min(1, y + 1 - (2 * t.height) / 3))
    top += amount * first
    bottom += amount * last
    center += amount * (1 - first - last)
  }
  // Resampling can thin the first line of the wide end of a triangle.
  // Require a continuous taper through the remaining rows in that case.
  if (top < bottom) thickness.reverse()
  const taper =
    thickness.slice(2).every((v, i) => v < thickness[i + 1] + 0.04) &&
    thickness[1] > 0.78 &&
    thickness.at(-1) < 0.28 &&
    thickness.length >= 8
  if (
    Math.abs(skew) > t.height * t.width * 0.05 ||
    Math.min(top, bottom) > center * 0.64 ||
    center > Math.max(top, bottom) * (taper ? 0.91 : 0.83) ||
    Math.max(top, bottom) < t.height * 0.21 ||
    Math.min(top, bottom) < t.height * 0.015
  )
    return null
  return top < bottom ? 'away' : 'home'
}

function faintDiamond({ width: w, height: h, data }, cx, cy) {
  // Dark blue overlays lose several levels to compression. Sample the
  // interior and the outer corners independently. A flat patch or a
  // single bright pixel is not evidence for an unoccupied base.
  function patch(x, y) {
    const rgb = [0, 0, 0]
    let n = 0
    for (let j = Math.round((y - 0.05) * h); j <= Math.floor((y + 0.05) * h); j++)
      for (let i = Math.round((x - 0.03) * w); i <= Math.floor((x + 0.03) * w); i++) {
        const k = 4 * (j * w + i)
        for (let q = 0; q < 3; q++) rgb[q] += data[k + q]
        n++
      }
    const [r, g, b] = rgb.map((c) => c / n)
    return { r, g, b, v: (r * 77 + g * 150 + b * 29) / 256 }
  }
  const outer = [patch(0.07, 0.1), patch(0.93, 0.1), patch(0.5, 0.91)].sort((a, b) => a.v - b.v)
  const bg = outer[1]
  if (bg.v > 64 || outer[2].v - outer[0].v > 10 || bg.g - bg.r < 14 || bg.b - bg.g < 8) return false
  let votes = 0
  for (const [x, y] of [
    [cx, cy],
    [cx - 0.06, cy],
    [cx + 0.06, cy],
    [cx, cy - 0.1],
    [cx, cy + 0.1]
  ]) {
    const a = patch(x, y)
    if (
      a.b > a.g - 3 &&
      a.g > a.r + 8 &&
      a.b - a.r <= 61 &&
      a.v > bg.v + 1.6 &&
      a.v < bg.v + 22 &&
      a.v - bg.v + (a.r - a.b - bg.r + bg.b) * 0.5 >= 6
    )
      votes++
  }
  return votes >= 3
}

// A tight rectangle around three gold/grey diamond indicators. The right light
// is 1B. Require a visible off light; a missing graphic must not clear the bases.
export function readBases({ width: w, height: h, data }) {
  if (w < 20 || h < 12 || w / h < 1.1 || w / h > 2.8) return null
  let bits = 0
  const light = (x, y) => channel(data, 4 * (Math.floor(y * h) * w + Math.floor(x * w)))
  const rim = [light(0.05, 0.07), light(0.95, 0.07), light(0.5, 0.93)].sort((a, b) => a - b)
  const background = rim[1]
  // Unoccupied diamonds on a dark panel can be only slightly lighter than
  // the rim. Require a flat surround and a consistent lift at each light.
  const dim = background < 65 && rim[2] - rim[0] < 9
  for (const [i, [cx, cy]] of [
    [0.82, 0.7],
    [0.5, 0.27],
    [0.18, 0.7]
  ].entries()) {
    let on = 0,
      off = 0,
      shaded = 0,
      total = 0
    const dx = Math.max(1, Math.floor(w * 0.047)),
      dy = Math.max(1, Math.floor(h * 0.075))
    for (let y = Math.floor(cy * h) - dy; y <= Math.floor(cy * h) + dy; y++) {
      for (let x = Math.floor(cx * w) - dx; x <= Math.floor(cx * w) + dx; x++) {
        const at = 4 * (w * y + x)
        const r = data[at],
          g = data[at + 1],
          b = data[at + 2],
          v = channel(data, at)
        const orange = background > 222 && r > 177 && g > 65 && r > g + 56 && g > b + 32
        if (orange || (r >= 145 && g >= 95 && g > b + 30 && r > b + 58 && r >= g - 12)) on++
        else if (
          Math.max(r, g, b) - Math.min(r, g, b) < 59 &&
          Math.abs(v - background) > 22 &&
          v >= 41 &&
          (v < 206 || (background > 229 && v < 223 && v < background - 28))
        )
          off++
        else if (dim && v >= background + 5 && v <= background + 22 && b >= g && g > r + 10 && b - r < 56)
          shaded++
        total++
      }
    }
    if (on >= total * 0.7) bits |= 1 << i
    else if (
      off < total * 0.7 &&
      shaded < total * 0.8 &&
      (on > 0 || !faintDiamond({ width: w, height: h, data }, cx, cy))
    )
      return null
  }
  return bits
}

export function word(image) {
  const t = tile(image)
  if (!t || t.width < t.height || t.height < 9) return null
  const shape = new Float32Array(cols * rows)
  for (let y = 0; y < t.height; y++) {
    const row = (t.top + y) * t.stride + t.left
    const y0 = (y * rows) / t.height,
      y1 = ((y + 1) * rows) / t.height
    for (let x = 0; x < t.width; x++) {
      if (!t.pixels[row + x]) continue
      const x0 = (x * cols) / t.width,
        x1 = ((x + 1) * cols) / t.width
      for (let j = Math.floor(y0); j < y1; j++) {
        const sy = ((Math.min(y1, j + 1) - Math.max(y0, j)) * t.pixels[row + x]) / 255
        for (let i = Math.floor(x0); i < x1; i++) {
          shape[j * cols + i] += sy * (Math.min(x1, i + 1) - Math.max(x0, i))
        }
      }
    }
  }
  let length = 0,
    mean = 0
  for (const v of shape) mean += v
  mean /= shape.length
  for (let i = 0; i < shape.length; i++) {
    shape[i] -= mean
    length += shape[i] ** 2
  }
  if (length < shape.length * 0.018) return null
  length = Math.sqrt(length)
  for (let i = 0; i < shape.length; i++) shape[i] /= length
  return { shape, ratio: t.width / t.height }
}

export function nameShape(image) {
  const sample = word(image)
  if (!sample) throw new Error('이름의 윤곽을 읽지 못했습니다. 이름만 들어가는 영역과 여백을 확인하세요.')
  return sample
}

// On the blue strip and line-score table, require all five letters of
// FINAL. Each pair specifies bright strokes and the gaps between them on
// the normalized 52 x 16 word grid. A dark cut or a numeric inning label
// cannot substitute for a closing caption.
const finalStrokes = [
  [
    [1, 2, 5, 2, 1, 5, 1, 8, 5, 8, 1, 12],
    [6, 5, 6, 12, 8, 10]
  ],
  [
    [11, 3, 11, 6, 11, 9, 11, 13],
    [9, 5, 15, 6, 15, 10]
  ],
  [
    [17, 3, 17, 7, 17, 12, 25, 3, 25, 7, 25, 12, 21, 7, 22, 9],
    [22, 2, 22, 3, 20, 12, 20, 13, 28, 6]
  ],
  [
    [34, 3, 33, 6, 31, 11, 34, 11, 37, 10, 37, 7],
    [30, 4, 39, 4, 34, 14, 42, 9]
  ],
  [
    [44, 3, 44, 7, 44, 11, 45, 13, 48, 14],
    [48, 4, 49, 9, 48, 11]
  ]
]

export function finalMark(image) {
  const line = word(image)
  if (!line || line.ratio < 2.25 || line.ratio > 3.15) return 0
  let hits = 0,
    total = 0
  for (const pair of finalStrokes) {
    for (const [i, points] of pair.entries()) {
      let n = 0
      for (let k = 0; k < points.length; k += 2) {
        const v = line.shape[points[k] + points[k + 1] * cols]
        if (i === 0 ? v > 0.002 : v < -0.002) n++
      }
      if (n < points.length / 2 - 1) return 0
      hits += n
      total += points.length / 2
    }
  }
  return hits / total
}

export function readWord(image, words) {
  if (!words?.length) return null
  const from = word(image)
  if (!from) return null
  let best = null,
    high = -1,
    second = -1
  for (const entry of words) {
    let score = -1
    for (const target of entry.shapes) {
      const widthError = Math.abs(Math.log(from.ratio / target.ratio))
      if (widthError > 0.25) continue
      let value = 0
      for (let k = 0; k < target.shape.length; k++) value += from.shape[k] * target.shape[k]
      if (value < 0.7) continue
      let local = 1
      if (target.parts > 1) {
        for (let part = 0; part < target.parts; part++) {
          let ab = 0,
            aa = 0,
            bb = 0
          const x1 = Math.round((cols * part) / target.parts),
            x2 = Math.round((cols * (part + 1)) / target.parts)
          for (let y = 0; y < rows; y++)
            for (let x = x1; x < x2; x++) {
              const k = y * cols + x,
                a = from.shape[k],
                b = target.shape[k]
              ab += a * b
              aa += a * a
              bb += b * b
            }
          local = Math.min(local, ab / Math.sqrt(aa * bb))
        }
      }
      if (local >= 0.89) score = Math.max(score, value - widthError * 0.55)
    }
    if (score > high) {
      second = high
      high = score
      best = entry.value
    } else if (score > second) second = score
  }
  return high >= 0.85 && high - second >= 0.052 ? best : null
}

// Cache font samples only. A captured glyph, a player, the assigned team
// and a hand-edited dictionary must not leak into another reading.
const preparedFonts = new WeakMap()
function fontShapes(createCanvas) {
  let ctx
  const rendered = new Map()
  function shapes(label) {
    if (rendered.has(label)) return rendered.get(label)
    ctx ??= createCanvas(1280, 54).getContext('2d', { willReadFrequently: true })
    const list = []
    for (const weight of [500, 700, 850])
      for (const size of [16, 20, 25, 31, 38])
        for (const bright of [false, true]) {
          ctx.font =
            weight +
            ' ' +
            size +
            'px "Arial", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif'
          const width = Math.ceil(ctx.measureText(label).width) + 10
          if (width > ctx.canvas.width) continue
          ctx.fillStyle = bright ? '#fafafa' : '#101010'
          ctx.fillRect(0, 0, width, 54)
          ctx.fillStyle = bright ? '#121a26' : '#fff'
          ctx.fillText(label, 5, 42)
          const item = word(ctx.getImageData(0, 42 - size - 3, width, size + 13))
          if (item) list.push({ ...item, parts: /^[가-힣]+$/.test(label) ? label.length : 1 })
        }
    rendered.set(label, list)
    return list
  }
  // Suppress Korean matching if the host only draws the same missing-glyph box.
  const glyph = shapes('경기')[0]?.shape,
    reference = shapes('투수')[0]?.shape
  const hangul = glyph && reference && glyph.some((v, k) => Math.abs(v - reference[k]) > 0.008)
  return { shapes, hangul, createCanvas }
}
const endingWords = ['경기종료', '경기 종료', 'FINAL']

// Do the expensive canvas work before the first request for a video
// frame. A layout found several minutes in can then build its exact
// dictionary without interrupting playback or the live capture queue.
export async function prepareWords(createCanvas, lineup) {
  let font = preparedFonts.get(lineup)
  if (font?.createCanvas !== createCanvas) {
    font = fontShapes(createCanvas)
    preparedFonts.set(lineup, font)
  }
  const labels = new Set([...lineup.map((p) => p.name), ...Object.keys(captionCodes), ...endingWords])
  let slice = performance.now()
  for (const label of labels) {
    if (!font.hangul && /[가-힣]/.test(label)) continue
    font.shapes(label)
    if (performance.now() - slice >= 16) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      slice = performance.now()
    }
  }
}

// The name dictionary contains only entries in the supplied roster.
export function wordBank(createCanvas, boxes, lineup = [], source = lineup) {
  const need = ['batter', 'pitcher', 'call', 'final', ...Object.keys(teamNameBoxes)].filter(
    (field) => boxes[field]
  )
  if (!need.length) return {}
  const ready = preparedFonts.get(source)
  const { hangul, shapes } = ready?.createCanvas === createCanvas ? ready : fontShapes(createCanvas)
  function dictionary(entries) {
    const index = new Map()
    for (const [label, value] of entries) {
      if (!hangul && /[가-힣]/.test(label)) continue
      const list = index.get(value) ?? []
      list.push(...shapes(label))
      index.set(value, list)
    }
    return [...index].map(([value, shapes]) => ({ value, shapes }))
  }
  const bank = {}
  if (boxes.call) bank.call = dictionary(Object.entries(captionCodes))
  if (boxes.final) bank.final = dictionary(endingWords.map((label) => [label, true]))
  for (const field of ['batter', 'pitcher']) {
    const roster = lineup.filter((p) => (p.slot === 'P') === (field === 'pitcher'))
    for (const side of [...teams, null]) {
      const k = side ? side + 'Player' : field
      if (!boxes[k]) continue
      const names = new Set(roster.filter((p) => !side || p.side === side).map((p) => p.name))
      const entries = dictionary([...names].map((name) => [name, name]))
      if (!side) for (const entry of entries) entry.players = roster.filter((p) => p.name === entry.value)
      bank[side ? k + field : field] = entries
    }
  }
  return bank
}

// The worker sends only normalized glyph features. Create the comparison
// bank lazily, as few games have editorial captions naming a hitter.
export function captionReader(createCanvas, players) {
  let last, words
  return (observed) => {
    const rows = players?.()
    if (!rows?.length || !observed?.length) return
    if (last !== rows) {
      last = rows
      words = wordBank(
        createCanvas,
        { batter: true },
        rows.filter((p) => p.slot !== 'P' && /^[가-힣]{2,4}$/.test(p.name)),
        rows
      ).batter
    }
    return readTitleName(observed, words)
  }
}
export function readGraphics(board, getImage, readDigit) {
  const result = {}
  for (const field of Object.keys(graphicFields)) {
    if (['recap', 'season', 'rhe', 'linescore', 'mph', 'pitchType'].includes(field) || !board.boxes[field])
      continue
    const image = getImage(field)
    if (field === 'pitchTally') {
      const digits = readDigit(image, true, field)
      if (/^(?:0|[1-9]\d?|1\d\d)$/.test(digits)) result.pitchTally = Number(digits)
      continue
    }
    if (field === 'kmh') {
      const digits = readDigit(image, true, field)
      if (/^[1-9]\d{1,2}$/.test(digits) && isSpeed(Number(digits), 'kmh')) result.kmh = Number(digits)
      continue
    }
    let value =
      field === 'batterNo' || field === 'pitcherNo'
        ? readDigit(image, true)
        : field === 'slot'
          ? readDigit(image, false, field)
          : field === 'side'
            ? board.layout === 'stack'
              ? stackHalf(image)
              : readHalf(image)
            : field === 'bases'
              ? readBases(image)
              : readWord(image, board.words?.[field])
    if (
      !value &&
      (field === 'batter' || field === 'pitcher') &&
      ['left', 'center', 'numeric', 'stack'].includes(board.layout) &&
      board.words?.[field]?.length
    ) {
      const batting = field === 'batter'
      const side = batting ? result.side : opposite(result.side)
      const slot = batting ? result.slot : 'P'
      const pattern = word(image)
      value = readHangulName(pattern, board.words[field], side, slot)
      if (!value && board.layout === 'stack') value = readCompactName(pattern, board.words[field], side, slot)
    }
    if (value != null && (field !== 'slot' || (value >= 1 && value <= 9))) result[field] = value
  }
  if (board.layout === 'stack' && result.pitchTally != null && result.kmh != null) {
    delete result.pitchTally
    delete result.kmh
  }
  if (result.side) {
    if (board.boxes.mph) {
      const image = getImage('mph')
      const speed = readPitchBand(image, result.side)
      if (speed) Object.assign(result, speed)
      else if (!board.boxes.pitchTally) {
        const n = readPitchTally(image, result.side)
        if (n != null) result.pitchTally = n
      }
    }
    for (const side of teams) {
      const key = side + 'Player'
      if (!board.boxes[key]) continue
      const role = result.side === side ? 'batter' : 'pitcher'
      const image = getImage(key)
      const labels = board.words?.[key + role]
      let value = readWord(image, labels)
      if (!value && board.layout === 'strip')
        value = readStripName(
          image,
          side === 'home',
          labels?.map((entry) => entry.value)
        )
      if (value != null) result[role] = value
    }
  }
  return result
}

// Condensed Latin baseball strip. Each glyph is represented by a small
// grid of stem strengths (6 by 7, dark to light). The same strokes are
// used for the independent AB-H header and the list of prior outcomes.
// Coordinates are in units of a 504-pixel HOY band including both margins.
// No names, event times, complete words or scores are stored in the font.
const glyphs = {
  H: '550055 771177 772277 787787 773377 771177 660066',
  O: '256652 674476 760067 760067 760067 674476 367763',
  Y: '540045 760067 476674 167761 026620 026620 025520',
  1: '550000 770000 770000 770233 770112 770000 660000',
  2: '256652 675576 452275 367764 773343 773475 677776',
  3: '256652 575476 342276 003686 122376 473475 267763',
  4: '550045 770067 770067 787787 333477 000067 000066',
  F: '566632 775432 762110 787620 773210 760000 650000',
  C: '256652 674476 661144 660000 660022 673476 377763',
  K: '540352 763751 776720 788500 777610 764750 652462',
  B: '566642 775575 762475 787785 763475 773475 677763',
  G: '256642 674575 662354 663675 662485 663475 367762',
  D: '566642 775575 761276 760275 760275 773475 677763',
  P: '566642 775575 762376 786675 774420 761000 650000',
  R: '566642 775575 762376 786675 776475 771275 660065',
  S: '256652 675576 661244 467764 232376 573475 367763'
}
glyphs[0] = glyphs.O
const stripLetters = Object.fromEntries(
  Object.entries(glyphs).map(([stripGlyph, rows]) => [
    stripGlyph,
    Array.from(rows.replaceAll(' ', ''), Number)
  ])
)
function stripLevel(d, w, h, x, y) {
  const fx = (x * w) / 504 - 0.5,
    fy = y * h - 0.5
  const u = Math.floor(fx),
    v = Math.floor(fy)
  const dx = fx - u,
    dy = fy - v,
    k = v * w + u
  return Math.max(
    0,
    Math.min(
      8,
      ((d[k] * (1 - dx) + d[k + 1] * dx) * (1 - dy) + (d[k + w] * (1 - dx) + d[k + w + 1] * dx) * dy - 56) /
        17
    )
  )
}
function stripGlyph(d, w, h, x, chars) {
  const found = []
  for (const c of chars) {
    const ref = stripLetters[c]
    let best = Infinity
    for (let dx = -1.25; dx <= 1.25; dx += 0.5) {
      let err = 0
      for (let i = 0; i < 42; i++) {
        const y = 0.185 + (0.64 * (Math.floor(i / 6) + 0.5)) / 7
        const g = stripLevel(d, w, h, x + dx + (8 * ((i % 6) + 0.5)) / 6, y)
        err += (g - ref[i]) ** 2
      }
      best = Math.min(best, err / 42)
    }
    found.push([c, best])
  }
  return found.sort((a, b) => a[1] - b[1])
}
// Commas occupy only the baseline. Split using the upper part of the line.
function stripRuns(d, w, h) {
  const a = []
  for (let x = Math.floor(0.28 * w); x < w; x++) {
    let n = 0
    for (let y = Math.round(h * 0.17); y < Math.round(h * 0.715); y++) if (d[y * w + x] > 127) n++
    if (n >= Math.floor(0.1 * h) + 1 || (n === 1 && d[Math.round(h * 0.5) * w + x] > 152)) {
      // Two letters (notably KS) may have three clear columns
      // between them. The comma and its spacing leave a wider gap.
      if (!a.length || x - a.at(-1)[1] > w * 0.0067) a.push([x, x + 1])
      else a.at(-1)[1] = x + 1
    }
  }
  return a.map(([x, b]) => [(x * 504) / w, ((b - x) * 504) / w])
}
// The suffix of a G or GDP lists fielders. Use it to locate the end of
// the play, without assigning any individual defensive credit.
function stripOutcome(d, w, h, x, len) {
  const check = (off, c, limit = 2.5) => stripGlyph(d, w, h, x + off, c)[0][1] <= limit
  const [[c, cost], [, alternate]] = stripGlyph(d, w, h, x, '2B3HKFGPS')
  if (len >= 8 && len < 12.5 && !(c === 'F' && cost < 2 && len >= 11)) {
    if (c === 'K' && cost < 2.1) return 'K'
    if (check(3, 'B', 1.9) && stripLevel(d, w, h, x + 1, 0.5) > 4) return '1B'
    return
  }
  if (cost > 3.65 || alternate - cost < 0.34) return
  if (c === 'G') {
    if (len > 40 && len < 70 && check(8, 'D') && check(16, 'P')) return 'DP'
    if (len >= 24 && len <= 34) return 'GO'
  }
  if (c === 'S' && len >= 18 && len <= 26 && check(8, 'F')) return 'SF'
  if (c === 'P' && len >= 12 && len <= 17.5) return 'PO'
  if (c === 'F') {
    if (len >= 19 && len <= 25) {
      const [[letter, q], [, alt]] = stripGlyph(d, w, h, x + 7, 'FC')
      if (q < 3.3 && alt - q > 1.25) return letter === 'C' ? 'FC' : 'FO'
    }
    if (len >= 11 && len <= 17.5) return 'FO'
  }
  if (len < 13 || len > 18.5) return
  if (c === 'H' && check(8, 'R')) return 'HR'
  if (c === 'K' && check(8, 'S')) return 'K'
  if (['2', '3', 'B'].includes(c) && check(8, 'B')) return c + 'B'
}
export function readRecap({ data, width: w, height: h }) {
  if (w < 315 || h < 12 || w / h < 24 || w / h > 30 || w * h > 100000) return null
  const d = new Uint8Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = channel(data, i * 4)
  if (
    stripLevel(d, w, h, 102, 0.5) > 2 ||
    stripLevel(d, w, h, 132, 0.45) < 3 ||
    stripLevel(d, w, h, 132, 0.7) < 3 ||
    stripLevel(d, w, h, 140, 0.45) > 2
  )
    return null
  if (
    stripGlyph(d, w, h, 14, 'H')[0][1] > 4.25 ||
    stripGlyph(d, w, h, 23, 'O')[0][1] > 3.5 ||
    stripGlyph(d, w, h, 32, 'Y')[0][1] > 4
  )
    return null
  const [[a, cost], [, other]] = stripGlyph(d, w, h, 59, '01234')
  const [[b, hCost], [, hOther]] = stripGlyph(d, w, h, a === '1' ? 68 : 74, '01234')
  if (Math.max(cost, hCost) > 3.2 || Math.min(other - cost, hOther - hCost) < 0.65) return null
  const blocks = stripRuns(d, w, h)
  if (!blocks.length || blocks.length > 5 || Math.abs(blocks[0][0] - 149) > 3.5) return null
  const codes = blocks.map(([left, width]) => stripOutcome(d, w, h, left, width))
  if (codes.some((c) => !c)) return null
  const s = a + '-' + b + '|' + codes.join(',')
  return recapCodes(s) ? s : null
}
