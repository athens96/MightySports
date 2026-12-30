import assert from 'node:assert/strict'
import test from 'node:test'
import { RecordBook, compare, parseChecks } from '../public/record.mjs'

const score = (away, home, inning = null) => ({ kind: 'score', away, home, inning })
function samples(book, t, reading, count = 3) {
  for (let i = 0; i < count; i++) book.feed(t + i * 250, reading)
}

test('ads never advance the game clock, commit a reading or join two candidates', () => {
  const book = new RecordBook()
  samples(book, 0, { kind: 'absent' }, 4)
  samples(book, 1000, score(0, 0), 2)
  samples(book, 1500, { kind: 'absent' }, 4)
  assert.equal(book.events.length, 0)
  assert.equal(book.activeMs, 0)
  samples(book, 2500, score(0, 0), 4)
  assert.equal(book.events.length, 1)
  assert.equal(book.events[0].at, 2500)
  assert.equal(book.events[0].confirmed, 3000)
  const before = book.activeMs
  for (const [i, kind] of ['absent', 'manual', 'unreadable', 'black'].entries()) {
    samples(book, 3500 + i * 750, { kind })
    assert.equal(book.activeMs, before)
  }
  samples(book, 6500, score(0, 0), 4)
  assert.equal(book.events.length, 1)
  assert.ok(book.activeMs > before)
  samples(book, 7500, score(0, 1))
  assert.equal(book.events.length, 2)
  assert.equal(book.events[1].type, 'score')
})

test('one-frame errors, replays, implausible jumps and rewinds cannot overwrite the score', () => {
  const book = new RecordBook()
  samples(book, 0, score(2, 3, 7))
  book.feed(750, score(2, 4, 7))
  samples(book, 1000, score(2, 3, 7))
  samples(book, 1750, score(2, 2, 7))
  assert.equal(book.status, 'review')
  samples(book, 2500, score(2, 3, 6))
  samples(book, 3250, score(2, 9, 7))
  samples(book, 4000, score(3, 4, 7))
  samples(book, 100, score(4, 3, 7))
  assert.equal(book.events.length, 1)
  assert.equal(book.current.home, 3)
  samples(book, 4750, score(2, 3, 8))
  assert.equal(book.events.at(-1).type, 'inning')
})

test('a score first seen after a gap is a new observation, never a made-up scoring play', () => {
  const book = new RecordBook()
  samples(book, 0, score(1, 1))
  samples(book, 750, { kind: 'absent' })
  samples(book, 1500, score(2, 1))
  assert.equal(book.events.at(-1).type, 'resync')
  samples(book, 20000, score(2, 2))
  assert.equal(book.events.at(-1).type, 'resync')
  assert.ok(book.activeMs < 3000)
})

test('checkpoints distinguish missing evidence, unconfirmed frames and actual mismatches', () => {
  const book = new RecordBook()
  samples(book, 0, score(1, 0))
  samples(book, 750, { kind: 'absent' })
  samples(book, 1500, score(1, 2))
  const checks = parseChecks('00:00.200,1,0\n0.6,1,0\n1,1,0\n2,1,3\n5,1,2')
  assert.deepEqual(compare(book, checks).map(c => c.result),
    ['unknown', 'match', 'unknown', 'mismatch', 'unknown'])
  for (const invalid of ['0,0', '00:82,0,0', '0,-1,0', 'abc,1,1', '0,2,3,4,5', ',,']) {
    assert.throws(() => parseChecks(invalid))
  }
})

test('lamp observations have their own confirmation and gaps, independent of the score', () => {
  const book = new RecordBook()
  const state = score(3, 1, 6)
  samples(book, 0, { ...state, counts: [0, 1, 1] })
  samples(book, 750, { ...state, counts: [1, 1, 1] })
  samples(book, 1500, state)
  samples(book, 2250, { ...state, counts: [4, 0, 2] })
  assert.equal(book.events.length, 1)
  assert.equal(book.counts.length, 2)
  assert.equal(book.status, 'active')
  assert.deepEqual(book.at(1250).counts, [1, 1, 1])
  assert.equal(book.at(1500).counts, null)
  assert.equal(book.at(2750).counts, null)
  const expected = parseChecks('0.5,3,1,6,0,1,1\n1.25,3,1,6,1,1,0\n2,3,1,6,0,0,0\n2,3,1,6')
  assert.deepEqual(compare(book, expected).map(c => c.result), ['match', 'mismatch', 'unknown', 'match'])
  assert.throws(() => parseChecks('1,3,1,6,4,2,2'))
  samples(book, 3000, { kind: 'absent' })
  samples(book, 3750, { ...state, counts: [3, 2, 2] }, 2)
  assert.equal(book.counts.length, 2)
})
