// The TEMPORADA lower third uses four season totals. They are never
// a one-game score. A later card can corroborate a change for this hitter.
// Coordinates measured on a 1280 × 720 calibration frame.
export const seasonBox = [340 / 1280, 548 / 720, 710 / 1280, 100 / 720]
const boxWidth = 710,
  boxHeight = 100
const boxes = [
  [342, 614, 54, 29], // jersey number
  [620, 593, 64, 39], // AB
  [735, 593, 63, 39], // H
  [864, 593, 53, 39], // CI
  [993, 593, 53, 39] // AVE, excluding the decimal separator
]
export function parseSeason(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{1,3}\|(?:0|[1-9]\d{0,2}),(?:0|[1-9]\d{0,2}),(?:0|[1-9]\d{0,2}),\d{3}$/.test(value)
  )
    return null
  const [no, stats] = value.split('|')
  const [ab, hits, rbi, avg] = stats.split(',').map(Number)
  if (hits > ab || (!ab && avg) || Math.abs(1000 * hits - avg * ab) * 2 > ab) return null
  return { no, ab, hits, rbi, avg }
}
function hasSeasonHeading(image) {
  const { data, width: w, height: h } = image
  if (
    !data ||
    data.length !== 4 * w * h ||
    w < 426 ||
    h < 60 ||
    Math.abs(w / h - boxWidth / boxHeight) > 0.27 ||
    w * h > 400000
  )
    return false
  const xAt = (x) => Math.round(((x - 340 + 0.5) * w) / boxWidth - 0.5)
  const yAt = (y) => Math.round(((y - 548 + 0.5) * h) / boxHeight - 0.5)
  const light = (x, y) => {
    const k = 4 * (xAt(x) + w * yAt(y))
    return (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) >> 8
  }
  // The centered heading and the H and CI labels distinguish this from
  // a pitcher's card or today's strip, which may use the same colors.
  const blank = [
    [617, 562],
    [701, 562],
    [897, 562],
    [651, 581],
    [737, 612],
    [860, 610],
    [916, 614],
    [702, 618],
    [970, 588]
  ]
  if (blank.filter(([x, y]) => light(x, y) > 88).length > 1) return false
  const printed = [
    [749, 557],
    [749, 562],
    [766, 561],
    [782, 557],
    [810, 557],
    [712, 607],
    [721, 607],
    [717, 612],
    [712, 618],
    [721, 618],
    [827, 609],
    [827, 614],
    [831, 604],
    [831, 619],
    [840, 608],
    [840, 616]
  ]
  if (printed.filter(([x, y]) => light(x, y) > 104).length < 13) return false
  return light(717, 607) < 98 && light(833, 612) < 98
}
export function readSeason(image, readDigits) {
  if (!hasSeasonHeading(image)) return null
  const { width: w, height: h, data } = image
  const values = []
  for (const [x, y, width, height] of boxes) {
    const left = Math.round(((x - 340) * w) / boxWidth),
      right = Math.round(((x + width - 340) * w) / boxWidth)
    const top = Math.round(((y - 548) * h) / boxHeight),
      bottom = Math.round(((y + height - 548) * h) / boxHeight)
    const row = (right - left) * 4
    const pixels = new Uint8ClampedArray(row * (bottom - top))
    for (let k = top; k < bottom; k++) {
      const start = 4 * (w * k + left)
      pixels.set(data.subarray(start, start + row), (k - top) * row)
    }
    const s = readDigits({ width: right - left, height: bottom - top, data: pixels })
    if (!s) return null
    values.push(s)
  }
  const value = values.shift() + '|' + values.join(',')
  return parseSeason(value) ? value : null
}

export function attachSeason(t, g, known) {
  const numbers = parseSeason(g.value)
  if (!t.no || !numbers) return
  const reading = { ...numbers, at: g.at, confirmed: g.confirmed, known }
  if (t.no !== numbers.no) {
    t.seasonMismatch ??= reading
  } else if (!t.season) t.season = reading
  else if (['ab', 'hits', 'rbi', 'avg'].some((k) => t.season[k] !== numbers[k])) t.season.conflict ??= reading
}

// Only compare one complete turn of this team's batting order. Intermissions
// are expected between innings. A missing slot, a break within a half or
// an extended loss of coverage leaves the two cards independent.
function uninterrupted(order, idx) {
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1],
      b = order[i]
    const inning = b.inning - a.inning
    if (!a.slot || b.slot !== (a.slot % 9) + 1 || inning < 0 || inning > 1) return false
    if (!inning && b.start - a.end > 120000) return false
    if (
      idx.stops.some(
        (s) =>
          s.start < b.start &&
          s.end > a.start &&
          (!inning ||
            s.start < a.end ||
            ['manual', 'gap', 'review'].includes(s.kind) ||
            s.end - s.start > 180000)
      )
    )
      return false
  }
  return true
}
export function compareSeasons(turns, idx, observed) {
  const orders = { home: [], away: [] }
  for (const t of turns) {
    const order = orders[t.side]
    order.push(t)
    if (order.length > 10) order.shift()
    const first = order[0]
    if (
      order.length < 10 ||
      !t.season ||
      !first.season ||
      t.seasonMismatch ||
      first.seasonMismatch ||
      first.no !== t.no ||
      t.batter !== first.batter ||
      t.slot !== first.slot ||
      t.season.conflict ||
      first.season.conflict ||
      !uninterrupted(order, idx)
    )
      continue
    const a = first.season,
      b = t.season
    const ab = b.ab - a.ab,
      hits = b.hits - a.hits,
      rbi = b.rbi - a.rbi
    // A station may display static pre-game totals. Zero change does not
    // imply a walk, sacrifice, or even a completed plate appearance.
    if (ab < 0 || ab > 1 || hits < 0 || hits > ab || rbi < 0 || rbi > 4 || (!ab && !rbi)) continue
    const pitch = observed(first)
    if (!pitch.balls || pitch.lastMs >= b.at) continue
    first.seasonChange = { ab, hits, rbi, at: b.at, known: b.known, pitchId: pitch.lastId, ms: pitch.lastMs }
  }
}

export function seasonText(s) {
  return (
    '#' +
    s.no +
    ' · ' +
    s.ab +
    '타수 ' +
    s.hits +
    '안타 ' +
    s.rbi +
    '타점 · 타율 .' +
    String(s.avg).padStart(3, '0')
  )
}
export function seasonChangeText(s) {
  return ['타수 +' + s.ab, '안타 +' + s.hits, '타점 +' + s.rbi].join(' · ')
}
