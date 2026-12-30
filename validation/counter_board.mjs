// Replay all observed instants. The sample stream contains no phase annotations.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { deepStrictEqual } from 'node:assert'
const load = (key) => import(pathToFileURL(path.join(process.argv[2], key + '.mjs')))
const { nextEvidence, empty } = await load('match')
const {
  coachingMoment,
  coachingSequences,
  tacticalComparison,
  movementReturns,
  observationBuffer,
  tacticalStyles
} = await load('tactics')
const game = JSON.parse(fs.readFileSync(0, 'utf8'))
const menu = Object.keys(tacticalStyles)
const edits = empty()
const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))

function encoded(profiles) {
  if (!profiles.length) return ''
  if (profiles.length !== menu.length) throw Error('profile count')
  let flags = ''
  for (let i = 0; i < menu.length; i++) {
    const p = profiles[i]
    if (p.id !== menu[i] || p.criteria.length !== 4) throw Error('profile identity')
    let mask = 0,
      yes = 0,
      missing = 0
    for (let j = 0; j < 4; j++) {
      const status = p.criteria[j].pass
      if (status === true) {
        mask |= 1 << j
        yes++
      } else if (status === null) {
        mask |= 16 << j
        missing++
      } else if (status !== false) throw Error('not tristate')
    }
    if (p.matched !== yes || p.unknown !== missing || p.qualified !== (yes >= 3 && (mask & 3) === 3))
      throw Error('decision mismatch')
    flags += hex[mask]
  }
  return flags
}

function evaluate(r, t, cards, read) {
  if (cards.some((c) => c.known > t + 1e-6)) throw Error('evidence unavailable')
  return ['H', 'A'].map((side) => {
    const ctx = coachingMoment(r, edits, t, side, cards, read)
    if (ctx.last?.t !== t) throw Error('wrong clock')
    const options = { direction: side === 'H' ? r.homeDirection : -r.homeDirection, includeFormation: false }
    const value = tacticalComparison(ctx, cards, options)
    const score = value.ranked[0]?.matched ?? 0
    const tied = value.ranked
      .filter((p) => p.matched === score)
      .map((p) => p.id)
      .sort()
    const valid = value.profiles.filter((p) => p.qualified)
    const best = valid.reduce((s, p) => Math.max(s, p.matched), 0)
    if (
      score !== best ||
      valid.length !== value.ranked.length ||
      valid
        .filter((p) => p.matched === best)
        .map((p) => p.id)
        .sort()
        .join('|') !== tied.join('|')
    )
      throw Error('lead mismatch')
    return [ctx.shape.out.length, ctx.shape.owner?.id ?? null, score, tied, encoded(value.profiles)]
  })
}

let cursor
const rows = [],
  checks = []
for (const [i, f] of game.frames.entries()) {
  const { t, scene } = f
  const tick = Math.round(t * 10)
  if (Math.abs(t * 10 - tick) > 1e-6) throw Error('off grid')
  if (!cursor || t + 0.0001 >= cursor.next) {
    cursor = {
      t,
      cards: coachingSequences(game, edits, t),
      read: observationBuffer(game.fps),
      next: nextEvidence(game, edits, t, { includeShirts: false })
    }
  } else {
    const more = movementReturns(game, edits, t, cursor.t).filter((c) => c.known > cursor.t)
    cursor.cards.push(...more)
    cursor.t = t
  }
  const pair = evaluate(game, t, cursor.cards, cursor.read)
  rows.push([scene, tick, ...pair])
  if (tick % 600 === 170 || tick % 600 === 474) {
    const prefix = {
      ...game,
      frames: game.frames.slice(0, i + 1),
      events: game.events.filter((e) => e.known <= t + 1e-6)
    }
    const earlier = evaluate(prefix, t, coachingSequences(prefix, edits, t), observationBuffer(game.fps))
    deepStrictEqual(pair, earlier)
    checks.push(tick)
  }
}
process.stdout.write(JSON.stringify({ menu, rows, checks }))
