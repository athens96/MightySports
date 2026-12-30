import test from 'node:test'
import assert from 'node:assert/strict'
import { readCourt, currentFrame, correctedFrames, toCsv, clock, courtShapes } from '../web/court-schema.mjs'
import { frame, person, record } from './court-helpers.mjs'

function basic() {
  const a = person('A1', 20, 4)
  const b = person('B1', 22, 9)
  return record([frame(3, [a, b], 'A1'), frame(3.1, [a, b]), frame(3.2, [a, b])])
}

test('validate sample shapes and reject ambiguous or impossible time, edits, positions and contacts', () => {
  const data = readCourt(basic())
  assert.equal(data.frames.length, 3)
  assert.deepEqual(courtShapes.tennis.size, [23.77, 10.97])
  for (const alter of [
    (a) => {
      a.frames[1].t = 3
    },
    (a) => {
      a.frames[0].players[0].x = Infinity
    },
    (a) => {
      a.version = 7
    },
    (a) => {
      a.sport = '__proto__'
    },
    (a) => {
      a.frames[1].players[1].id = 'A1'
    },
    (a) => {
      a.frames[0].players[1].id = 'a b <img>'
    },
    (a) => {
      a.frames[0].players[1].y = null
    },
    (a) => {
      a.frames[1].contact = { id: 'B7', q: 1 }
    },
    (a) => {
      a.frames[0].ball = null
    },
    (a) => {
      a.edits = [{ type: 'verdict', key: 'x', value: 'bad' }]
    },
    (a) => {
      a.config.anchors = [[4, 100]]
    },
    (a) => {
      a.frames[1].status = 'off'
    },
    (a) => {
      a.frames[0].players[0].u = -1
    }
  ]) {
    const f = basic()
    alter(f)
    assert.throws(() => readCourt(f), undefined, alter.toString())
  }
})

test('rewind returns the most recent available sample only and clips cannot leak later frames', () => {
  const d = basic()
  assert.equal(currentFrame(d.frames, 2.5), -1)
  assert.equal(currentFrame(d.frames, 3.099), 0)
  assert.equal(currentFrame(d.frames, 3.2), 2)
  assert.equal(currentFrame([], 0), -1)
  assert.equal(clock(3601.39), '1:00:01.4')
})

test('manual control, team correction, position and ignored range have a reversible audit trail', () => {
  const d = basic()
  d.edits = [
    { type: 'team', id: 'B1', side: 'A' },
    { type: 'position', t: 3.1, id: 'B1', x: 16, y: 8 },
    { type: 'control', t: 3.1, id: 'B1' },
    { type: 'ignore', t: 3.2, end: 3.4 }
  ]
  const out = correctedFrames(readCourt(d))
  assert.equal(out[0].players[1].side, 'A')
  assert.equal(out[1].players[1].x, 16)
  assert.equal(out[1].contact.evidence, 'manual')
  assert.equal(out[1].contact.id, 'B1')
  assert.equal(out[1].ball, null)
  assert.equal(out[2].status, 'ignored')
  assert.deepEqual(out[2].players, [])
  assert.equal(d.frames[1].players[1].x, 22)
  assert.equal(d.frames[1].players[1].side, 'B')
  assert.equal(d.frames[1].contact, null)
})

test('CSV escapes commas, formula prefixes and embedded line breaks', () => {
  const csv = toCsv([
    ['유형', '코멘트'],
    ['=test', 'a,"b"\\nc'],
    ['  @link', '-D']
  ])
  assert.ok(csv.startsWith('\uFEFF'))
  assert.ok(csv.includes("'=test"))
  assert.ok(csv.includes("'  @link"))
  assert.ok(csv.includes('a,""b""'))
})

test('새 자동 탐색과 저장된 수동 보정 또는 화면 전용 설정을 구별한다', () => {
  const setup = (options) => {
    const data = basic()
    Object.assign(data.config, { anchors: [] }, options)
    return readCourt(data).config
  }
  const anchors = [
    [0.1, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9]
  ]
  assert.equal(setup({}).autoCourt, undefined)
  assert.equal(setup({ autoCourt: false }).autoCourt, false)
  assert.equal(setup({ autoCourt: true }).autoCourt, true)
  assert.deepEqual(setup({ anchors }).anchors, anchors)
  for (const options of [
    { autoCourt: null },
    { autoCourt: 1 },
    { autoCourt: true, anchors },
    { autoCourt: true, camera: 'pan' }
  ])
    assert.throws(() => setup(options), /자동 탐색/)
})
