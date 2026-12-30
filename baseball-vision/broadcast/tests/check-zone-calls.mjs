// Compare the zone verdict with the umpire's count on pitches that were
// marked as taken by hand. The count itself is read from the scoreboard.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'

const labels = readFileSync(new URL('../../docs/broadcast/marineros-holdout.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => l.split(','))

export function checkZoneCalls(d) {
  const takes = labels.filter((r) => r[4] === 'take').map((r) => Number(r[3]))
  const out = {}
  for (const r of deriveGame(d).zoneCalls) {
    const t = (out[r.basis] ??= { pitches: 0, in: 0, edge: 0, out: 0, marked: 0, same: 0, differs: 0, close: 0, calls: {} })
    t.pitches++
    t[r.verdict]++
    if (!r.agreement || !takes.some((ms) => Math.abs(ms - r.ms) <= 500)) continue
    t.marked++
    t[r.agreement]++
    const key = r.verdict + '/' + r.call
    t.calls[key] = (t.calls[key] ?? 0) + 1
  }
  return out
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(checkZoneCalls(parseArchive(readFileSync(process.argv[2], 'utf8'))), null, 1))
