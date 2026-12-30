// Read the exact pass identities behind tacticalComparison, only in this process.
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { strict as assert } from 'node:assert'

const root = process.argv[2]
const local = (id) => pathToFileURL(path.join(root, id + '.mjs')).href
const target = local('tactics')
let exposed = 0
const hook = registerHooks({
  load(url, context, next) {
    const result = next(url, context)
    if (url !== target) return result
    assert.equal(++exposed, 1)
    const source = fs.readFileSync(new URL(target), 'utf8') + '\nexport {observedPlay, laneOf}\n'
    return { ...result, source }
  }
})
const { coachingSequences, coachingMoment, tacticalComparison, observedPlay, laneOf, movementReturns, observationBuffer } =
  await import(target)
const { empty, nextEvidence } = await import(local('match'))
hook.deregister()
assert.equal(exposed, 1)
const { game, probes } = JSON.parse(fs.readFileSync(0, 'utf8'))
const edits = empty()
const byId = new Map(game.events.map((e) => [e.id, e]))
assert.equal(byId.size, game.events.length)
const keepers = new Set(game.frames.flatMap((f) => f.p.filter((p) => p[2] === 'keeper').map((p) => p[0])))
const queries = new Map(probes.map((p) => [p[0], p[1]]))
assert.equal(queries.size, probes.length)
const answer = []
function causes(id, ctx, play) {
  const p = play.passes
  switch (id) {
    case 'wing':
    case 'escape':
    case 'direct':
      return p.slice(-1)
    case 'giveGo':
      return p.slice(-2)
    case 'tiki':
      return p.slice(-4)
    case 'switch':
      return [p.findLast((e) => laneOf(e.a[1]) * laneOf(e.b[1]) === -1)]
    case 'keeper':
      return [p.findLast((e) => keepers.has(e.from))]
    case 'high':
    case 'counterpress':
      assert.ok(ctx.pressure && ctx.pressure.opponents.length >= 2 && ctx.pressure.owner === ctx.shape.owner.id)
      assert.ok(id === 'high' || play.loss)
      return null
    default:
      throw Error('unknown cause')
  }
}

let cursor
for (const f of game.frames) {
  const { t } = f
  const tick = Math.round(t * 10)
  const probe = queries.get(tick)
  if (!probe) continue
  if (!cursor || t + 0.0001 >= cursor.next) {
    cursor = {
      cards: coachingSequences(game, edits, t),
      read: observationBuffer(game.fps),
      next: nextEvidence(game, edits, t, { includeShirts: false }),
      t
    }
  } else {
    cursor.cards.push(...movementReturns(game, edits, t, cursor.t).filter((c) => c.known > cursor.t))
    cursor.t = t
  }
  assert.ok(cursor.cards.every((c) => c.known <= t + 1e-6))
  for (const [team, bits, roots] of probe) {
    const ctx = coachingMoment(game, edits, t, team, cursor.cards, cursor.read)
    assert.equal(ctx.last.t, t)
    const direction = team === 'H' ? game.homeDirection : -game.homeDirection
    const result = tacticalComparison(ctx, cursor.cards, { direction, includeFormation: false })
    const codes = result.profiles.map((p) => p.criteria.reduce((n, c, i) =>
      n + (c.pass === null ? 16 : c.pass ? 1 : 0) * (1 << i), 0))
    assert.equal(Buffer.from(codes).toString('hex'), bits)
    const play = observedPlay(ctx, cursor.cards)
    for (const [key, rank] of roots) {
      const profile = result.ranked.find((p) => p.id === key)
      assert.ok(profile && profile.qualified)
      const best = result.ranked.filter((p) => p.matched === result.ranked[0].matched)
      assert.equal(rank, !best.includes(profile) ? 0 : best.length === 1 ? 2 : 1)
      const reason = causes(key, ctx, play)
      if (reason) {
        assert.equal(reason.length, key === 'tiki' ? 4 : key === 'giveGo' ? 2 : 1)
        assert.ok(reason.every((p) =>
          p && p.pass && byId.get(p.id)?.side === team && p.known <= t &&
          p.from === byId.get(p.id).track && p.to === byId.get(p.id).other && p.scene === f.scene
        ))
        answer.push([tick, team, key, rank, reason.map((p) => p.id)])
      } else {
        const { owner, opponents } = ctx.pressure
        answer.push([tick, team, key, rank, [], owner, opponents])
      }
    }
  }
}
process.stdout.write(JSON.stringify(answer))

