import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'

export const signalMarks = ['', '-additional'].flatMap((suffix) =>
  readFileSync(new URL('../../docs/broadcast/first-umpire' + suffix + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [game, play, start, stop, at, gesture, set, notes] = line.split(',')
      return { game: +game, play: +play, start: +start, stop: +stop, at: +at, gesture, set, notes }
    })
)

// Match exactly once, by the gesture frame and type, without consulting
// reviewed calls, counts or player names. A window marked "none" is local:
// earlier or later signals around the same bag remain outside the table.
export function checkBaseSignals(games) {
  const results = []
  const outside = []
  for (const [game, d] of games) {
    const events = d.analysis.vision.events
    const marks = signalMarks.filter((m) => m.game === game)
    if (!marks.length) throw new Error('대조 구간이 없는 경기입니다.')
    const signals = events
      .filter((e) => e.kind === 'baseSignal')
      .map((e) => ({
        frame: Math.round(e.ms * 0.03),
        known: Math.round(e.confirmed * 0.03),
        game,
        id: e.id,
        pitch: e.related,
        gesture: e.signals.includes('spreadCall') ? 'spread' : 'raised'
      }))
    const used = new Set()
    for (const mark of marks) {
      const hits = signals.filter((h) => h.frame >= mark.start && h.frame <= mark.stop && !used.has(h))
      const target = mark.gesture === 'pump' ? 'raised' : mark.gesture
      const hit = hits
        .filter((h) => h.gesture === target && Math.abs(mark.at - h.frame) <= 10)
        .sort((a, b) => Math.abs(mark.at - a.frame) - Math.abs(mark.at - b.frame))[0]
      if (hit) used.add(hit)
      const outcome =
        mark.gesture === 'partial'
          ? 'partial'
          : mark.at
            ? hit
              ? 'matched'
              : hits.length
                ? 'mismatch'
                : 'missed'
            : hits.length
              ? 'false'
              : 'quiet'
      results.push({ ...mark, outcome, hits })
    }
    for (const h of signals) if (!marks.some((m) => h.frame >= m.start && h.frame <= m.stop)) outside.push(h)
  }
  const sets = {}
  for (const mark of results) {
    const row = (sets[mark.set] ??= {
      positive: 0,
      matched: 0,
      missed: 0,
      mismatch: 0,
      quiet: 0,
      false: 0,
      partial: 0,
      extra: 0
    })
    row[mark.outcome]++
    if (mark.at) row.positive++
    row.extra += Math.max(0, mark.hits.length - 1)
  }
  return { sets, outside, results }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , a, b] = process.argv
  if (!a || !b) throw new Error('13125 분석 JSON, 13197 분석 JSON 순으로 지정하세요.')
  const read = (path) => parseArchive(readFileSync(path, 'utf8'))
  console.log(
    JSON.stringify(
      checkBaseSignals([
        [13125, read(a)],
        [13197, read(b)]
      ])
    )
  )
}
