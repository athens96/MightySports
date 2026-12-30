import test from 'node:test'
import assert from 'node:assert/strict'
import { chronicle, inspectCourt } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' practice is reproducible, derived from observations and scrubs to earlier uncertainty', () => {
    const d = courtDemo(sport)
    assert.equal(d.source, 'demo')
    assert.ok(d.duration > 15 && d.frames.length >= 300)
    const h = chronicle(d)
    const kinds = new Set(h.events.map((e) => e.kind))
    for (const kind of sport === 'basketball'
      ? ['pass', 'screen', 'roll', 'pop', 'drive', 'kickout', 'givego', 'shot']
      : ['stroke', 'serve', 'cross', 'line', 'approach', 'rally', 'plusOne', 'recovery']) {
      assert.ok(kinds.has(kind), kind + ' / ' + [...kinds].join(' '))
    }
    const list = inspectCourt(h).events
    assert.ok(list.length >= 10)
    assert.ok(list.every((e, i) => e.t <= e.known && (!i || list[i - 1].known <= e.known)))
    assert.equal(new Set(list.map((e) => e.key)).size, list.length)
    assert.equal(inspectCourt(h, 0).events.length, 0)
    assert.deepEqual(courtDemo(sport), d)
    assert.ok(d.frames.every((f) => f.players.length === (sport === 'basketball' ? 10 : 2)))
  })
}
test('doubles drill covers one up, paired movement, and an interception at the net', () => {
  const d = courtDemo('tennis', 'doubles')
  assert.equal(d.config.match, 'doubles')
  assert.equal(d.frames[0].players.length, 4)
  const h = chronicle(d)
  assert.ok(h.events.some((e) => e.kind === 'poach'))
})

test('the two singles rallies each expose all nine contacts on the sample clock', () => {
  const h = chronicle(courtDemo('tennis'))
  assert.deepEqual(
    [1, 2].map(
      (scene) => h.events.filter((e) => e.scene === scene && ['serve', 'stroke'].includes(e.kind)).length
    ),
    [9, 9]
  )
})
