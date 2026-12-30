import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { practice } from '../public/demo.mjs'
import { practicePath, decode } from '../verify.mjs'
import { wordBank, prepareWords, readWord, readHalf, readBases } from '../public/graphics.mjs'
import { makeTemplates, calibrate, readBoard, readDigits, readNumber } from '../public/vision.mjs'
import { ks5 } from '../public/ks5.mjs'

test('prepared shapes avoid drawing on the first live board without carrying references between players or games', async () => {
  let sheets = 0
  const make = (w, h) => {
    sheets++
    return createCanvas(w, h)
  }
  const rows = [
    { side: 'away', slot: 4, name: 'A. Garcia', no: '00' },
    { side: 'home', slot: 'P', name: 'A. Garcia', no: '8' },
    { side: 'away', slot: 'P', name: '김도윤', no: '24' },
    { side: 'home', slot: 1, name: '이재훈', no: '37' }
  ]
  const boxes = { awayPlayer: true, homePlayer: true, batter: true, pitcher: true, call: true, final: true }
  const cold = wordBank(make, boxes, rows)
  await prepareWords(make, rows)
  const n = sheets
  const warm = wordBank(make, boxes, rows)
  assert.deepEqual(warm, cold)
  warm.awayPlayerbatter[0].shapes.push({ reference: { name: 'sample' } })
  assert.deepEqual(wordBank(make, boxes, rows), cold)
  await prepareWords(make, rows)
  assert.equal(sheets, n)
  assert.equal(warm.batter[0].players[0].no, '00')
  assert.equal(warm.homePlayerpitcher[0].value, 'A. Garcia')
  const next = wordBank(make, boxes, [{ ...rows[0], name: 'D. Jones' }])
  assert.ok(sheets > n)
  assert.equal(next.awayPlayerbatter[0].value, 'D. Jones')
  assert.deepEqual(next.homePlayerpitcher, [])
})

function tile(label, size = 24, bright = false) {
  const ctx = createCanvas(320, 56).getContext('2d')
  ctx.fillStyle = bright ? 'white' : '#0b2233'
  ctx.fillRect(0, 0, 320, 56)
  ctx.font = '700 ' + size + 'px "Arial", "Apple SD Gothic Neo",sans-serif'
  ctx.fillStyle = bright ? '#081711' : 'white'
  ctx.fillText(label, 5, 42)
  return ctx.getImageData(0, 42 - size - 3, Math.ceil(ctx.measureText(label).width) + 10, size + 12)
}

test('jersey fields keep leading zeroes while score and order fields remain numeric', () => {
  const templates = makeTemplates(createCanvas)
  for (const digits of ['0', '00', '01', '7', '37', '103']) {
    for (const light of [true, false]) {
      const image = tile(digits, 26, light)
      assert.equal(readDigits(image, templates), digits)
      assert.equal(readNumber(image, templates), digits.length > 2 ? null : Number(digits))
    }
  }
  assert.equal(readDigits(tile('1234'), templates), null)
  assert.equal(readDigits(tile(''), templates), null)
})

test('the local word dictionary separates Korean names and similar unseen labels; unsupported fonts abstain', (t) => {
  const bank = wordBank(createCanvas, { batter: true, call: true, final: true }, ks5.batters)
  if (!bank.batter.some((b) => b.shapes.length)) {
    assert.equal(readWord(tile('김영웅'), bank.batter), null)
    t.diagnostic('Korean font unavailable. Closed vocabulary abstained.')
    return
  }
  for (const b of ks5.batters) {
    for (const bright of [true, false])
      assert.equal(readWord(tile(b.name, 24, bright), bank.batter), b.name, b.name)
  }
  for (const unknown of [
    '장영웅',
    '강현수',
    '장승우',
    '연습',
    '삼점',
    '장한솔',
    '타율',
    '홈런왕',
    '99',
    'FINALIST',
    ''
  ]) {
    for (const list of Object.values(bank)) assert.equal(readWord(tile(unknown), list), null, unknown)
  }
  for (const [caption, code] of [
    ['볼넷', 'BB'],
    ['삼진', 'K'],
    ['2루타', '2B'],
    ['홈런', 'HR'],
    ['안타', '1B']
  ])
    assert.equal(readWord(tile(caption), bank.call), code)
  assert.equal(readWord(tile('경기 종료'), bank.final), true)
  assert.equal(readWord(tile('FINAL'), bank.final), true)
})

test('an inning arrow must point in one direction, and all three base indicators must be readable', () => {
  const ctx = createCanvas(96, 54).getContext('2d')
  function reset() {
    ctx.fillStyle = '#0a1c33'
    ctx.fillRect(0, 0, 96, 54)
  }
  reset()
  assert.equal(readBases(ctx.getImageData(0, 0, 96, 54)), null)
  assert.equal(readHalf(ctx.getImageData(0, 0, 26, 22)), null)
  for (const side of ['away', 'home']) {
    reset()
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    const top = side === 'away' ? 3 : 19
    ctx.moveTo(13, top)
    ctx.lineTo(3, 22 - top)
    ctx.lineTo(23, 22 - top)
    ctx.fill()
    assert.equal(readHalf(ctx.getImageData(0, 0, 26, 22)), side)
  }
  reset()
  ctx.fillStyle = '#fff'
  ctx.fillRect(6, 6, 20, 20)
  assert.equal(readHalf(ctx.getImageData(0, 0, 32, 32)), null)
  for (let n = 0; n < 8; n++) {
    reset()
    for (const [j, [x, y]] of [
      [79, 38],
      [48, 15],
      [17, 38]
    ].entries()) {
      ctx.fillStyle = n & (1 << j) ? '#ffcb30' : '#728391'
      ctx.fillRect(x - 7, y - 7, 14, 14)
    }
    assert.equal(readBases(ctx.getImageData(0, 0, 96, 54)), n)
  }
})

test('compressed overlay reads inning half, order, players, runners, score, outcome and final on three scales', async () => {
  const templates = makeTemplates(createCanvas)
  const words = wordBank(createCanvas, practice.boxes, practice.lineup)
  const korean = words.batter.some((t) => t.shapes.length)
  for (const width of [960, 1280, 1920]) {
    const height = (width * 9) / 16
    const ctx = createCanvas(width, height).getContext('2d')
    let board
    for (const ms of [3500, 7000, 9000, 13000]) {
      for await (const image of decode(practicePath, ms, { width, height })) ctx.putImageData(image, 0, 0)
      board ??= calibrate(ctx, practice.boxes, templates, words)
      const r = readBoard(ctx, board, templates)
      assert.equal(r.kind, 'score')
      assert.equal(r.inning, 9)
      assert.deepEqual(r.counts, ms < 8000 ? [1, 2, 2] : [0, 0, 2])
      assert.equal(r.home, ms < 8000 ? 2 : 4)
      assert.equal(r.graphics.slot, 4)
      assert.equal(r.graphics.batterNo, '27')
      assert.equal(r.graphics.pitcherNo, '17')
      assert.equal(r.graphics.side, 'home')
      assert.equal(r.graphics.bases, ms < 8000 ? 2 : 0)
      if (korean) {
        assert.equal(r.graphics.batter, '한이준')
        assert.equal(r.graphics.pitcher, '김도윤')
        assert.equal(r.graphics.call, ms === 7000 || ms === 9000 ? 'HR' : undefined)
        assert.equal(r.graphics.final, ms === 13000 ? true : undefined)
      }
    }
  }
})
