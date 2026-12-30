import test from 'node:test'
import assert from 'node:assert/strict'
import { FollowWindow, nextView, viewText } from '../public/follow.mjs'
import { emptyVision, validateVision } from '../public/observations.mjs'
import { action } from './game-fixture.mjs'

function watch({ cut, view = 'field', gap, block, other = false, until = 4800, step = 100 } = {}) {
  const tracker = new FollowWindow()
  const e = action(1, 1000)
  if (other) e.view = 'mound'
  const d = emptyVision()
  d.events = [e]
  for (let t = 0; t <= until; t += step) {
    if (gap && t >= gap && t < gap + 300) continue
    tracker.observe(d, {
      ms: t,
      view: t === block ? 'blocked' : t >= cut ? view : 'plate',
      camera: { start: t >= cut ? cut : 0 },
      events: t === 1200 ? [e] : []
    })
  }
  return d
}
test('post-pitch views are measured on their own clock and do not change the first detection', () => {
  const d = watch()
  const f = d.follow[0]
  assert.equal(d.events[0].confirmed, 1200)
  assert.equal(f.known, 4300)
  assert.equal(nextView(f), 'plate')
  assert.equal(f.plateMs, 2600)
  assert.match(viewText(f), /타석 화면/)
  assert.ok(validateVision(d))
  assert.equal(watch({ until: 3000 }).follow, undefined)
  const edit = watch({ cut: 2300, view: 'running' })
  assert.deepEqual(edit.follow, [
    { pitchId: 1, ms: 1000, known: 4300, plateMs: 650, fieldMs: 1950, cut: 2300, samples: 27 }
  ])
  assert.equal(nextView(edit.follow[0]), 'field')
  assert.ok(validateVision(edit))
  assert.equal(nextView(watch({ cut: 2100, view: 'batterClose' }).follow[0]), undefined)
  assert.equal(nextView(watch({ cut: 1200 }).follow[0]), undefined)
  assert.equal(nextView(watch({ cut: 3600 }).follow[0]), 'field')
  assert.equal(nextView(watch({ cut: 3700, view: 'pitcherClose' }).follow[0]), 'plate')
})
test('a missing, blocked or unrelated camera window cannot supply evidence for a plate outcome', () => {
  for (const params of [{ gap: 2200 }, { block: 1700 }, { other: true }, { step: 300 }])
    assert.equal(watch(params).follow, undefined)
  const d = watch()
  for (const patch of [
    { pitchId: 2 },
    { ms: 1050 },
    { known: 1050 },
    { cut: 1600 },
    { samples: 0 },
    { fieldMs: 50 },
    { plateMs: 2800 }
  ])
    assert.equal(validateVision({ ...d, follow: [{ ...d.follow[0], ...patch }] }), false)
  assert.equal(validateVision({ ...d, follow: [...d.follow, ...d.follow] }), false)
})
