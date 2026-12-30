import assert from 'node:assert/strict'
import test from 'node:test'
import { checkField, marks, summarize } from './check-field.mjs'
import { firstApproach } from '../public/park-scene.mjs'

test('first-base landmarks, passes and throw samples refer to the original 30 Hz clock', () => {
  assert.equal(marks.length, 20)
  assert.equal(new Set(marks.map((m) => m.pa)).size, 20)
  assert.equal(marks.filter((m) => m.pass != null).length, 17)
  assert.equal(marks.flatMap((m) => m.targets).length, 55)
  let end = -1
  for (const m of marks) {
    assert.ok(m.start > end)
    end = m.start + 98
    for (const p of [m, ...m.targets]) {
      assert.ok(p.frame >= m.start && p.frame <= end)
      assert.ok(p.x > 0 && p.x < 960 && p.y > 0 && p.y < 540)
    }
    if (m.pass !== null) assert.ok(m.pass >= m.start && m.pass <= end)
  }
})

test('a passage after the final excerpt frame counts only in full context and still needs ±8 frames', () => {
  const player = Array.from({ length: 15 }, (_, i) => ({
    ms: 4000 + i * 100,
    x: 390 + 15 * i,
    foot: Math.round(458 - 0.48 * 15 * i),
    diamond: [-417, 844, 482, -231, -640, -174, 342],
    joints: Array(24).fill(22)
  }))
  const n = Math.round(firstApproach(player).ms * 0.03)
  const e = [
    {
      id: 1,
      ms: 4100,
      startMs: 4000,
      endMs: 5400,
      kind: 'run',
      view: 'running',
      signals: ['firstLane'],
      player
    }
  ]
  const mark = { start: n - 100, pass: n - 8, targets: [] }
  const full = (m) => checkField(m, e, [], undefined, 8)
  assert.equal(checkField(mark, e).hit, false)
  assert.equal(full(mark).delta, 8)
  assert.equal(full(mark).hit, true)
  assert.equal(full({ ...mark, pass: n - 9 }).hit, false)
  assert.equal(full({ ...mark, pass: null }).extra, 1)
  assert.equal(full({ ...mark, start: n + 8, pass: n + 8 }).hit, true)
})

test('a frozen approach, another camera and a nearby frame cannot satisfy a marked field coordinate', () => {
  const mark = {
    pa: 1,
    start: 0,
    frame: 4,
    x: 140,
    y: 100,
    pass: null,
    targets: [3, 4, 5].map((frame) => ({ x: 140, y: 100, frame }))
  }
  const good = { ms: 100, x: 143, y: 104 }
  const e = {
    id: 1,
    startMs: 60,
    ms: 100,
    endMs: 170,
    kind: 'flight',
    view: 'field',
    ball: [good, { ms: 133, x: 155, y: 108 }]
  }
  const more = { ...e, id: 2, ball: [good] }
  const other = { ...e, id: 3, view: 'plate', ball: [{ ...good, ms: 167 }] }
  const row = checkField(mark, [e, more, other], [], { x: 152, y: 100 })
  const r = summarize([row])
  assert.deepEqual(r.base, { count: 1, within12: 1, missing: 0 })
  assert.deepEqual(r.ball, { count: 3, within5: 1, missing: 1, extraAtMarks: 2, maxMatchedPixels: 5 })
  assert.equal(r.runner.visible, 0)
  assert.equal(r.runner.incorrectInNoPass, 0)
  const skip = checkField(mark, [e], [{ kind: 'advert', start: 0, end: 500 }])
  assert.equal(summarize([skip]).ball.missing, 3)
  assert.equal(summarize([skip]).base, undefined)
  assert.equal(summarize([checkField(mark, [{ ...e, review: 'reject' }], [], null)]).base.missing, 1)
})
