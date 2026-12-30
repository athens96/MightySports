// Score bug calibrated to a 346 x 25 band containing both team name
// panels. In the top half, the pitch data replaces the right panel.
// The numeric font changes along with the panel. Reject partial reveals
// and pitcher names even when they have a similar overall width.
export const mphBox = [74 / 1280, 600 / 720, 346 / 1280, 25 / 720]
export const pitchNames = Object.freeze({
  SL: '슬라이더',
  CH: '체인지업',
  FC: '커터',
  SI: '싱커',
  CU: '커브',
  FF: '포심 패스트볼'
})
export function isSpeed(value, unit) {
  return (
    Number.isInteger(value) &&
    (unit === 'mph' ? value >= 50 && value <= 99 : unit === 'kmh' && value >= 50 && value <= 200)
  )
}
export function speedText(r) {
  return r.unit === 'mph' ? Math.round(r.value * 1.609344) + ' km/h (' + r.value + ' mph)' : r.value + ' km/h'
}
function band({ width: w, height: h, data }, top) {
  if (w < 208 || h < 15 || Math.abs(w / h - 346 / 25) > 0.6 || w * h > 240000 || data?.length !== 4 * w * h)
    return
  const light = (x, y) => {
    const i = (y * w + x) << 2
    return (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) / 256
  }
  const pixel = (x, y) => {
    const fx = ((x + (top ? 174 : 0)) * w) / 346 - 0.5,
      fy = (y * h) / 25 - 0.5
    const u = Math.floor(fx),
      v = Math.floor(fy),
      dx = fx - u,
      dy = fy - v
    return (
      (light(u, v) * (1 - dx) + light(u + 1, v) * dx) * (1 - dy) +
      (light(u, v + 1) * (1 - dx) + light(u + 1, v + 1) * dx) * dy
    )
  }
  const ink = (x, y) => Math.max(0, Math.min(8, (pixel(x, y) - 40) / 19))
  const cache = new Map()
  const glyph = (x, ww = 8.5) => {
    const key = x + ww * 10000
    if (!cache.has(key)) {
      const features = []
      for (let j = 0; j < 8; j++)
        for (let k = 0; k < 6; k++)
          features.push(ink(x + (ww * (k + 0.5)) / 6, (top ? 6 : 5.5) + ((top ? 15 : 14.4) * (j + 0.5)) / 8))
      cache.set(key, features)
    }
    return cache.get(key)
  }
  return { glyph, pixel }
}
// Six by eight grids of ink coverage for individual strokes.
// The a and b digits use the narrow and regular faces respectively.
const letters = {
  S: '367762 775585 773354 577652 256785 562476 675686 266652',
  L: '675200 786200 786200 786200 786200 786200 787654 566664',
  I: '567664 678764 678764 678764 678764 678764 678764 456653',
  D: '677764 786587 774378 773378 773378 773378 786687 566664',
  E: '677776 787543 786211 787663 787653 785200 787654 566665',
  R: '677762 775586 773376 786685 786786 773377 772277 551265',
  M: '563266 685387 686587 687777 687877 677867 676767 454545',
  P: '577763 586577 574277 586687 587653 575100 574100 453000',
  H: '563276 673387 674487 687787 687687 674387 673387 562265',
  a5: '576663 785332 786663 675687 221487 673487 686586 267763',
  a8: '377773 685685 585685 488883 685586 784586 685686 256652',
  C: '257763 675586 772265 772011 772011 772165 675586 266663',
  A: '026520 048840 158851 277772 475683 588885 775577 531146',
  N: '662155 785277 788477 788677 776887 764887 761687 550365',
  G: '267762 675686 772366 772465 772587 772377 675587 366663',
  U: '661156 771167 771177 771177 771177 771177 675587 256663',
  a7: '577775 224786 003785 004873 016862 037851 047730 036510',
  a4: '116774 137884 157784 275784 574785 687887 334786 000563',
  a9: '477763 784586 783586 784586 587786 343586 675685 356652',
  T: '777777 358864 038851 038840 038840 038840 038840 026630',
  a6: '377773 785575 784331 786785 784586 784486 685686 256652',
  a0: '377762 685685 784585 784586 784586 784586 686684 256652',
  a1: '346775 788886 468886 257886 257886 257886 257886 135664',
  F: '677776 786544 784111 787653 787663 784100 784000 563000',
  O: '257763 675576 761167 760167 760167 760177 675577 266663',
  '-': '000000 000000 000000 344444 566666 111111 000000 000000',
  B: '677763 775576 761277 786687 786687 761277 775587 576663',
  b8: '156763 475477 573158 586578 587678 573158 586578 156664',
  b9: '157763 586577 573158 586578 256678 463158 586578 156664',
  b7: '677776 345786 002684 003772 004861 016840 027720 036510',
  V: '630046 850167 772276 584584 376771 278850 058830 036520',
  b6: '156763 575477 673146 686664 687677 673158 586577 146664',
  K: '651265 762573 775750 787610 788610 775740 762673 550264',
  b0: '157763 586567 583048 682048 682048 682048 586468 156664',
  b2: '157763 586577 463158 256677 587664 683145 686578 476666',
  b3: '157763 585477 452158 002578 002578 452158 586578 156664',
  a3: '477862 784685 333684 016873 122685 683586 785685 366652',
  b4: '252035 473057 484058 486478 376688 122268 000168 000047',
  a2: '167773 486487 353487 003884 016860 058610 388643 355554',
  b1: '246653 257863 257863 257863 257863 257863 257863 146642',
  b5: '476776 586554 573000 586663 576677 563158 586578 156664'
}
const font = Object.fromEntries(
  Object.entries(letters).map(([c, s]) => [c, Array.from(s.replaceAll(' ', ''), Number)])
)
const widths = {
  1: 4.2,
  7: 7.1,
  M: 10.7,
  I: 3.5,
  A: 8.5,
  '-': 5,
  T: 7.4,
  L: 6.4,
  F: 6.7,
  E: 6.5,
  V: 8,
  U: 8.5
}
const types = [
  ['SL', 'SLIDER', [3, 12, 19, 24, 34, 41], [3, 13, 22, 26, 36, 44]],
  ['CH', 'CHANGEUP', [3, 13, 22, 32, 41, 51, 58, 68], [3, 13, 23, 34, 44, 54, 62, 72]],
  ['FC', 'CUTTER', [3, 13, 23, 31, 40, 47], [3, 13, 23, 33, 42, 50]],
  ['SI', 'SINKER', [3, 12, 17, 26, 36, 43], [3, 13, 17, 27, 37, 45]],
  [
    'CU',
    'CURVEBALL',
    [3.25, 13.25, 23, 33.25, 43.5, 50.25, 59.75, 69.5, 76.5],
    [3, 13, 23, 34, 44, 52, 63, 73, 81]
  ],
  [
    'FF',
    'FOUR-SEAMFB',
    [3.5, 10.5, 20.5, 30, 39.25, 45, 54.5, 60.75, 70, 86.5, 93],
    [3, 11, 21, 31, 41, 48, 58, 67, 77, 90, 98]
  ]
]
function distance(glyph, c, x, slack = 0.5) {
  const ref = font[c]
  c = c.at(-1)
  let best = Infinity
  for (let dx = -slack; dx <= slack; dx += 0.5) {
    const shape = glyph(x + dx, widths[c])
    let sum = 0
    for (let i = 0; i < 48; i++) sum += (shape[i] - ref[i]) ** 2
    best = Math.min(best, sum / 48)
  }
  return best
}
export function readPitchBand(image, side) {
  if (side !== 'away' && side !== 'home') return
  const top = side === 'away'
  const b = band(image, top)
  if (!b) return
  const { glyph, pixel } = b
  if (pixel(152.5, 8.5) < 92 || pixel(153.5, 12.5) < 92 || pixel(136.5, 13.5) > 115) return
  const unit = [139, 151.5, 161].map((x, j) => distance(glyph, 'MPH'[j], x))
  if (Math.max(...unit) > 3.1 || unit.reduce((s, c) => s + c) > 6.2) return
  const speeds = []
  for (const last of '0123456789') {
    const right = last === '1' ? (top ? 130.5 : 132) : last === '7' ? (top ? 128.6 : 128) : 126.55
    const left = right - (last === '1' ? (top ? 10.25 : 9.25) : top ? 9.6 : 10)
    const end = distance(glyph, (top ? 'a' : 'b') + last, right)
    for (const first of '56789') {
      const begin = distance(
        glyph,
        (top ? 'a' : 'b') + first,
        left + (first === '7' ? (top ? 2.1 : 1.5) : 0),
        1
      )
      speeds.push([Number(first + last), begin + end])
    }
  }
  speeds.sort((a, b) => a[1] - b[1])
  if (speeds[0][1] > 1.35 || speeds[1][1] - speeds[0][1] < 0.14) return
  if ([112.5, 114.5, 115.5].some((x) => pixel(x, 10) > 110 || pixel(x, 17) > 110)) return
  const names = types
    .map(([code, word, a, b]) => {
      const costs = (top ? a : b).map((x, i) => distance(glyph, word[i], x))
      return [code, costs.reduce((r, c) => r + c, 0) / costs.length, Math.max(...costs)]
    })
    .sort((a, b) => a[1] - b[1])
  const name =
    names[0][1] <= 2.4 && names[0][2] < (names[0][0] === 'CU' ? 7 : 4.9) && names[1][1] - names[0][1] >= 1.5
      ? names[0][0]
      : ''
  return { mph: speeds[0][0], ...(name ? { pitchType: name } : {}) }
}

// P. and the current pitcher's count occupy the same strip as the
// speed. Keep the prefix as an independent check against batting averages.
// These 6 by 8 digit masks are calibrated to the broadcast font.
const tallyInk = Object.fromEntries(
  Object.entries({
    0: '245542 576676 662276 662167 662167 673277 477775 134441',
    1: '123443 135776 135776 135776 135776 235776 345776 223443',
    2: '134542 576676 463367 266676 476553 574356 687787 344554',
    3: '135542 476676 453367 013576 113577 563367 477776 134442',
    4: '341134 662267 673267 676677 455577 000267 000167 000133',
    5: '345554 576665 574221 576663 565576 563267 477776 134442',
    6: '244542 576675 673355 686664 675576 674367 477775 134442',
    7: '455543 566774 124763 015751 026740 047620 157510 134200',
    8: '245542 576676 673367 576676 575576 674367 577775 134442',
    9: '144542 576676 673367 576677 355577 563367 477775 134442',
    p: '345542000 586676200 574267300 586577200 586653000 573100000 573000144 341000033'
  }).map(([k, v]) => [k, Array.from(v.replaceAll(' ', ''), Number)])
)
const tallyAdvance = (n) => (n === 1 ? 3.4 : n === 7 ? 7.05 : n === 4 ? 7.75 : 8.13)
const tallyWidth = (n) => (n === 1 ? 3 : n === 7 ? 5.6 : n === 4 ? 6.35 : 7.05)
function tallyCost(pixel, top, n, edge) {
  const prefix = n === 'p'
  const x = edge - (prefix ? 10.1 : tallyWidth(n))
  const w = prefix ? 10.4 : tallyWidth(n)
  const ref = tallyInk[n],
    cols = prefix ? 9 : 6
  let best = Infinity
  for (const dx of [0, -0.5, 0.5]) {
    let sum = 0
    for (let i = 0; i < ref.length; i++) {
      const xx = x + dx + (((i % cols) + 0.5) * w) / cols
      const yy = (top ? 6.15 : 7.15) + ((Math.floor(i / cols) + 0.5) * 12.4) / 8
      const ink = Math.max(0, Math.min(8, (pixel(xx, yy) - 40) / 19))
      // The right opening of 6 and the lower left of 9 distinguish them from 8.
      sum += (ink - ref[i]) ** 2 * (!prefix && i >= 23 && i <= 25 ? 3 : 1)
      if (sum >= best) break
    }
    best = Math.min(sum, best)
  }
  return best / ref.length
}
export function readPitchTally(image, side) {
  if (side !== 'away' && side !== 'home') return
  const top = side === 'away',
    b = band(image, top)
  if (!b) return
  const { pixel } = b
  if (pixel(167, 10) < 38 && pixel(167, 16) < 38) return
  let best = Infinity,
    next = Infinity,
    number
  const cache = new Map()
  function cost(n, x) {
    const key = (n === 'p' ? 10 : n) + Math.round(x * 1000) * 11
    if (!cache.has(key)) cache.set(key, tallyCost(pixel, top, n, x))
    return cache.get(key)
  }
  function tryNumber(n, edge, total) {
    const p = cost('p', edge)
    if (p > 1.3) return
    const sum = total + p
    if (sum < best) {
      next = best
      best = sum
      number = n
    } else if (sum < next) next = sum
  }
  for (let units = 0; units < 10; units++) {
    const x = top ? 169.1 : 168.5
    const u = cost(units, x)
    if (u > 3.5) continue
    const edge = x - tallyAdvance(units)
    tryNumber(units, edge, u)
    for (let tens = 0; tens < 10; tens++) {
      const t = cost(tens, edge)
      if (t + u > 3.65) continue
      const value = units + 10 * tens,
        prev = edge - tallyAdvance(tens)
      if (tens) tryNumber(value, prev, t + u)
      const hundreds = cost(1, prev)
      if (hundreds < 1.5) tryNumber(100 + value, prev - tallyAdvance(1), t + u + hundreds)
    }
  }
  if (best <= 3.65 && next - best >= 0.1) return number
}
