import { readHalf, readBases, wordBank } from './graphics.mjs'
import { region, calibrate, readBoard } from './vision.mjs'
import { placeBoxes } from './screen-layout.mjs'
import { practice } from './demo.mjs'
import { findStack, stackHalf, stackReference } from './stacked-board.mjs'

// Fixed geometry only. No scores, time offsets, roster or calibration
// pixels from any reference game can enter a new recording here.
function layout(label, w, h, fields) {
  return {
    label,
    boxes: Object.fromEntries(
      Object.entries(fields).map(([k, b]) => [k, b.map((v, i) => v / (i % 2 ? h : w))])
    )
  }
}
export const scoreLayouts = {
  left: layout('좌측 상단 · 팀명과 옆 점수', 800, 450, {
    anchor: [45, 36, 37, 32],
    away: [85, 36, 17, 15],
    home: [85, 53, 17, 15],
    inning: [140, 56, 10, 12],
    side: [150, 56, 12, 12],
    bases: [136, 38, 29, 19],
    balls: [109.5, 38.6, 25.3, 9.1],
    strikes: [109.5, 47.2, 17, 9.1],
    outs: [109.5, 55.8, 17, 9.1],
    pitcher: [54.2, 69, 29, 11],
    batter: [53.8, 80.45, 28, 10.7],
    slot: [46.8, 79.25, 6.2, 10.8]
  }),
  center: layout('좌측 상단 · 팀별 색상', 1200, 677, {
    anchor: [55, 52, 58, 44],
    away: [115, 51, 23, 22],
    home: [115, 75, 23, 22],
    inning: [144, 81, 18, 17],
    side: [162, 81, 15, 17],
    bases: [145, 51, 39, 30],
    balls: [197, 55, 33, 11.5],
    strikes: [197, 69, 22, 11.5],
    outs: [197, 83, 22, 11.5],
    pitcher: [55, 103, 52, 19],
    pitchTally: [203, 103, 24, 19],
    batter: [69, 124, 52, 19],
    slot: [54, 124, 14, 20]
  }),
  numeric: layout('좌측 상단 · 숫자 카운트', 800, 410, {
    anchor: [16, 21, 37, 40],
    away: [55, 21, 26, 20],
    home: [55, 43, 26, 18],
    inning: [29.45, 63, 10.65, 12.5],
    side: [19, 63, 12, 12],
    bases: [83, 21, 40, 26],
    outs: [103, 64, 20, 11],
    countDigits: [55, 63, 24, 13],
    batter: [21, 78, 41, 13],
    pitchTally: [103, 49, 16, 12]
  }),
  strip: layout('하단 가로형 · VTV', 1920, 1080, {
    anchor: [144, 946, 110, 74],
    away: [297, 950, 68, 70],
    home: [563, 948, 62, 72],
    inning: [680, 958, 40, 56],
    side: [636, 966, 44, 36],
    bases: [738, 950, 90, 60],
    outs: [850, 972, 58, 30],
    countDigits: [912, 958, 90, 56],
    rhe: [726, 765, 279, 198],
    mph: [111, 900, 519, 37.5],
    season: [510, 822, 1065, 150],
    recap: [822, 828, 756, 28],
    awayPlayer: [112, 900, 202, 34],
    homePlayer: [374, 900, 199, 34]
  }),
  stack: { label: '좌측 상단 · 세로 이닝과 가로 카운트' },
  exercise: { label: '우측 상단 · 실습 배치', boxes: practice.boxes }
}

const stripEndings = [
  layout('종료 점수', 1920, 1080, {
    anchor: [905, 936, 105, 50],
    away: [827, 934, 50, 53],
    home: [1042, 934, 47, 53]
  }).boxes,
  layout('종료 이닝표', 1280, 720, {
    // Keep the moving horizontal rule below FINAL outside the word.
    // Otherwise inning columns can look like the compact R/H/E card.
    anchor: [183, 479, 56, 23],
    away: [871, 517, 38, 48],
    home: [866, 584, 50, 54],
    linescore: [290, 506, 758, 139]
  }).boxes
]

const formats = Object.entries(scoreLayouts)
const full = [0, 0, 1, 1]
function qualified(r) {
  return (
    r?.kind === 'score' &&
    r.inning >= 1 &&
    r.inning <= 30 &&
    r.away <= 49 &&
    r.home <= 49 &&
    r.counts?.length === 3 &&
    (r.graphics?.side === 'away' || r.graphics?.side === 'home') &&
    r.graphics.bases != null
  )
}

const sampleSize = [1280, 720]
function frame(ctx, area, canvas) {
  const { width, height } = ctx.canvas
  if (width === 1280 && height === 720 && area === full) return ctx
  const [x, y, w, h] = area
  canvas.drawImage(ctx.canvas, x * width, y * height, w * width, h * height, 0, 0, 1280, 720)
  return canvas
}
// Keep boxes in the tab coordinate system so the manual editor still opens
// on the visible board. Only the digit reader uses the normalized frame.
function position(board, ctx, area, canvas, key) {
  const boxes = board.boxes
  const result = { ...board, aspect: ctx.canvas.width / ctx.canvas.height, boxes: placeBoxes(boxes, area) }
  result.normalize = (raw) => ({ ctx: frame(raw, area, canvas), boxes })
  result.viewport = area.join(',')
  result.layout = key
  if (key === 'strip') result.closingFormats = stripEndings
  return result
}

function tryFormat(view, key, templates) {
  const shape = scoreLayouts[key]
  if (!shape) return
  const b = key === 'stack' ? findStack(view) : shape.boxes
  const half = key === 'stack' ? stackHalf : readHalf
  if (!b || !half(region(view, b.side)) || readBases(region(view, b.bases)) == null) return
  try {
    const board = calibrate(view, b, templates, {}, false, key)
    const r = readBoard(view, board, templates)
    if (qualified(r)) return { key, board, reading: r }
  } catch {
    // Other layouts, transition frames and clipped digits are expected.
  }
}

// The user can save the recognized layout and recreate it at a selected
// reference frame. Import a key, never image data or a callback.
export function restoreBoard(ctx, profile, templates, createCanvas, lineup = []) {
  const { layout: key, boxes } = profile
  if (key === undefined) return calibrate(ctx, boxes, templates, wordBank(createCanvas, boxes, lineup))
  if (typeof key !== 'string' || !Object.hasOwn(scoreLayouts, key))
    throw Error('알 수 없는 점수판 배치입니다.')
  const fixed = key === 'stack' ? stackReference(boxes) : scoreLayouts[key].boxes
  if (
    !fixed ||
    !boxes ||
    Object.keys(boxes).length !== Object.keys(fixed).length ||
    Object.entries(fixed).some(
      ([name, rect]) =>
        !Array.isArray(boxes[name]) ||
        boxes[name].length !== 4 ||
        rect.some((value, i) => boxes[name][i] !== value)
    )
  )
    throw Error(
      '자동 탐색한 영역과 설정 파일의 점수판 위치가 다릅니다. 수동 위치로 사용하려면 layout 항목을 지우세요.'
    )
  const canvas = createCanvas(...sampleSize).getContext('2d', { willReadFrequently: true })
  const view = frame(ctx, full, canvas)
  const result = position(
    calibrate(view, boxes, templates, wordBank(createCanvas, boxes, lineup), false, key),
    ctx,
    full,
    canvas,
    key
  )
  return result
}

export class BoardFinder {
  constructor(createCanvas, templates) {
    this.createCanvas = createCanvas
    this.templates = templates
    this.reset()
  }
  reset() {
    this.candidate = null
    this.last = -Infinity
    this.canvas = null
  }
  sample(ctx, ms, area = null, lastMotion = ms) {
    const aperture = area ?? full
    const { width, height } = ctx.canvas
    const w = aperture[2] * width,
      h = aperture[3] * height
    if (w < 600 || h < 300 || Math.abs(w / h - 16 / 9) > 0.25) {
      this.reset()
      return
    }
    if (ms <= this.last || ms - this.last > 800) this.reset()
    this.last = ms
    const previous = this.candidate
    this.canvas ??= this.createCanvas(...sampleSize).getContext('2d', { willReadFrequently: true })
    const view = frame(ctx, aperture, this.canvas)
    if (previous && previous.shape === String(aperture)) {
      const reading = readBoard(view, previous.board, this.templates)
      if (
        qualified(reading) &&
        reading.similarity > 0.89 &&
        reading.away === previous.reading.away &&
        reading.home === previous.reading.home &&
        reading.inning === previous.reading.inning &&
        reading.graphics.side === previous.reading.graphics.side
      ) {
        previous.count++
        if (previous.count >= 3 && ms - previous.at >= 400 && lastMotion > previous.at && lastMotion <= ms) {
          const result = position(previous.board, ctx, aperture, this.canvas, previous.key)
          result.at = ms
          result.detected = true
          this.reset()
          return result
        }
        return
      }
    }
    this.candidate = null
    for (const [key] of formats) {
      if (key !== 'stack' && (w < 700 || h < 355)) continue
      const match = tryFormat(view, key, this.templates)
      if (!match) continue
      if (this.candidate) {
        this.candidate = null
        return
      }
      this.candidate = { ...match, at: ms, count: 1, shape: String(aperture) }
    }
  }
  observe(ctx, ms, reading, probe, lineup, area = null) {
    if (reading.kind !== 'visual') {
      this.reset()
      return
    }
    const board = this.sample(ctx, ms, area, probe.changed)
    if (!board) return
    board.words = wordBank(this.createCanvas, board.boxes, lineup)
    return board
  }
}

export function boardScanText(scan) {
  if (!scan?.layout) return '지원하는 점수판 배치를 찾지 못했습니다. 선수와 공의 움직임만 분석했습니다.'
  return (
    '점수판 자동 탐색 · ' +
    scoreLayouts[scan.layout].label +
    ' · ' +
    (scan.at / 1000).toFixed(2) +
    '초에 배치를 확인했습니다.'
  )
}
