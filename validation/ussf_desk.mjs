// One independent stream at a time, with no match IDs or outcome columns.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { deepStrictEqual } from 'node:assert'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
const load = (key) => import(pathToFileURL(path.join(process.argv[2], key + '.mjs')))
const { nextEvidence, empty } = await load('match')
const { coachingSequences, coachingMoment, tacticalComparison, observationBuffer, movementReturns } =
  await load('tactics')
const kinds = ['counter', 'direct']

function at(game, ed, t, cards, reader) {
  if (cards.some((c) => c.known > t + 1e-6)) throw Error('premature evidence')
  const answer = []
  for (const side of ['H', 'A']) {
    const ctx = coachingMoment(game, ed, t, side, cards, reader)
    if (ctx.last?.t !== t) throw Error('playhead drift')
    const value = tacticalComparison(ctx, cards, { direction: side === 'H' ? 1 : -1, includeFormation: false })
    const tied = value.ranked.filter((z) => z.matched === value.ranked[0].matched)
    if (value.profiles.length && value.profiles.length !== 18) throw Error('incomplete menu')
    const row = [Number(value.profiles.length > 0)]
    for (const k of kinds) {
      let level = 0
      const p = value.profiles.find((x) => x.id === k)
      if (p) {
        const [a, b, c, d] = p.criteria.map((p) => p.pass)
        if (p.qualified !== !!(a && b && (c || d))) throw Error('changed rule')
        if (a !== null) level = 1
        if (a) level = b === null ? 2 : 3
        if (a && b) level = 4
        if (p.qualified) level = 5
        if (tied.includes(p)) level = tied.length > 1 ? 6 : 7
      }
      row.push(level)
    }
    answer.push(row)
  }
  return answer
}
function one(game) {
  const ed = empty()
  const init = () => ({ assessed: null, counter: Array(7).fill(null), direct: Array(7).fill(null) })
  const result = [init(), init()]
  let cache
  let verified = 0
  const probe = Math.min(2 * game.fps, game.frames.length - 1)
  for (const [i, sample] of game.frames.entries()) {
    const t = sample.t
    if (i !== Math.round(t * game.fps)) throw Error('broken sequence')
    if (!cache || t + 0.0001 >= cache.next) {
      cache = {
        t,
        cards: coachingSequences(game, ed, t),
        reader: observationBuffer(game.fps),
        next: nextEvidence(game, ed, t, { includeShirts: false })
      }
    } else {
      cache.cards.push(...movementReturns(game, ed, t, cache.t).filter((c) => c.known > cache.t))
      cache.t = t
    }
    const sampleResult = at(game, ed, t, cache.cards, cache.reader)
    if (i === probe) {
      const short = {
        ...game,
        frames: game.frames.slice(0, i + 1),
        events: game.events.filter((e) => e.known <= t + 1e-6)
      }
      const check = at(short, ed, t, coachingSequences(short, ed, t), observationBuffer(game.fps))
      deepStrictEqual(check, sampleResult)
      verified += 2
    }
    for (const [j, row] of sampleResult.entries()) {
      const stamp = Math.round(10 * t)
      if (row[0]) result[j].assessed ??= stamp
      for (const [m, k] of kinds.entries()) {
        for (let level = 0; level < row[m + 1]; level++) result[j][k][level] ??= stamp
      }
    }
  }
  if (verified !== 2) throw Error('missing truncation check')
  return result
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of input) {
  const item = JSON.parse(line)
  const out = JSON.stringify(item.map(one)) + '\n'
  if (!process.stdout.write(out)) await once(process.stdout, 'drain')
}
