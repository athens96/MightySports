// Read the frozen image labels only after the detector has finished.
// A pitch, the ball itself, the outline and the graphic can fail separately.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { considered } from '../public/observations.mjs'
import { windowPosition } from '../public/plate-window.mjs'

const time = (frame) => Math.round((frame * 1000) / 30)
const read = (file) =>
  readFileSync(new URL('../../docs/broadcast/marineros-' + file + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
export function plateReferences(reviewed = false) {
  const clocks = read('holdout')
  const labels = read('window')
  if (labels.length !== 31) throw Error('표본 수가 다릅니다.')
  if (reviewed) {
    for (const [n, t, x, y, shape, digits] of read('window-review')) {
      const row = labels.find((r) => r[0] === n)
      if (!row || row[9]) throw Error('추가로 확인한 표시의 투구 번호를 확인하세요.')
      row.splice(9, 5, t, x, y, shape, digits)
    }
  }
  return labels.map(([i, t, x, y, w, h, frame, u, v, at, a, b, style], idx) => {
    const ms = Number(clocks[i - 1][3])
    if (Number(i) !== 4 + idx * 8 || Math.round(ms * 0.03) !== Number(t))
      throw Error('투구 순서 또는 기준 프레임을 확인하세요.')
    return {
      no: +i,
      ms,
      box: x ? { x: +x, y: +y, w: +w, h: +h } : null,
      ball: { ms: time(frame), x: +u, y: +v },
      mark: at ? { ms: time(at), x: +a, y: +b, style } : null
    }
  })
}
function evaluate(reference, observed, delta, limit) {
  if (!reference) return observed ? 'extra' : 'empty'
  if (!observed) return 'missing'
  return delta <= limit ? 'match' : 'wrong'
}
const distance = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : undefined)

export function compareWindows(sample, labels = plateReferences()) {
  const detail = labels.map((ref) => {
    const { p, m } = sample(ref) ?? {}
    const z = p?.plateWindow,
      b = p?.ball.find((q) => q.ms === ref.ball.ms)
    const rectangle =
      ref.box && z ? Math.max(...['x', 'y', 'w', 'h'].map((k) => Math.abs(z[k] - ref.box[k]))) : undefined
    const motion = distance(ref.ball, b),
      graphic = distance(ref.mark, m)
    const last = z && windowPosition(z, p.ball) ? p.ball.at(-1) : null
    return {
      no: ref.no,
      ms: ref.ms,
      pitch: p?.ms,
      box: evaluate(ref.box, z, rectangle, 3),
      ball: evaluate(ref.ball, b, motion, 5),
      mark: evaluate(ref.mark, m, ref.mark?.style === m?.style ? graphic : Infinity, 3),
      boxMax: rectangle,
      ballDistance: motion,
      markDistance: graphic,
      lastSeen: last?.ms,
      comparison: distance(last, m),
      stampAt: m?.at,
      known: m?.known ?? m?.confirmed
    }
  })
  const count = (key) => {
    const result = { match: 0, wrong: 0, missing: 0, extra: 0, empty: 0 }
    for (const d of detail) result[d[key]]++
    return result
  }
  return {
    total: detail.length,
    pitches: detail.filter((d) => d.pitch != null).length,
    boxes: count('box'),
    ball: count('ball'),
    marks: count('mark'),
    terminal: detail.filter((d) => d.lastSeen != null).length,
    pairs: detail.filter((d) => d.comparison != null).length,
    detail
  }
}

export function checkPlateWindows(d, game = deriveGame(d), reviewed = false) {
  const pitches = d.analysis.vision.events.filter((e) => e.kind === 'pitch' && considered(e))
  return compareWindows((ref) => {
    const list = pitches.filter((e) => Math.abs(e.ms - ref.ms) <= 500)
    if (list.length !== 1) return
    const [p] = list
    const m = game.zoneMarks.find((m) => m.pitchId === p.id && m.source === 'plate')
    return { p, m }
  }, plateReferences(reviewed))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('node tests/check-plate-window.mjs game.json')
  const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
  const game = deriveGame(d)
  process.stdout.write(
    JSON.stringify(
      { original: checkPlateWindows(d, game), reviewed: checkPlateWindows(d, game, true) },
      null,
      2
    ) + '\n'
  )
}
