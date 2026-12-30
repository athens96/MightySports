import test from 'node:test'
import assert from 'node:assert/strict'
import { zoneVerdict, zoneCaption, zoneCalls, zoneSummary } from '../public/zone-call.mjs'

// 40 × 48 zone from (100, 100). The ball's radius is 40 × 2.9 / 34 ≈ 3.4 px.
const box = { source: 'plate', left: 100, top: 100, width: 40, height: 48 }
const at = (x, y) => ({ ...box, x, y })

test('part of the ball inside the zone is enough, and the error band stays undecided', () => {
  assert.deepEqual(zoneVerdict(at(120, 124)).verdict, 'in')
  assert.equal(zoneVerdict(at(141, 124)).verdict, 'in') // centre 1 px outside, ball overlaps
  for (const x of [142, 143, 145]) assert.equal(zoneVerdict(at(x, 124)).verdict, 'edge')
  assert.equal(zoneVerdict(at(146, 124)).verdict, 'out')
  assert.equal(zoneVerdict(at(120, 93)).verdict, 'out')
})
test('a ball off the corner is measured diagonally', () => {
  assert.equal(zoneVerdict(at(144, 100)).verdict, 'edge')
  // 4 px past both sides is 5.7 px from the corner, beyond ball and error.
  assert.equal(zoneVerdict(at(144, 96)).verdict, 'out')
})
test('inset pixel indices use the pixel centre', () => {
  const inset = { ...box, source: undefined }
  assert.equal(zoneVerdict({ ...inset, x: 141, y: 124 }).verdict, 'edge')
  assert.equal(zoneVerdict({ ...inset, x: 140, y: 124 }).verdict, 'in')
})
test('the caption states how far outside in balls', () => {
  const text = zoneCaption(at(157, 124))
  assert.match(text, /존 밖 \(공 2\.0개 벗어남\)$/)
  assert.match(zoneCaption(at(120, 124)), /존 안$/)
})

const pitch = (id, zone, change, kinds = ['pitch'], count = {}) => ({
  id,
  ms: id * 1000,
  actions: kinds.map((kind) => ({ kind })),
  facts: [],
  zoneMark: { ...zone, at: id * 1000 + 400, known: id * 1000 + 500 },
  ...(change ? { countEvidence: { change, at: id * 1000 + 3000, known: id * 1000 + 3500, ...count } } : {})
})
test('only pitches the batter let go are compared with the count', () => {
  const list = [
    pitch(1, at(120, 124), 'strike'),
    pitch(2, at(160, 124), 'ball'),
    pitch(3, at(160, 124), 'strike'),
    pitch(4, at(143, 124), 'ball'),
    pitch(5, at(160, 124), 'strike', ['pitch', 'swing']),
    pitch(6, at(160, 124), 'strike', ['pitch'], { foul: true }),
    pitch(7, at(160, 124), 'ball', ['pitch'], { reverted: { known: 9000 } }),
    pitch(8, at(160, 124), 'held'),
    pitch(9, at(120, 124))
  ]
  const rows = zoneCalls(new Map(list.map((p) => [p.id, p])))
  assert.deepEqual(
    rows.map((r) => r.agreement),
    ['same', 'same', 'differs', 'close', undefined, undefined, undefined, undefined, undefined]
  )
  // The comparison is not known before the count was read.
  assert.equal(rows[0].callKnown, 4500)
  assert.equal(list[0].facts[0].ms, 4500)
  assert.equal(list[4].facts.length, 0)
  const [t] = zoneSummary(rows, () => ({ side: 'home', pitcher: '김도윤' }))
  assert.deepEqual([t.in, t.edge, t.out, t.same, t.differs, t.close], [2, 1, 6, 2, 1, 1])
})
test('without a drawn zone there is no verdict', () => {
  const p = { id: 1, ms: 0, actions: [], facts: [] }
  assert.deepEqual(zoneCalls(new Map([[1, p]])), [])
  assert.equal(p.zoneCall, undefined)
})
