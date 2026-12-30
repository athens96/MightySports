// VTV uses an initial, a period and a condensed surname. These are
// character widths at 720p and 6 by 8 stroke grids, not player examples.
// Diacritics are outside the body. Match the body, keep the roster spelling.
const masks = {
  A: [8.2, '026630 048851 158861 277773 486684 587786 775577 641146'],
  B: [9, '577763 675576 673376 687786 686686 673376 775576 566663'],
  C: [8.7, '367763 674576 761144 761000 761011 762254 675675 366663'],
  D: [8.8, '677763 775576 761277 761177 761177 762277 775576 576663'],
  E: [7, '577776 686443 674211 687653 686652 674211 686554 576665'],
  F: [7, '577776 686443 685211 687663 687552 684110 674000 563000'],
  G: [8.8, '367763 674575 762265 762575 762586 762376 675585 366662'],
  H: [9, '651265 761276 772376 786786 775686 762376 761276 651265'],
  I: [2.9, '567654 578865 578865 578865 578875 578875 578865 456654'],
  J: [8, '000265 000276 000276 000276 100276 531376 765675 466653'],
  K: [8, '562256 673585 676762 688730 688730 676762 673575 562256'],
  L: [6.8, '663000 674000 674000 674000 674000 674111 686554 566665'],
  M: [9.8, '661165 773386 785686 787786 788886 778876 767776 555555'],
  N: [8.8, '673155 785266 787476 778676 766886 764786 762686 541365'],
  O: [8.9, '367763 675576 661276 761176 761176 762276 675576 366663'],
  P: [8.7, '677773 775586 762277 775686 786652 762110 761000 551000'],
  Q: [8.5, '467774 774477 761167 761167 761167 762377 676787 356786'],
  R: [8.9, '677763 774576 762276 776686 786686 772376 761276 551155'],
  S: [8.9, '367763 674575 773354 577662 356685 552376 675685 366652'],
  T: [7.1, '677776 458753 037720 037720 037720 037720 037720 026520'],
  U: [8.9, '651155 761176 761176 761176 761177 762276 675576 366663'],
  V: [8, '641046 761167 673376 485584 377772 268861 148840 026620'],
  W: [13, '625526 747747 758857 678876 587785 486684 385483 162261'],
  X: [8.4, '651166 773377 477775 066660 066660 387783 763377 651166'],
  Y: [8.3, '651156 573375 376673 168851 038730 027710 027610 015510'],
  Z: [7.8, '677776 345786 013774 026851 158620 477410 687654 577665']
}
const capFont = Object.entries(masks).map(([letter, [bw, s]]) => ({
  letter,
  bw,
  shape: Array.from(s.replaceAll(' ', ''), Number)
}))

function letters({ width: w, height: h, data }, right) {
  if (
    ![w, h].every(Number.isSafeInteger) ||
    h < 15 ||
    w < 86 ||
    w / h < 5.4 ||
    w / h > 6.25 ||
    w * h > 48000 ||
    data?.length !== w * h * 4
  )
    return
  const d = new Uint8Array(w * h)
  for (let i = 0; i < d.length; i++)
    d[i] = (77 * data[4 * i] + 150 * data[4 * i + 1] + 29 * data[4 * i + 2]) >> 8
  return { d, w, h, width: right ? 133 : 135 }
}

// Split at empty columns and require a separate dot at the baseline.
// This rejects pitch types, the count and the speed overlay.
function glyphRuns({ d, w, h, width }, threshold) {
  const row = new Uint16Array(h),
    col = new Uint16Array(w)
  let y0 = Math.round((h * 4) / 23),
    y1 = Math.round((h * 21) / 23)

  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++)
      if (d[w * y + x] >= threshold) {
        row[y]++
      }
  }
  while (y0 < y1 && row[y0] < 12) y0++
  while (y1 > y0 && row[y1 - 1] < 12) y1--
  if (y1 - y0 < h * 0.5 || y1 - y0 > h * 0.7) return
  for (let y = y0; y < y1; y++) for (let x = 0; x < w; x++) if (d[y * w + x] >= threshold) col[x]++
  if (row[y0 + 1] < 10 || row[y1 - 2] < 10) return
  const runs = []
  for (let x = 0; x < w; x++) {
    if (col[x] < 2) continue
    const last = runs.at(-1)
    if (!last || x > last[1] + 1) runs.push([x, x])
    else last[1] = x
  }
  const [first, dot, start] = runs
  if (
    runs.length < 4 ||
    runs.length > 15 ||
    first[0] < 1 ||
    first[0] > w * 0.036 ||
    dot[1] - dot[0] > w * 0.025 ||
    start[0] - dot[1] < w * 0.028 ||
    start[0] - dot[1] > w * 0.066 ||
    dot[0] > w * 0.155 ||
    runs.at(-1)[1] >= w - 1
  )
    return
  let high = 0,
    low = 0
  for (let x = dot[0]; x <= dot[1]; x++)
    for (let y = y0; y < y1; y++) {
      const v = d[y * w + x]
      if (y < y0 + 0.65 * (y1 - y0)) high = Math.max(high, v)
      else low = Math.max(low, v)
    }
  if (high > 114 || low < Math.min(125, threshold)) return
  const glyphs = []
  for (const [j, [x0, x1]] of runs.entries()) {
    if (j === 1) continue
    const bw = ((x1 - x0 + 1) * width) / w
    if (bw < 1.8 || bw > 15) return
    if (j >= 3 && ((x0 - runs[j - 1][1] - 1) * width) / w > 4.5) return
    const shape = []
    for (let sy = 0; sy < 8; sy++)
      for (let sx = 0; sx < 6; sx++) {
        let b = 0
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            const x = x0 - 0.5 + ((x1 - x0 + 1) * (sx * 2 + i + 0.5)) / 12
            const y = y0 - 0.5 + ((y1 - y0) * (sy * 2 + j + 0.5)) / 16
            const u = Math.floor(x),
              v = Math.floor(y),
              dx = x - u,
              dy = y - v
            const k = w * v + u
            const ink =
              (d[k] * (1 - dx) + d[k + 1] * dx) * (1 - dy) + (d[k + w] * (1 - dx) + d[k + w + 1] * dx) * dy
            b += Math.max(0, Math.min(8, (ink - 40) / 19))
          }
        shape.push(b / 4)
      }
    glyphs.push({ bw, shape })
  }
  return glyphs
}

function classify(glyphs) {
  if (!glyphs?.length) return null
  const choices = glyphs.map(({ bw, shape }) => {
    const scores = []
    for (const t of capFont) {
      const diff = Math.abs(bw - t.bw)
      if (diff > 2.1) continue
      let loss = 0
      for (let i = 0; i < 48; i++) loss += (shape[i] - t.shape[i]) ** 2
      const score = loss / 48 + 0.12 * diff * diff
      scores.push({ score, c: t.letter })
    }
    scores.sort((a, b) => a.score - b.score)
    return scores
  })
  if (choices.some((c) => !c.length)) return null
  const vals = choices.map((a) => a[0].score)
  const margins = choices.map((a) => (a[1]?.score ?? Infinity) - a[0].score)
  const word = choices.map((a) => a[0].c).join('')
  return {
    text: word[0] + '. ' + word.slice(1),
    choices,
    vals,
    mean: vals.reduce((s, x) => s + x, 0) / vals.length,
    max: Math.max(...vals),
    margin: Math.min(...margins)
  }
}

function initials(name) {
  const m = /^([A-Z])[A-Z]*\.? ([A-Z]{2,12})$/.exec(
    name.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  )
  return m && m[1] + m[2]
}
// With a list, compare *every* character against all letters, even
// letters absent from the list. Ties such as two A. SANTOS are never
// resolved by batting order. Without a list only retain the printed
// abbreviation, requiring two segmentations to agree on the entire string.
export function readStripName(image, right, names = []) {
  const panel = letters(image, right)
  if (!panel) return null
  const candidates = []
  const open = []
  let confident = false
  // Thin strokes can disappear just as two neighbours separate. Try
  // a closer cut for a known roster without weakening open-name consensus.
  for (const threshold of names.length ? [125, 112, 137, 130] : [125, 112, 137]) {
    const r = classify(glyphRuns(panel, threshold))
    if (!r) continue
    const { choices, vals, mean, max, margin, text } = r
    if (mean > 0.96 || max > 3.8) continue
    if (!names.length) {
      const sure = mean < 0.72 && max < 1.6 && margin > 0.24
      if (sure) confident = true
      if (mean < 0.88 && max < 2.1 && margin > 0.04) open.push(text)
      continue
    }
    for (const name of names) {
      const label = initials(name)
      if (!label || label.length !== choices.length) continue
      const diff = []
      for (let i = 0; i < label.length; i++) {
        const score = choices[i].find((t) => t.c === label[i])?.score ?? Infinity
        diff.push(score - vals[i])
      }
      const extra = diff.reduce((s, c) => s + c, 0)
      if (extra > 0.64 || Math.max(...diff) > 0.42 || max > 2.8 || mean + extra / diff.length > 0.88) continue
      candidates.push({ name, cost: extra + mean })
    }
  }
  if (!names.length) return confident && open.length > 1 && open.every((t) => t === open[0]) ? open[0] : null
  const winner = candidates.sort((a, b) => a.cost - b.cost)[0]
  if (!winner || candidates.some((t) => t.name !== winner.name && t.cost - winner.cost < 0.55)) return null
  return winner.name
}
