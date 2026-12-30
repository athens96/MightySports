// Score the exact sampled frame. A three-sample observation may be known
// later than the image being scored. Never backdate an event in the UI.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { tallySummary } from '../public/pitch-tally.mjs'
import { radarLabels } from './check-radar.mjs'
const rows = (name) =>
  readFileSync(new URL('../../docs/broadcast/' + name + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(','))

export function tallyLabels(game, reviewed = false) {
  if (!['marineros', 'lmbp'].includes(game)) throw Error('투구 수 대조 경기 이름을 확인하세요.')
  const pitches = radarLabels(game)
  const table = rows(game + '-workload').map(([ms, at, side, num], i) => {
    if (
      pitches[i]?.ms !== +ms ||
      pitches[i].side !== side ||
      +at !== Math.round(+ms / 250) * 250 ||
      !/^(?:\d{1,3}|-|\?)$/.test(num)
    )
      throw Error('투구 수 기준표 ' + (i + 1) + '번째 영상을 확인하세요.')
    return { index: i + 1, ms: +ms, at: +at, side, value: num === '-' || num === '?' ? null : +num }
  })
  if (table.length !== pitches.length) throw Error('영상의 투구 수 기준표가 누락되었습니다.')
  if (reviewed && game === 'marineros') {
    for (const [index, ms, at, old, value] of rows('marineros-workload-review')) {
      const mark = table[+index - 1]
      if (mark.ms !== +ms || mark.at !== +at || mark.value !== +old || !/^\d{1,3}$/.test(value))
        throw Error('투구 수 자막을 다시 확인하세요.')
      mark.value = +value
    }
  }
  return table
}
export function checkTally(d, game, derived = deriveGame(d)) {
  const times = d.graphics?.filter((g) => g.field === 'pitchTally') ?? []
  const evaluate = (table) => {
    const visible = table.filter((v) => v.value != null)
    for (const x of table) x.read = times.find((g) => g.at <= x.at && x.at < g.end)?.value
    return {
      marked: visible.length,
      exact: visible.filter((v) => v.read === v.value).length,
      different: visible
        .filter((v) => v.read != null && v.read !== v.value)
        .map((v) => [v.index, v.value, v.read]),
      missing: visible.filter((v) => v.read == null).map((v) => v.index),
      extra: table.filter((v) => v.value == null && v.read != null).map((v) => v.index)
    }
  }
  const summary = tallySummary(derived.tallies).map(({ intervals, ...row }) => row)
  const intervals = {}
  for (const r of derived.tallies) intervals[r.status] = (intervals[r.status] ?? 0) + 1
  return {
    segments: times.length,
    first: evaluate(tallyLabels(game)),
    ...(game === 'marineros' ? { reviewed: evaluate(tallyLabels(game, true)) } : {}),
    intervals,
    summary
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, game = 'lmbp'] = process.argv
  const d = parseArchive(readFileSync(file, 'utf8'))
  console.log(JSON.stringify(checkTally(d, game)))
}
