// Preserve the real app's validation, readback, and chronological display output.
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
const { parseArchive, referenceFlow } = await import(pathToFileURL(process.argv[2]))
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let result
  try {
    const doc = parseArchive(line)
    const flow = referenceFlow(doc)
    const states = doc.events.map((e, i) => {
      const shown = flow[i]
      if (
        shown.kind !== 'reference' ||
        e.inning !== shown.inning ||
        e.half !== shown.half ||
        e.seq !== shown.seq ||
        String(shown.score) !== String(e.after.score) ||
        shown.scored !== e.scorers.length > 0
      )
        throw Error('display disagrees')
      return [
        e.before.score,
        e.after.score,
        e.inning,
        e.half,
        e.batter,
        e.pitcher,
        e.scorers,
        e.rbi,
        e.slot,
        e.completedPA,
        e.pitches.length,
        e.before.outs,
        e.after.outs,
        e.before.bases,
        e.after.bases
      ]
    })
    if (flow.length !== states.length) throw Error('unexpected reference count')
    result = { game: doc.game, batters: doc.batters, pitchers: doc.pitchers, states }
  } catch (e) {
    if (e.message !== '경기 참고 기록의 타석과 점수 흐름을 확인하세요.') throw e
    result = { error: 'reference' }
  }
  process.stdout.write(JSON.stringify(result) + '\n')
}
