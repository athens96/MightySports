// Frame labels are human-readable observations, including stale overlays,
// not the rulebook count. The production reader has no access to this file.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { indexReport } from '../public/time-index.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { radarLabels } from './check-radar.mjs'

export function bsoLabels(game) {
  const pitches = radarLabels(game)
  const rows = readFileSync(new URL('../../docs/broadcast/' + game + '-bso.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
  if (rows.length !== pitches.length) throw Error('투구와 카운트 기준표의 길이가 다릅니다.')
  return rows.map((line, i) => {
    const [pitch, frame, ...values] = line.split(',')
    const bases = values.pop()
    const text = values.join('')
    if (
      +pitch !== pitches[i].ms ||
      Math.floor(+pitch / 250) * 250 !== +frame ||
      values.length !== 3 ||
      !/^[0-7-]$/.test(bases) ||
      values.some((v) => v.length !== 1) ||
      !/^([0-3][0-2][0-2]|---)$/.test(text)
    )
      throw Error('볼·스트라이크·아웃 기준표 ' + (i + 1) + '번째 행을 확인하세요.')
    return {
      index: i + 1,
      ms: +pitch,
      at: +frame,
      values: text === '---' ? null : text,
      bases: bases === '-' ? null : +bases
    }
  })
}

export function checkBso(d, game) {
  const idx = indexReport(d)
  const stats = () => ({ marked: 0, exact: 0, missing: [], different: [], extra: [], confirmedLater: [] })
  const result = { ...stats(), bases: stats() }
  const history = d.graphics?.filter((g) => g.field === 'bases') ?? []
  for (const { index, at, values, bases } of bsoLabels(game)) {
    const frame = idx.at(at)
    compare(result, values, frame.counts?.join(''), d.counts, (c) => c.values.join(''))
    compare(result.bases, bases, frame.bases, history, (g) => g.value)
    function compare(totals, target, actual, observations, read) {
      if (target == null) {
        if (actual != null) totals.extra.push([index, actual])
        return
      }
      totals.marked++
      if (actual === target) totals.exact++
      else if (actual != null) totals.different.push([index, target, actual])
      else {
        totals.missing.push(index)
        // A count can be visible but not yet confirmed by three readings.
        // A later confirmation is not a live match at this instant.
        if (observations.some((c) => c.at <= at && at < c.confirmed && read(c) === target))
          totals.confirmedLater.push(index)
      }
    }
  }
  return result
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, game] = process.argv.slice(2)
  console.log(JSON.stringify(checkBso(parseArchive(readFileSync(file, 'utf8')), game)))
}
