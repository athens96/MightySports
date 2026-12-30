// Independent samples from the video. These data never enter the detector.
// A blank field at +5.5 s is not a negative for the entire pitch interval.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { deriveGame } from '../public/game.mjs'
import { opposite } from '../public/lineup.mjs'
import { parseArchive } from '../public/analysis.mjs'

const codes = {
  SLIDER: 'SL',
  SINKER: 'SI',
  'FOUR-SEAM FB': 'FF',
  CURVEBALL: 'CU',
  CHANGEUP: 'CH',
  CUTTER: 'FC'
}
function csv(file) {
  return readFileSync(new URL('../../docs/broadcast/' + file + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
}
export function radarLabels(game, reviewed = false) {
  if (!['marineros', 'lmbp'].includes(game)) throw Error('경기명을 확인하세요.')
  const rows = csv(game + '-radar').map(([pitch, frame, side, value, word, visible], index) => {
    const type = codes[word]
    if (
      !['away', 'home'].includes(side) ||
      !['absent', 'speed', 'obscured', 'overlap', 'both'].includes(visible) ||
      !Number.isSafeInteger(+pitch) ||
      Math.round(+pitch / 250 + 22) * 250 !== +frame ||
      !!value !== ['both', 'speed', 'overlap'].includes(visible) ||
      (value && !/^\d\d$/.test(value)) ||
      !!type !== (visible === 'both') ||
      (word && !type && !(visible === 'overlap' && word === 'mixed'))
    )
      throw Error('구속 판독 기준표 ' + (index + 1) + '행을 확인하세요.')
    return { index: index + 1, ms: +pitch, at: +frame, side, mph: value ? +value : null, type, visible }
  })
  if (reviewed && game === 'lmbp')
    for (const [no, ms, frame, old, word, next, value, label] of csv('lmbp-radar-review')) {
      const row = rows[+no - 1]
      if (
        row.ms !== +ms ||
        row.at !== +frame ||
        row.mph !== +old ||
        row.type !== codes[word] ||
        +next !== +frame + 1250 ||
        !codes[label] ||
        !/^\d\d$/.test(value)
      )
        throw Error('구속 자막 전환 시점을 확인하세요.')
      Object.assign(row, { at: +next, mph: +value, type: codes[label] })
    }
  return rows
}
function summarize(rows, pick) {
  const speeds = rows.filter((r) => r.mph)
  const types = rows.filter((r) => r.type)
  const correct = speeds.filter((r) => pick(r)?.value === r.mph)
  const wrong = speeds.filter((r) => pick(r) && pick(r).value !== r.mph)
  const labels = types.filter((r) => pick(r)?.pitchType === r.type)
  const conflicts = types.filter((r) => pick(r)?.pitchType && pick(r).pitchType !== r.type)
  return {
    marked: speeds.length,
    matched: correct.length,
    missing: speeds.filter((r) => !pick(r)).map((r) => r.index),
    wrong: wrong.map((r) => r.index),
    typed: types.length,
    typeMatched: labels.length,
    typeMissing: types.filter((r) => !pick(r)?.pitchType).map((r) => r.index),
    typeWrong: conflicts.map((r) => r.index),
    unreadable: rows.length - speeds.length,
    unmarkedRead: rows.filter((r) => !r.mph && pick(r)).map((r) => r.index)
  }
}
export function checkRadar(d, rows, game = deriveGame(d)) {
  const g = d.graphics ?? []
  const labels = g.filter((r) => r.field === 'pitchType')
  const readings = g
    .filter((r) => r.field === 'mph')
    .map((r) => ({ ...r, pitchType: labels.find((t) => t.at >= r.at && t.confirmed < r.end)?.value }))
  const speedUsed = new Set()
  for (const r of rows) {
    // First stable band near this independently sampled frame, irrespective
    // of its value. Never pick the closest numeric answer.
    const candidates = readings.filter(
      (p) => p.at >= r.ms + 1000 && p.at <= r.at + 1250 && p.end > r.at - 1250
    )
    const raw = candidates[0]
    const links = game.speeds.filter(
      (p) => Math.abs(p.ms - r.ms) <= 500 && p.unit === 'mph' && p.side === opposite(r.side)
    )
    if (links.length > 1 || links.some((l) => speedUsed.has(l.pitchId)))
      throw Error('한 투구에 여러 구속이 연결됐습니다.')
    if (links.length) speedUsed.add(links[0].pitchId)
    Object.assign(r, { raw, linked: links[0] })
  }
  return {
    count: rows.length,
    readings: readings.length,
    linked: game.speeds.length,
    raw: summarize(rows, (r) => r.raw),
    pitches: summarize(rows, (r) => r.linked),
    withoutPitchMark: game.speeds.filter((p) => !speedUsed.has(p.pitchId)).map((p) => p.ms)
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, name = 'lmbp'] = process.argv
  const d = parseArchive(readFileSync(file, 'utf8')),
    game = deriveGame(d)
  console.log(
    JSON.stringify({
      first: checkRadar(d, radarLabels(name), game),
      ...(name === 'lmbp' ? { reviewed: checkRadar(d, radarLabels(name, true), game) } : {})
    })
  )
}
