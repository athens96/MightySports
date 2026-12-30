import {
  readGraphics,
  teamNameBoxes,
  nameField,
  nameShape,
  readHalf,
  readRecap,
  finalMark
} from './graphics.mjs'
import { graphicFields, parseLineScore } from './lineup.mjs'
import { readSeason } from './season-card.mjs'
import { InningBreak, PanelBreak, panelEdge } from './intermission.mjs'
import { BroadcastMarks } from './broadcast-mark.mjs'
import { stackDigits } from './stacked-board.mjs'

// All pixels stay in the page. Only fixed parts of the score graphic are compared.
function gray({ data, width, height }) {
  const values = new Uint8Array(width * height)
  for (let i = 0; i < values.length; i++) {
    const p = i * 4
    values[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8
  }
  return values
}

export function region(ctx, box) {
  if (
    !Array.isArray(box) ||
    box.length !== 4 ||
    !box.every(Number.isFinite) ||
    box[0] < 0 ||
    box[1] < 0 ||
    box[2] <= 0 ||
    box[3] <= 0 ||
    box[0] + box[2] > 1.000001 ||
    box[1] + box[3] > 1.000001 ||
    box[2] * box[3] > 0.12
  ) {
    throw new Error('영상 안에서 작은 영역을 지정하세요.')
  }
  const [x, y, w, h] = box.map((v, i) => Math.round(v * (i % 2 ? ctx.canvas.height : ctx.canvas.width)))
  return ctx.getImageData(x, y, Math.max(w, 1), Math.max(h, 1))
}

function signature(image) {
  const { width: w, height: h } = image
  const pixels = gray(image)
  const grid = new Float32Array(48 * 24)
  const counts = new Uint32Array(grid.length)
  let sum = 0
  for (let i = 0; i < pixels.length; i++) {
    const k = Math.floor(((i % w) * 48) / w) + Math.floor((Math.floor(i / w) * 24) / h) * 48
    grid[k] += pixels[i]
    counts[k]++
    sum += pixels[i]
  }
  const mean = sum / pixels.length
  let norm = 0
  for (let k = 0; k < grid.length; k++) {
    grid[k] = counts[k] ? grid[k] / counts[k] - mean : 0
    norm += grid[k] ** 2
  }
  norm = Math.sqrt(norm)
  if (norm / Math.sqrt(Math.min(grid.length, pixels.length)) < 12) return null
  return grid.map((v) => v / norm)
}

const lampKeys = ['balls', 'strikes', 'outs']

export function calibrate(ctx, boxes, templates, words = {}, endCard = false, layout = null) {
  const lamps = lampKeys.filter((k) => boxes[k])
  if (boxes.countDigits) {
    if (lamps.length !== 1 || !boxes.outs)
      throw new Error(
        '숫자 볼카운트와 아웃 표시등 두 칸을 각각 지정하세요. B·S 표시등은 함께 쓸 수 없습니다.'
      )
    lamps.push('countDigits')
  } else if (lamps.length && lamps.length !== 3)
    throw new Error('B·S·O 표시등 세 줄 또는 숫자 볼카운트와 아웃 표시등을 지정하세요.')
  const teams = Object.keys(teamNameBoxes).filter((name) => boxes[name])
  if (boxes.mph && (!boxes.side || boxes.kmh))
    throw new Error('VTV 구속 영역은 초·말 표시와 함께 지정하세요. km/h 영역과는 따로 사용합니다.')
  if (teams.length && (!boxes.side || boxes.batter || boxes.pitcher))
    throw new Error('팀별 선수명에는 초·말 화살표가 필요합니다. 고정 타자명·투수명과는 따로 사용하세요.')
  const optional = [...Object.keys(graphicFields), ...teams].filter((name) => boxes[name])
  for (const name of ['anchor', 'away', 'home', ...(boxes.inning ? ['inning'] : []), ...lamps, ...optional]) {
    const box = boxes[name]
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) {
      throw new Error('팀명과 원정·홈 점수 영역을 먼저 지정하세요.')
    }
    const [x, y, w, h] = box
    if (
      x < 0 ||
      y < 0 ||
      x + w > 1.000001 ||
      y + h > 1.000001 ||
      w * ctx.canvas.width < 6 ||
      h * ctx.canvas.height < 9 ||
      w * h > (endCard && name === 'linescore' ? 0.24 : 0.12)
    ) {
      throw new Error('각 영역에 글자와 여백이 조금만 들어가도록 다시 그려 주세요.')
    }
  }
  const [ax, ay, aw, ah] = boxes.away
  const [hx, hy, hw, hh] = boxes.home
  const overlap =
    Math.max(0, Math.min(ax + aw, hx + hw) - Math.max(ax, hx)) *
    Math.max(0, Math.min(ay + ah, hy + hh) - Math.max(ay, hy))
  if (overlap > Math.min(aw * ah, hw * hh) * 0.3) throw new Error('두 팀의 점수 영역이 겹칩니다.')
  const anchor = signature(region(ctx, boxes.anchor))
  if (!anchor) throw new Error('팀명이 뚜렷한 영역을 선택하세요. 단색 배경은 기준으로 쓸 수 없습니다.')
  const board = {
    boxes: structuredClone(boxes),
    anchor,
    aspect: ctx.canvas.width / ctx.canvas.height,
    words,
    ...(layout ? { layout } : {}),
    ...(endCard ? { endCard: true } : {})
  }
  const trial = readBoard(ctx, board, templates)
  if (endCard && boxes.linescore && !trial.graphics?.linescore)
    throw new Error(
      '이닝별 합계와 점수를 확인할 수 없습니다. 1~9회와 득점·안타·실책 숫자 12칸씩 두 줄을 감싸세요.'
    )
  if (trial.kind !== 'score') {
    const fields = [
      ['away', '원정 점수'],
      ['home', '홈 점수'],
      ['inning', '이닝']
    ].filter(([k]) => (k !== 'inning' || boxes.inning) && trial[k] == null)
    throw new Error(fields.map(([, text]) => text).join(' · ') + ' 판독 실패. 숫자와 작은 여백만 포함하세요.')
  }
  if (lamps.length && !trial.counts)
    throw new Error(
      boxes.countDigits
        ? '볼카운트와 아웃을 읽지 못했습니다. 0-0 형식의 숫자 두 개와 가운데 선을 한 번에 감싸세요.'
        : 'B·S·O 표시등을 읽지 못했습니다. 표시등만 포함하거나 B·S·O 설정을 지우세요.'
    )
  return board
}

export function calibrateEnding(ctx, { anchor, away, home, linescore }, templates) {
  return calibrate(ctx, { anchor, away, home, ...(linescore ? { linescore } : {}) }, templates, {}, true)
}

export function captureName(ctx, board, ref, templates) {
  const { side, slot, name } = ref
  const role = slot === 'P' ? 'pitcher' : 'batter'
  const key = nameField(board.boxes, side, role)
  if (!key) throw new Error('점수판 설정에서 이 선수의 이름 영역을 먼저 지정하세요.')
  const currentReading = readBoard(ctx, board, templates)
  if (currentReading.kind !== 'score' || currentReading.endCard)
    throw new Error('점수판과 선수 이름이 함께 보이는 장면을 선택하세요.')
  const view = board.normalize ? board.normalize(ctx) : { ctx, boxes: board.boxes }
  if (view.boxes.side) {
    const current = readHalf(region(view.ctx, view.boxes.side))
    if (!current || (side === current) !== (role === 'batter'))
      throw new Error('공격팀과 타자·투수 역할이 맞는지 확인하세요.')
  }
  const shape = nameShape(region(view.ctx, view.boxes[key]))
  const group = key === role ? key : key + role
  const list = (board.words[group] ??= [])
  let entry = list.find((item) => item.value === name)
  if (!entry) {
    entry = { value: name, shapes: [] }
    list.push(entry)
  }
  entry.shapes = entry.shapes.filter(
    (s) => !s.reference || s.reference.side !== side || s.reference.slot !== slot
  )
  entry.shapes.push({ ...shape, reference: ref })
  return ref
}

export function readBoard(ctx, board, templates) {
  if (Math.abs(ctx.canvas.width / ctx.canvas.height - board.aspect) > 0.025) {
    return { kind: 'absent', similarity: 0 }
  }
  const original = ctx
  if (board.normalize) {
    const view = board.normalize(ctx)
    ctx = view.ctx
    board = { ...board, boxes: view.boxes }
  }
  const { boxes, anchor } = board
  const current = signature(region(ctx, boxes.anchor))
  const similarity = current
    ? Math.min(
        1,
        current.reduce((v, x, i) => v + x * anchor[i], 0)
      )
    : 0
  if (board.endCard)
    return similarity < 0.91 ? { kind: 'absent', similarity } : readEnding(ctx, boxes, templates, similarity)
  if (similarity < 0.72) {
    if (!board.ending && board.closingFormats) {
      for (const format of board.closingFormats) {
        const match = finalMark(region(ctx, format.anchor))
        if (match >= 0.92) return readEnding(ctx, format, templates, match)
      }
    }
    const alternate = board.ending
      ? readBoard(original, board.ending, templates)
      : { kind: 'absent', similarity }
    if (alternate.kind === 'absent') {
      const recap = boxes.recap && readRecap(region(ctx, boxes.recap))
      if (recap) alternate.recap = recap
      else if (boxes.season) {
        const season = readSeason(region(ctx, boxes.season), seasonDigits)
        if (season) alternate.season = season
      }
      if (!recap && !alternate.season && boxes.rhe) {
        const rhe = readTotals(ctx, boxes.rhe, templates)
        // A full line score can appear shortly before its FINAL label.
        // Its middle innings overlap the compact R/H/E boxes. Reject the
        // small table while the full 24 cells and two totals agree, and
        // still require the separate closing mark for a final score.
        if (rhe) {
          const cards = board.closingFormats ?? (board.ending ? [board.ending.boxes] : [])
          const full = cards.some(
            (format) => format.linescore && readEnding(ctx, format, templates, 0).kind === 'score'
          )
          if (!full) alternate.rhe = rhe
        }
      }
    }
    return alternate
  }
  // Numeric count graphics often use a condensed font with an undecorated vertical 1.
  if (boxes.countDigits) templates = withBlockDigits(templates)
  else if (boxes.balls && boxes.side && boxes.bases) templates = withLampDigits(templates)
  const stacked = board.layout === 'stack'
  const small = (image, field) =>
    stackDigits(image, field, (sample, q) => matchDigits(splitGlyphs(sample, false, q), templates, 3))
  const number = (field) => {
    const image = region(ctx, boxes[field])
    if (!stacked) return readNumber(image, templates)
    const digits = small(image, field)
    return digits && digits.length <= 2 ? Number(digits) : null
  }
  const away = number('away')
  const home = number('home')
  let inning = boxes.inning ? number('inning') : null
  if (inning != null && (inning < 1 || inning > 30)) inning = null
  const readable = away != null && home != null && (!boxes.inning || inning != null)
  let counts = null
  if (readable && boxes.countDigits) {
    const pair = readCountDigits(region(ctx, boxes.countDigits), templates)
    const outs = readLamps(region(ctx, boxes.outs), 'outs')
    if (pair && outs != null) counts = [...pair, outs]
  } else if (readable && boxes.balls) {
    const lamps = lampKeys.map((k) => readLamps(region(ctx, boxes[k]), k, stacked))
    if (lamps.every((n) => n != null)) counts = lamps
  }
  const graphics =
    readable &&
    readGraphics(
      board,
      (field) => region(ctx, boxes[field]),
      (image, jersey, field) => {
        if (stacked && ['slot', 'kmh', 'pitchTally'].includes(field)) {
          const digits = small(image, field)
          return field === 'slot' && digits ? Number(digits) : digits
        }
        if (field === 'pitchTally' && board.layout === 'numeric')
          return matchingText(image, templates, [0.36, 0.4, 0.44, 0.5, 0.55, 0.61, 0.67], 3)
        return jersey ? readDigits(image, templates, 3) : readNumber(image, templates)
      }
    )
  return {
    kind: readable ? 'score' : 'unreadable',
    similarity,
    away,
    home,
    inning,
    counts,
    ...(graphics && Object.keys(graphics).length ? { graphics } : {})
  }
}

// Light rows are optional. A missing row is unknown, not an all-off row.
export function readLamps({ width, height, data }, key, stacked = false) {
  const total = key === 'balls' ? 3 : 2
  const step = width / total
  if (height < 6 || step < 5) return null
  let lit = 0
  for (let cell = 0; cell < total; cell++) {
    const rim = [0, 0, 0, 0]
    const outline = [255, 255, 255, 255]
    let r = 0,
      g = 0,
      b = 0,
      n = 0,
      low = 255,
      high = 0
    for (let y = 0; y < height; y++) {
      for (let x = Math.round(step * cell); x < Math.round(step * (cell + 1)); x++) {
        const p = 4 * (y * width + x)
        const light = (data[p] + data[p + 1] + data[p + 2]) / 3
        low = Math.min(low, light)
        high = Math.max(high, light)
        const dx = x / step - cell - 0.5,
          dy = y / height - 0.5
        if (Math.abs(dx) > 0.22 || Math.abs(dy) > 0.22) {
          const edge =
            Math.abs(dy) <= 0.17 && Math.abs(dx) > 0.22
              ? dx < 0
                ? 0
                : 1
              : Math.abs(dx) <= 0.17 && Math.abs(dy) > 0.22
                ? dy < 0
                  ? 2
                  : 3
                : -1
          if (edge !== -1) {
            rim[edge] = Math.max(rim[edge], light)
            outline[edge] = Math.min(outline[edge], light)
          }
        }
        if (Math.abs(dy) > 0.17 || Math.abs(dx) > 0.17) continue
        r += data[p]
        g += data[p + 1]
        b += data[p + 2]
        n++
      }
    }
    if (!n || high - low < 18) return null
    r /= n
    g /= n
    b /= n
    const on =
      key === 'balls'
        ? g > 109 && g > r + 24 && g > b + 10
        : key === 'strikes'
          ? r > 130 && (g > 100 || (stacked && g > 75 && r > 185 && high > 174)) && g > b + 29 && r > b + 35
          : r > 133 && r > g + 45 && r > b + 35
    if (on) {
      if (lit !== cell) return null
      lit++
    } else {
      // An unlit, hollow out lamp can show the dark blue background of
      // the score bug through it. Require an outline on all four sides
      // before accepting a saturated centre as off.
      const hollow =
        key === 'outs' && b > g + 8 && g > r + 8 && b < 108 && rim.every((v) => v > (r + g + b) / 3 + 24)
      const center = (r + g + b) / 3
      // A white unlit cell is legible only with a darker, closed ring.
      const white =
        center > 220 &&
        Math.max(r, g, b) - Math.min(r, g, b) < 24 &&
        outline.every((v) => v < center - 21 && v > center - 125)
      if (!white && !hollow && (Math.max(r, g, b) - Math.min(r, g, b) > 55 || Math.max(r, g, b) > 194))
        return null
    }
  }
  return lit
}

export function exclusion(ctx, box) {
  const mark = signature(region(ctx, box))
  if (!mark) throw new Error('광고 표식의 글자나 아이콘을 포함해 주세요.')
  return { box, mark }
}

// In a shared tab the actual 16:9 broadcast may be surrounded by dark
// page chrome. Only trim margins supported by an entire strip of pixels.
export function broadcastArea({ data, width: w, height: h }, aspect = w / h) {
  const rows = new Uint16Array(h),
    cols = new Uint16Array(w)
  let lit = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = 4 * (y * w + x)
      if (Math.max(data[k], data[k + 1], data[k + 2]) > 52) {
        rows[y]++
        cols[x]++
        lit++
      }
    }
  function extent(lines, limit) {
    let best = null,
      start = -1,
      end = -1
    // A horizontal strip of a dark fence or stands can cross the full frame.
    const gap = Math.max(3, Math.ceil(lines.length * 0.04))
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] < limit) continue
      if (start < 0 || i - end > gap) start = i
      end = i
      if (!best || end - start + 1 > best[1] - best[0]) best = [start, end + 1]
    }
    return best
  }
  const horizontal = extent(cols, h * 0.24)
  if (!horizontal) return null
  // Dark stands or a scoreboard can leave only a narrow lit section of
  // the video. Side margins of the tab are not part of that section.
  const vertical = extent(rows, (horizontal[1] - horizontal[0]) * 0.22)
  if (!vertical) return null
  const [x0, x1] = horizontal,
    [y0, y1] = vertical
  const rectWidth = x1 - x0,
    rectHeight = y1 - y0
  const ratio = (aspect * (rectWidth / w)) / (rectHeight / h)
  const area = rectWidth * rectHeight
  if (area < w * h * 0.24 || area > w * h * 0.96 || ratio < 1.55 || ratio > 2.03) return null
  let inside = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const k = 4 * (y * w + x)
      if (Math.max(data[k], data[k + 1], data[k + 2]) > 52) inside++
    }
  if (inside < area * 0.46 || lit - inside > (w * h - area) * 0.12) return null
  return [x0 / w, y0 / h, rectWidth / w, rectHeight / h]
}

export function sourceRect(video, area) {
  const [x, y, w, h] = area ?? [0, 0, 1, 1]
  const left = Math.round(video.videoWidth * x),
    top = Math.round(video.videoHeight * y)
  return [
    left,
    top,
    Math.round((x + w) * video.videoWidth) - left,
    Math.round((y + h) * video.videoHeight) - top
  ]
}

// Check for missing video in the center even if player controls are still visible.
export class InputProbe {
  constructor(createCanvas) {
    this.createCanvas = createCanvas
    this.panel = new PanelBreak()
    this.inning = new InningBreak()
    this.marks = new BroadcastMarks(createCanvas)
    this.thumbnail = createCanvas(96, 54).getContext('2d', { willReadFrequently: true })
    this.reset()
  }

  reset() {
    this.panel.reset()
    this.inning.reset()
    this.marks.reset()
    this.previous = null
    this.changed = 0
    this.thumbnail.clearRect(0, 0, 96, 54)
  }

  inspect(ctx, ms) {
    const { width, height } = ctx.canvas
    this.thumbnail.drawImage(ctx.canvas, width * 0.18, height * 0.2, width * 0.64, height * 0.6, 0, 0, 96, 54)
    const pixels = gray(this.thumbnail.getImageData(0, 0, 96, 54))
    if (pixels.filter((v) => v > 22).length < 72) {
      this.previous = null
      return 'black'
    }
    const changed = this.previous && pixels.some((v, i) => Math.abs(v - this.previous[i]) > 8)
    if (!this.previous || changed || ms < this.changed) {
      this.previous = pixels
      this.changed = ms
    }
    if (ms - this.changed >= 5000) return 'frozen'
    return changed ? 'moving' : 'visible'
  }

  block(ctx, exclude, ms) {
    const input = this.inspect(ctx, ms)
    if (input === 'black' || input === 'frozen') return input
    if (exclude) {
      const patch = signature(region(ctx, exclude.box))
      if (patch && patch.reduce((v, x, i) => v + x * exclude.mark[i], 0) >= 0.8) {
        return 'advert'
      }
    }
    return null
  }

  scaled(ctx) {
    this.split ??= this.createCanvas(384, 216).getContext('2d', { willReadFrequently: true })
    this.split.drawImage(ctx.canvas, 0, 0, 384, 216)
    return this.split.getImageData(0, 0, 384, 216)
  }

  classify(ctx, reading, ms, checkPanel = true, checkInnings = true, markBoxes = null, area = null) {
    const missing = this.marks.observe(ctx, reading, ms, markBoxes, area)
    if (checkInnings) this.inning.observe(reading, ms, () => this.scaled(ctx))
    else if (Number.isFinite(this.inning.last)) this.inning.reset()
    if (!['absent', 'visual'].includes(reading.kind) || reading.recap || reading.rhe || reading.season) {
      this.panel.reset()
      return reading
    }
    const image = checkPanel || this.inning.active ? this.scaled(ctx) : null
    if (checkPanel) {
      const edge = panelEdge(gray(image), 384, 216, ms <= this.panel.until)
      if (this.panel.step(edge, ms)) return { kind: 'panel' }
    } else this.panel.reset()
    if (this.inning.active && !this.inning.resume(image)) return { kind: 'intermission' }
    if (missing) return { kind: 'channelBreak' }
    return reading
  }

  read(
    ctx,
    board,
    templates,
    exclude,
    ms,
    checkPanel = true,
    checkInnings = true,
    checkChannel = true,
    area = null
  ) {
    const reason = this.block(ctx, exclude, ms)
    const reading = reason ? { kind: reason } : board ? readBoard(ctx, board, templates) : { kind: 'visual' }
    return this.classify(
      ctx,
      reading,
      ms,
      checkPanel,
      checkInnings && !!board?.boxes.rhe,
      checkChannel ? board?.boxes : null,
      area
    )
  }
}

// Use the border to decide whether the ink is lighter or darker than the tile.
function splitGlyphs(image, numericCount = false, core = 0.5) {
  const { width: w, height: h } = image
  const pixels = gray(image)
  const hist = new Uint32Array(256)
  let edgeSum = 0
  for (let i = 0; i < pixels.length; i++) {
    hist[pixels[i]]++
    if (i < w || i >= pixels.length - w || i % w === 0 || i % w === w - 1) edgeSum += pixels[i]
  }
  let low = 0,
    high = 255,
    count = 0
  while (low < 255 && (count += hist[low]) < pixels.length * 0.035) low++
  count = 0
  while (high > 0 && (count += hist[high]) < pixels.length * 0.035) high--
  if (high - low < 36) return []
  const bright = edgeSum / (2 * w + 2 * h - 4) < (low + high) / 2
  const mid = bright ? low + core * (high - low) : high - core * (high - low)
  const mask = pixels.map((v) => Number(bright ? v > mid : v < mid))
  const cols = new Uint32Array(w + 1)
  for (let i = 0; i < mask.length; i++) cols[i % w] += mask[i]
  const ranges = []
  let left = -1
  for (let x = 0; x <= w; x++) {
    if (cols[x]) {
      if (left < 0) left = x
      continue
    }
    if (left < 0) continue
    if (x - left >= 2) ranges.push([left, x])
    left = -1
  }
  // Packed, bold score digits often have no completely empty column between them.
  if (ranges.length === 1) {
    const [start, end] = ranges[0]
    const width = end - start
    const height = Math.floor(mask.lastIndexOf(1) / w) - Math.floor(mask.indexOf(1) / w) + 1
    if (width > height * 0.94) {
      let best = Infinity,
        split
      for (let x = start + Math.ceil(width * 0.29); x <= end - width * 0.29; x++) {
        let joined = 0
        for (let y = 0; y < h; y++) joined += mask[y * w + x] * mask[y * w + x - 1]
        const cost = joined + 0.08 * Math.abs(x - (start + end) / 2)
        if (cost < best) {
          best = cost
          split = x
        }
      }
      if (best <= height * 0.34) ranges.splice(0, 1, [start, split], [split, end])
    }
  }
  const out = []
  let dash
  for (const [left, x] of ranges) {
    let top = h,
      bottom = 0
    for (let y = 0; y < h; y++) {
      for (let j = left; j < x; j++) {
        if (mask[y * w + j]) {
          top = Math.min(top, y)
          bottom = Math.max(bottom, y + 1)
        }
      }
    }
    const height = bottom - top,
      width = x - left
    if (numericCount && height < h * 0.33) {
      if (
        dash ||
        out.length !== 1 ||
        width < height * 1.3 ||
        width > w * 0.32 ||
        Math.abs((top + bottom) / 2 - h / 2) > h * 0.16
      )
        return []
      dash = { left, right: x }
      continue
    }
    if (height >= Math.max(7, h * 0.35) && width >= 2) {
      const aspect = width / height
      if (aspect > 1.15 || aspect < 0.08) return []
      const shape = new Float32Array(16 * 24)
      // Area sample the trimmed mask to reduce sensitivity to one-pixel changes.
      for (let r = 0; r < 48; r++) {
        const y = top + Math.floor(((r + 0.5) * height) / 48)
        for (let c = 0; c < 32; c++) {
          const col = left + Math.floor(((c + 0.5) * width) / 32)
          shape[(r >> 1) * 16 + (c >> 1)] += mask[y * w + col] / 4
        }
      }
      out.push({ shape, aspect, touchesEdge: left === 0 || x === w, height })
    }
  }
  if (
    numericCount &&
    (!dash ||
      out.length !== 2 ||
      Math.min(out[0].height, out[1].height) < Math.max(out[0].height, out[1].height) * 0.75)
  )
    return []
  return out
}

// Add angular broadcast numerals on layouts with a count and inning indicator.
// They use clipped corners and shorter stems than a seven-segment clock.
const blockBanks = new WeakMap()
function withBlockDigits(bank) {
  if (blockBanks.has(bank)) return blockBanks.get(bank)
  const all = bank.slice()
  for (let n = 0; n <= 9; n++) {
    const shape = new Float32Array(16 * 24)
    for (let row = 0; row < 96; row++)
      for (let col = 0; col < 64; col++) {
        const x = ((col + 0.5) * 10) / 64,
          y = ((row + 0.5) * 16) / 96
        const left = x < 3.1,
          right = x > 6.9,
          top = y < 3.15,
          bottom = y > 12.85,
          mid = Math.abs(y - 8) < 1.55
        const corner = Math.min(x, 10 - x) + Math.min(y, 16 - y) < 2.45
        const outer = !corner || (n === 2 && bottom) || (n === 5 && top)
        let ink
        if (n === 1) ink = true
        else if (n === 4) ink = right || (left && y < 8) || mid
        else if (n === 7) ink = top || (x + y * 0.25 > 7.35 && x + y * 0.25 < 10.7)
        else {
          const start = n === 5 || n === 6 ? x - y < 1.25 : n === 2 ? x + y > 8.9 : true
          const end = n === 9 ? y - x < 7.15 : n === 2 ? x + y < 17.15 : true
          const openLeft =
            ((n === 2 || n === 3) && y > 5.45 && y < 10.55) || ((n === 5 || n === 9) && y >= 8 && y < 10.55)
          const openRight =
            ((n === 5 || n === 6) && y < 8 && (n === 5 || y > 5.45)) || (n === 2 && y >= 8 && y < 10.55)
          ink =
            outer &&
            (top ||
              bottom ||
              (mid && n !== 0 && (n !== 3 || x > 4.35) && start && end) ||
              (left &&
                !openLeft &&
                (n !== 2 || y < 8 || start) &&
                (n !== 9 || y < 6.45 || end || y > 10.55)) ||
              (right && !openRight && ((n !== 5 && n !== 6) || start || (n === 6 && y < 5.45))))
        }
        if (ink) shape[(row >> 2) * 16 + (col >> 2)] += 1 / 16
      }
    all.push({ shape, aspect: n === 1 ? 0.2 : 0.62, n, block: true })
  }
  blockBanks.set(bank, all)
  blockBanks.set(all, all)
  return all
}

// Some three-row BSO strips use a squared 2 with a short upper left
// stroke and a diagonal across the middle. Keep it out of numeric counts.
const lampBanks = new WeakMap()
function withLampDigits(bank) {
  if (lampBanks.has(bank)) return lampBanks.get(bank)
  const shape = new Float32Array(16 * 24)
  for (let row = 0; row < 96; row++)
    for (let col = 0; col < 64; col++) {
      const y = (row + 0.5) / 4,
        x = (col + 0.5) / 4
      const band = y + x * 0.28
      if (
        y < 3.8 ||
        y > 20.2 ||
        (x < 4.2 && y < 7.8) ||
        (x > 11.4 && y < 11.8) ||
        (x < 4 && y >= 14) ||
        (band > 12.6 && band < 16.7)
      )
        shape[(row >> 2) * 16 + (col >> 2)] += 1 / 16
    }
  const all = [...withBlockDigits(bank), { shape, aspect: 0.62, n: 2 }]
  blockBanks.set(all, all)
  lampBanks.set(bank, all)
  return all
}

export function readCountDigits(image, bank) {
  const value = matchDigits(splitGlyphs(image, true), withBlockDigits(bank), 2)
  return value && /^[0-3][0-2]$/.test(value) ? [...value].map(Number) : null
}

// Render local fonts once. There are no external models, network calls or CDN assets.
export function makeTemplates(createCanvas) {
  const ctx = createCanvas(64, 64).getContext('2d', { willReadFrequently: true })
  const bank = []
  for (const face of [
    'Arial',
    'Verdana',
    'Helvetica Neue',
    'Arial Narrow',
    'Tahoma',
    'Impact',
    'DIN Alternate',
    'sans-serif'
  ]) {
    for (const weight of [400, 700]) {
      for (const size of [16, 26, 50]) {
        ctx.font = weight + ' ' + size + 'px "' + face + '", sans-serif'
        for (let n = 0; n < 10; n++) {
          ctx.fillStyle = 'black'
          ctx.fillRect(0, 0, 64, 64)
          ctx.fillStyle = 'white'
          ctx.fillText(String(n), 6, 52)
          const glyph = splitGlyphs(ctx.getImageData(2, 52 - size, size + 6, size + 6))[0]
          if (glyph) bank.push({ ...glyph, n })
        }
      }
    }
  }
  return bank
}

// Closing graphics often have drop shadows. Two threshold settings must agree,
// and any competing reading suppresses the proposed result.
function corroboratedDigits(image, bank, cores) {
  let value = null,
    votes = 0
  for (const core of cores) {
    const digits = matchDigits(splitGlyphs(image, false, core), bank, 2)
    if (digits == null) continue
    if (value != null && value !== Number(digits)) return null
    value = Number(digits)
    votes++
  }
  return votes >= 2 ? value : null
}

const blockOnly = []
// Keep leading zeroes in both the uniform number and displayed average.
function seasonDigits(image) {
  return matchingText(image, withBlockDigits(blockOnly), [0.5, 0.6, 0.65, 0.45, 0.55, 0.7], 2)
}

function matchingText(image, bank, cores, required) {
  let value = null,
    votes = 0
  for (const core of cores) {
    const digits = matchDigits(splitGlyphs(image, false, core), bank, 3)
    if (digits == null) continue
    if (value != null && value !== digits) return null
    value = digits
    votes++
  }
  return votes >= required ? value : null
}

function readEnding(ctx, boxes, templates, similarity) {
  if (boxes.linescore) templates = withBlockDigits(templates)
  const total = boxes.linescore ? tableNumber : endingNumber
  const away = total(region(ctx, boxes.away), templates)
  const home = total(region(ctx, boxes.home), templates)
  if (away == null || home == null) return { kind: 'unreadable', similarity, away, home }
  const graphics = { final: true }
  if (boxes.linescore) {
    const value = readTable(ctx, boxes.linescore, templates, 12)
    const rows = parseLineScore(value)
    if (!rows || rows[0][9] !== away || rows[1][9] !== home)
      return { kind: 'unreadable', similarity, away, home }
    graphics.linescore = value
  }
  return { kind: 'score', similarity, away, home, counts: null, endCard: true, graphics }
}

function endingNumber(image, bank) {
  return corroboratedDigits(image, bank, [0.5, 0.59, 0.64, 0.68, 0.72, 0.76])
}

function tableNumber(image, bank) {
  return corroboratedDigits(image, bank, [0.44, 0.54, 0.64])
}

// A two-row R/H/E table can replace the compact score between halves.
// Require every cell, and independent contrast thresholds agreeing on
// the same number. Ignore the seams separating rows and columns.
export function readTotals(ctx, box, templates) {
  return readTable(ctx, box, templates, 3)
}

function readTable(ctx, box, templates, columns) {
  const [x, y, w, h] = box
  const bank = withBlockDigits(templates),
    rows = []
  for (let team = 0; team < 2; team++) {
    const row = []
    for (let col = 0; col < columns; col++) {
      const cell = region(ctx, [
        x + ((col + 0.06) * w) / columns,
        y + ((team + 0.12) * h) / 2,
        (w * 0.88) / columns,
        (h * 0.76) / 2
      ])
      const n = tableNumber(cell, bank)
      if (n === null) return null
      row.push(n)
    }
    rows.push(row.join('/'))
  }
  return rows.join(',')
}

export function readNumber(image, bank) {
  const digits = readDigits(image, bank, 2)
  // A narrow opening on an angular 6 or 9 can shrink to one pixel after
  // scaling. Accept a second pass only if several contrast levels agree.
  if (digits == null && blockBanks.get(bank) === bank)
    return corroboratedDigits(image, bank, [0.36, 0.43, 0.55, 0.61, 0.67])
  return digits == null ? null : Number(digits)
}

// Numeric labels on the broadcast distinguish #0 from #00.
export function readDigits(image, bank, max = 3) {
  return matchDigits(splitGlyphs(image), bank, max)
}

// The two masks mark only exactly full and exactly empty pixels in a
// 16 x 24 glyph. Each full/empty disagreement adds exactly one unit to
// its squared error. Fractional edges never participate in this bound.
// Cache only the reference bank, never a glyph from the video.
const solid = new WeakMap()
function bitPlanes(shape) {
  const parts = new Int32Array(24)
  for (let i = 0; i < 384; i++) {
    if (shape[i] === 1) parts[i >> 5] |= 1 << (i & 31)
    else if (shape[i] === 0) parts[12 + (i >> 5)] |= 1 << (i & 31)
  }
  return parts
}
// Count the set bits of each 32-pixel word in parallel, ignoring
// antialiased pixels. A close candidate still gets the full comparison.
function different(a, b, n) {
  let sum = 0
  for (let i = 0; i < 12; i++) {
    let m = (a[i] & b[i + 12]) | (a[i + 12] & b[i])
    m -= (m >>> 1) & 0x55555555
    m = (m & 0x33333333) + ((m >>> 2) & 0x33333333)
    sum += (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
    if (sum > n) return true
  }
  return false
}

function matchDigits(glyphs, bank, max) {
  if (!glyphs.length || glyphs.length > max) return null
  let value = ''
  for (const glyph of glyphs) {
    const costs = Array(10).fill(Infinity)
    // A cost above .126 can never win. Keep every possible runner-up
    // within the .016 ambiguity margin, even when it cannot win itself.
    const planes = bitPlanes(glyph.shape)
    let ceiling = 0.142001
    compare: for (const target of bank) {
      if (target.block && target.n === 1) {
        if (glyph.aspect >= 0.125 && glyph.aspect <= 0.3 && !glyph.touchesEdge) {
          // A narrow rectangular stroke can lose a whole outer column to video compression.
          let gap = 0
          for (let i = 0; i < glyph.shape.length; i++) {
            const x = i % 16
            gap += (1 - glyph.shape[i]) * (x >= 4 && x < 12 ? 2 : 0.23)
          }
          costs[1] = Math.min(costs[1], gap / glyph.shape.length)
        }
        continue
      }
      let error = 0
      const shape = target.shape,
        actual = glyph.shape
      const aspect = 0.055 * Math.abs(target.aspect - glyph.aspect)
      const limit = (Math.min(costs[target.n], ceiling) - aspect) * shape.length + 1e-8
      let mask = solid.get(shape)
      if (!mask) {
        mask = bitPlanes(shape)
        solid.set(shape, mask)
      }
      if (different(mask, planes, limit)) continue
      for (let i = 0; i < shape.length; i += 4) {
        error += (shape[i] - actual[i]) ** 2
        error += (shape[i + 1] - actual[i + 1]) ** 2
        error += (shape[i + 2] - actual[i + 2]) ** 2
        error += (shape[i + 3] - actual[i + 3]) ** 2
        if (error > limit) continue compare
      }
      const cost = error / shape.length + aspect
      costs[target.n] = Math.min(costs[target.n], cost)
      ceiling = Math.min(ceiling, cost + 0.016001)
    }
    const best = Math.min(...costs)
    const digit = costs.indexOf(best)
    costs[digit] = Infinity
    // A mistaken score can persist for an entire inning. Prefer a gap for ambiguous shapes.
    if (best > 0.126 || Math.min(...costs) - best < 0.016) return null
    value += String(digit)
  }
  return value
}
