// Label file prepared on the source clock at 30 fps before the first run.
// The interview inset and slow motion repeat each have their own negative mark.
import { readFileSync } from 'node:fs'
import { parsePitchChecks } from '../public/pitch-checks.mjs'

const sources = {
  5: { from: 25, duration: 106840, total: 13, repeats: 2, samples: 39, type: 'mbcMay' },
  6: { from: 27, duration: 85886, total: 5, repeats: 0, samples: 14, type: 'mbcPark' }
}
const october = {
  7: { from: 25, duration: 111767, total: 9, repeats: 1, samples: 27, type: 'mbcFinalDay' },
  8: { from: 22, duration: 93033, total: 10, repeats: 0, samples: 29, type: 'mbcPlayoffs' },
  9: { from: 12, duration: 100167, total: 10, repeats: 0, samples: 27, type: 'mbcWildCard' }
}
const extra = {
  10: { from: 0, duration: 208567, total: 22, repeats: 5, samples: 66, type: 'mbcStrikeouts' },
  11: { from: 0, duration: 191033, total: 9, repeats: 1, samples: 26, type: 'mbcPreview' }
}
const load = (name) =>
  readFileSync(new URL('../../docs/broadcast/' + name, import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
const mayRows = load('mbc-may.csv')
const octoberRows = load('mbc-october.csv')
const extraRows = load('mbc-extra.csv')
const reviews = load('mbc-october-review.csv')
export const mayReference = (number) => reference(number, sources[number], mayRows)
export const octoberReference = (number) => reference(number, october[number], octoberRows)
export const articleReference = (number) =>
  number >= 10
    ? reference(number, extra[number], extraRows)
    : number >= 7
      ? octoberReference(number)
      : mayReference(number)
// Recheck the label, never the source clock, pixel or denominator. Use
// a separate copy so the original grading can always be reproduced.
export function reviewedActions(number) {
  const { pitches, recording } = articleReference(number)
  const changed = new Set()
  for (const [key, frame, before, after, start, end, reason] of reviews) {
    if (key !== recording) continue
    const pitch = pitches.find((p) => p.ms === ms(frame))
    if (
      !pitch ||
      pitch.action !== before ||
      !['swing', 'take', 'bunt'].includes(after) ||
      !reason ||
      changed.has(pitch.ms) ||
      !(+start <= +frame && +frame <= +end)
    )
      throw Error('동작 재검토표를 확인하세요.')
    changed.add(pitch.ms)
    pitch.action = after
  }
  return pitches
}
const ms = (n) => Math.round((n * 1000) / 30)
function reference(number, src, table) {
  const recording = 'MBC' + number
  if (!src) throw Error('보도 번호를 확인하세요.')
  const pitches = new Map(),
    centers = [],
    seen = new Set(),
    repeats = []
  for (const [source, frame, side, kind, action, sample, x, y] of table) {
    if (source !== recording) continue
    const t = ms(frame)
    if (kind === 'repeat') {
      repeats.push(t)
      continue
    }
    const position = { R: 'right', L: 'left' }[side],
      old = pitches.get(t)
    if (
      !position ||
      !['pitch', 'cut'].includes(kind) ||
      !['swing', 'bunt', 'take', 'partial'].includes(action) ||
      (old && (old.position !== position || old.kind !== kind || old.action !== action)) ||
      ![3, 6, 9, 12, 15].includes(sample - frame) ||
      seen.has(sample)
    )
      throw Error('투구와 공 중심 주석이 서로 다릅니다.')
    pitches.set(t, { recording, ms: t, position, kind, action })
    seen.add(sample)
    centers.push([t / 1000, ms(sample) / 1000, x, y].join(','))
  }
  if (pitches.size !== src.total || centers.length !== src.samples || repeats.length !== src.repeats)
    throw Error('누락된 실측 기준이 있습니다.')
  const checks = parsePitchChecks(
    [...Array.from(pitches.keys(), (t) => t / 1000), ...repeats.map((t) => t / 1000 + ',repeat')].join('\n'),
    String(src.from),
    String(src.duration / 1000),
    centers.join('\n')
  )
  return { checks, pitches: [...pitches.values()], ...src, recording }
}
