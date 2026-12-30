import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import {
  makeTemplates,
  calibrate,
  calibrateEnding,
  readBoard,
  captureName,
  readCountDigits
} from '../public/vision.mjs'
import { nameReferences, readHalf, readBases, wordBank, rosterWords } from '../public/graphics.mjs'
import { RecordBook } from '../public/record.mjs'
import { finalState } from '../public/game.mjs'
import { collection } from '../public/collection.mjs'

const templates = makeTemplates(createCanvas)
const box = (x, y, w, h) => [x / 800, y / 400, w / 800, h / 400]
const base = { anchor: box(0, 0, 140, 40), away: box(152, 0, 60, 40), home: box(228, 0, 60, 40) }
const left = { side: 'away', slot: 1, name: 'LEE MIN', no: '0' }
const right = { side: 'home', slot: 'P', name: 'KIM JUN', no: '20' }
function scene() {
  const ctx = createCanvas(800, 400).getContext('2d')
  ctx.fillStyle = '#122b45'
  ctx.fillRect(0, 0, 800, 400)
  ctx.fillStyle = 'white'
  ctx.font = '700 28px Arial'
  ctx.fillText('BIRDS', 12, 30)
  ctx.fillText('2', 174, 30)
  ctx.fillText('5', 250, 30)
  return ctx
}
function arrow(c, bottom = false) {
  c.fillStyle = '#122b45'
  c.fillRect(310, 0, 24, 20)
  c.fillStyle = '#fff'
  c.beginPath()
  c.moveTo(322, bottom ? 15 : 5)
  c.lineTo(313, bottom ? 5 : 15)
  c.lineTo(331, bottom ? 5 : 15)
  c.fill()
}
function numberTile(label, light = false) {
  const c = createCanvas(120, 48).getContext('2d')
  c.fillStyle = light ? 'white' : '#102032'
  c.fillRect(0, 0, 120, 48)
  c.fillStyle = light ? '#102032' : 'white'
  c.font = '700 36px Arial'
  c.fillText(label, 14, 36)
  return c.getImageData(0, 0, 120, 48)
}
test('numeric counts require two valid digits and a dash, separate from red out lights', () => {
  for (let b = 0; b <= 3; b++)
    for (let s = 0; s <= 2; s++)
      assert.deepEqual(readCountDigits(numberTile(b + '-' + s, (b + s) % 2 === 0), templates), [b, s])
  for (const label of ['0', '21', '0 1', '4-0', '1-3', '0-1-2', '2:1', ' - '])
    assert.equal(readCountDigits(numberTile(label), templates), null, label)
  const c = scene()
  c.fillText('3-2', 412, 31)
  for (const x of [550, 570]) {
    c.fillStyle = x === 550 ? '#e84534' : '#566573'
    c.beginPath()
    c.arc(x, 20, 7, 0, Math.PI * 2)
    c.fill()
  }
  const boxes = { ...base, countDigits: box(400, 0, 100, 40), outs: box(540, 10, 40, 20) }
  const b = calibrate(c, boxes, templates)
  assert.deepEqual(readBoard(c, b, templates).counts, [3, 2, 1])
  assert.throws(() => calibrate(c, { ...boxes, balls: base.home }, templates), /볼카운트/)
  assert.throws(() => calibrate(c, { ...boxes, outs: undefined }, templates), /아웃/)
  c.fillStyle = '#122b45'
  c.fillRect(400, 0, 100, 40)
  assert.equal(readBoard(c, b, templates).counts, null)
})
test('small triangles and dim unoccupied bases require visible evidence at all three positions', () => {
  const c = scene()
  for (const bottom of [false, true]) {
    arrow(c, bottom)
    assert.equal(readHalf(c.getImageData(310, 0, 24, 20)), bottom ? 'home' : 'away')
  }
  c.fillStyle = 'rgb(14,42,64)'
  c.fillRect(0, 0, 90, 60)
  const read = () => readBases(c.getImageData(0, 0, 90, 60))
  assert.equal(read(), null)
  for (const [x, y] of [
    [74, 42],
    [45, 16],
    [16, 42]
  ]) {
    c.fillStyle = x === 74 ? '#c4ad1a' : 'rgb(25,52,62)'
    c.fillRect(x - 8, y - 8, 16, 16)
    assert.equal(read(), x === 16 ? 1 : null)
  }
})
test('dim navy diamonds need a coherent shift in colour, not a blank or cropped panel', () => {
  const p = createCanvas(60, 40).getContext('2d')
  const read = () => readBases(p.getImageData(0, 0, 60, 40))
  p.fillStyle = '#042640'
  p.fillRect(0, 0, 60, 40)
  assert.equal(read(), null)
  for (const [x, y] of [
    [11, 28],
    [30, 11],
    [49, 28]
  ]) {
    p.fillStyle = '#0f2a39'
    p.fillRect(x - 1, y - 1, 2, 2)
    assert.equal(read(), null)
    p.fillRect(x - 7, y - 7, 14, 14)
  }
  assert.equal(read(), 0)
  p.fillStyle = '#bdae07'
  p.fillRect(23, 4, 14, 14)
  assert.equal(read(), 2)
  p.fillStyle = '#042640'
  p.fillRect(0, 18, 20, 22)
  assert.equal(read(), null)
})
test('team-aligned caption samples change role after the side changes and never become free-text results', () => {
  const c = scene(),
    lineup = [left, right]
  const boxes = {
    ...base,
    side: box(310, 0, 24, 20),
    awayPlayer: box(20, 60, 220, 40),
    homePlayer: box(270, 60, 220, 40)
  }
  const words = wordBank(createCanvas, boxes, lineup)
  const b = calibrate(c, boxes, templates, words)
  const paint = (bottom = false) => {
    arrow(c, bottom)
    c.fillStyle = '#122b45'
    c.fillRect(0, 60, 800, 45)
    c.fillStyle = '#fff'
    c.fillText('L. MIN', 25, 90)
    c.fillText('K. JUN', 274, 90)
  }
  paint()
  const refs = nameReferences(
    lineup.map((p) => ({ ...p, at: 6200 })),
    lineup
  )
  for (const r of refs) captureName(c, b, r, templates)
  assert.deepEqual(readBoard(c, b, templates).graphics, {
    side: 'away',
    batter: left.name,
    pitcher: right.name
  })
  const changed = rosterWords(createCanvas, b, [
    { ...left, no: '34' },
    { ...left, name: 'NEW BATTER' },
    { ...right, side: 'away' }
  ])
  assert.deepEqual(changed.refs, [refs[0]])
  assert.deepEqual(readBoard(c, { ...b, words: changed.words }, templates).graphics, {
    side: 'away',
    batter: left.name
  })
  assert.equal(readBoard(c, b, templates).graphics.pitcher, right.name)
  paint(true)
  assert.deepEqual(readBoard(c, b, templates).graphics, { side: 'home' })
  assert.throws(() => captureName(c, b, refs[0], templates), /공격팀/)
  paint()
  c.fillStyle = '#122b45'
  c.fillRect(270, 60, 220, 40)
  c.fillStyle = '#fff'
  c.fillText('SLIDER 88', 275, 90)
  assert.equal(readBoard(c, b, templates).graphics.pitcher, undefined)
  assert.throws(() => calibrate(c, { ...boxes, side: undefined }, templates), /초·말/)
  assert.throws(() => nameReferences([...refs, refs[0]], lineup))
  assert.throws(() => nameReferences([{ ...refs[0], at: -1 }], lineup))
  assert.throws(() => nameReferences(refs, [left]))
})
test('a separate final overlay must repeat its label and both existing scores before it can suggest a winner', () => {
  const c = scene(),
    b = calibrate(c, base, templates)
  const initial = { ...readBoard(c, b, templates), inning: 9 }
  c.fillStyle = '#122b45'
  c.fillRect(0, 0, 800, 400)
  c.fillStyle = 'white'
  c.fillText('FINAL', 340, 325)
  c.fillText('2', 276, 325)
  c.fillText('5', 472, 325)
  b.ending = calibrateEnding(
    c,
    { anchor: box(331, 293, 112, 40), away: box(260, 293, 46, 40), home: box(455, 293, 56, 40) },
    templates
  )
  const closing = readBoard(c, b, templates)
  assert.equal(closing.endCard, true)
  assert.deepEqual([closing.away, closing.home], [2, 5])
  const book = new RecordBook()
  book.feed(0, closing)
  assert.equal(book.status, 'finalMismatch')
  for (const at of [250, 500, 750]) book.feed(at, initial)
  book.feed(1000, { kind: 'absent' })
  for (const at of [1500, 1750, 2000]) book.feed(at, { ...closing, home: 8 })
  assert.equal(book.status, 'finalMismatch')
  assert.equal(finalState(book.report()).status, 'open')
  book.feed(2250, closing)
  book.feed(2500, closing)
  assert.equal(finalState(book.report()).status, 'open')
  book.feed(2750, closing)
  assert.equal(book.events.length, 1)
  assert.equal(book.current.inning, 9)
  assert.deepEqual(finalState(book.report()), {
    score: [2, 5],
    winner: 'home',
    status: 'caption',
    captionMs: 2750
  })
  book.feed(3000, { kind: 'absent' })
  for (const at of [3250, 3500, 3750]) book.feed(at, closing)
  const d = { ...book.report(), teams: { away: 'A', home: 'B' }, analysis: { plays: [], tracks: [] } }
  assert.equal(finalState(d).captionMs, 2750)
  const verdicts = collection(d).filter((f) => f.items.some((i) => i.text.includes('B 승리 추정')))
  assert.deepEqual(
    verdicts.map((f) => f.known),
    [2750]
  )
  c.fillStyle = '#122b45'
  c.fillRect(331, 293, 112, 40)
  assert.equal(readBoard(c, b, templates).kind, 'absent')
})
