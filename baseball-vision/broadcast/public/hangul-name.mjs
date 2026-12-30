// Compare only complete short Korean player captions with pre-rendered
// names in the supplied roster. Compression can shift an individual
// syllable by one or two pixels inside the common word grid.
export const wordWidth = 52,
  wordHeight = 16
const cols = wordWidth,
  rows = wordHeight
const features = new WeakMap()
const lowResolution = new WeakMap()
function softened(s, r) {
  const floor = Math.min(...s)
  const tmp = new Float32Array(s.length),
    out = new Float32Array(s.length)
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x
      tmp[k] = s[k] * (1 - 2 * r) + (x ? s[k - 1] : floor) * r + (x === cols - 1 ? floor : s[k + 1]) * r
    }
  let norm = 0
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x
      out[k] =
        tmp[k] * (1 - 2 * r) + (y ? tmp[k - cols] : floor) * r + (y === rows - 1 ? floor : tmp[k + cols]) * r
      norm += out[k] * out[k]
    }
  norm = Math.sqrt(norm)
  for (let i = 0; i < out.length; i++) out[i] /= norm
  return out
}
function hangulShape(template, compact) {
  const bank = compact ? lowResolution : features
  let a = bank.get(template.shape)
  if (!a) {
    a = template.shape
    for (let i = 0; i < (compact ? 4 : 1); i++) a = softened(a, compact ? 0.235 : 0.24)
    bank.set(template.shape, a)
  }
  return a
}
function letterScore(a, b, x1, x2) {
  let best = -1
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      let xy = 0,
        xx = 0,
        yy = 0
      for (let y = Math.max(0, -dy); y < Math.min(rows, rows - dy); y++) {
        const u = y * cols,
          v = u + dy * cols + dx
        for (let x = Math.max(x1, x1 - dx); x < Math.min(x2, x2 - dx); x++) {
          const A = a[u + x],
            B = b[v + x]
          xy += A * B
          xx += A * A
          yy += B * B
        }
      }
      if (xx && yy) best = Math.max(best, xy / Math.sqrt(xx * yy) - 0.016 * (Math.abs(dx) + Math.abs(dy)))
    }
  return best
}
function rankNames(from, words, compact = false) {
  if (!from || !words?.length) return []
  // Cache only synthetic roster features. Never cache observed frames.
  const a = softened(from.shape, 0.13)
  const scores = []
  for (const entry of words) {
    const count = entry.value.length
    if (!/^[가-힣]{2,4}$/.test(entry.value)) continue
    const shortlist = []
    for (const sample of entry.shapes) {
      if (sample.parts !== count || Math.abs(Math.log(from.ratio / sample.ratio)) > 0.32) continue
      const b = hangulShape(sample, compact)
      let corr = 0
      for (let i = 0; i < a.length; i++) corr += a[i] * b[i]
      if (corr >= (compact ? 0.53 : 0.56)) shortlist.push({ b, corr })
    }
    if (!shortlist.length) continue
    // Test local alignment only on the strongest whole-word matches.
    const parts = new Array(count).fill(-1)
    let strongest = 0
    for (const { b } of shortlist.sort((a, b) => b.corr - a.corr).slice(0, 5)) {
      let total = 0
      for (let p = 0; p < count; p++) {
        const s = letterScore(a, b, Math.round((cols * p) / count), Math.round((cols * (p + 1)) / count))
        parts[p] = Math.max(parts[p], s)
        total += s
      }
      strongest = Math.max(strongest, total / count)
    }
    scores.push({
      entry,
      parts,
      best: strongest,
      mean: parts.reduce((x, y) => x + y, 0) / count,
      min: Math.min(...parts)
    })
  }
  return scores.sort((a, b) => b.mean - a.mean)
}
// Tightly packed captions can look alike despite differing in only one
// syllable. Compare the differing syllables too. Surname, team, batting
// order and identical syllables cannot settle a marginal reading.
export function readCompactName(from, words, side, slot) {
  if (!side) return null
  const [best, ...others] = rankNames(from, words, true)
  if (
    !best ||
    best.min < 0.835 ||
    best.best < 0.86 ||
    best.mean < 0.86 ||
    Math.max(...best.parts) - best.min > 0.12 ||
    !best.entry.players?.some((p) => p.side === side && (!slot || p.slot === slot))
  )
    return null
  for (const rival of others) {
    if (rival.parts.length !== best.parts.length) {
      if (rival.best + 0.06 >= best.best) return null
      continue
    }
    const gaps = best.parts.flatMap((v, i) =>
      best.entry.value[i] === rival.entry.value[i] ? [] : [v - rival.parts[i]]
    )
    if (!gaps.length || Math.min(...gaps) < -0.025 || gaps.reduce((a, b) => a + b, 0) < 0.06 * gaps.length)
      return null
  }
  return best.entry.value
}

export function readHangulName(from, words, side, slot) {
  const [best, second] = rankNames(from, words)
  if (
    !best ||
    best.min < 0.81 ||
    best.best < 0.84 ||
    best.mean < 0.852 ||
    Math.max(...best.parts) - best.min > 0.14 ||
    (second && best.mean - second.mean < 0.055)
  )
    return null
  // Side and order can contradict a reading but are never positive
  // evidence for the text. Keep a tie unresolved even if slot is visible.
  if (!side || !best.entry.players?.some((p) => p.side === side && (!slot || p.slot === slot))) return null
  return best.entry.value
}

// Some heavy caption faces set the first consonant and vowel nearly
// as tall as the full word, without the descender space of an ordinary
// screen font. Try a few vertical alignments without changing spacing.
const titleForms = new WeakMap()
function titleForm(shape) {
  if (titleForms.has(shape)) return titleForms.get(shape)
  const forms = [shape]
  for (const [top, h] of [
    [1.25, 0.77],
    [1, 0.81],
    [1.55, 0.74],
    [1, 0.86]
  ]) {
    const out = new Float32Array(shape.length)
    let total = 0
    for (let y = 0; y < rows; y++) {
      const at = top + y * h,
        k = Math.floor(at),
        a = at - k
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        out[i] = shape[k * cols + x] * (1 - a) + shape[(k + 1) * cols + x] * a
        total += out[i]
      }
    }
    for (let i = 0; i < out.length; i++) out[i] -= total / out.length
    forms.push(out)
  }
  titleForms.set(shape, forms)
  return forms
}

export function readTitleName(observed, words) {
  if (!observed?.length || observed.length < 3 || !words?.length) return
  const size = observed[0].letters
  const candidates = words
    .filter((w) => w.value.length === size)
    .map((w) => ({
      ...w,
      shapes: w.shapes.flatMap((s) => titleForm(s.shape).map((shape) => ({ ...s, shape })))
    }))
  let name
  for (const sample of observed) {
    if (sample.letters !== size) return
    const [best, next] = rankNames(sample, candidates)
    if (
      !best ||
      best.min < 0.82 ||
      best.mean < 0.9 ||
      best.best < 0.89 ||
      (next && best.mean - next.mean < 0.055) ||
      best.entry.players?.length !== 1 ||
      (name && name !== best.entry.value)
    )
      return
    name = best.entry.value
  }
  return name
}
