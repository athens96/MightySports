import test from 'node:test'
import assert from 'node:assert/strict'
import { person, frame, ball, record } from './court-helpers.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { validateFrame, readCourt } from '../web/court-schema.mjs'

const at = (p, u, v) => ({ ...p, u, v, w: 0.06, h: 0.2 })
const near = at(person('A1', 0.5, 4), 0.45, 0.85)
const far = at(person('B1', 23.4, 7), 0.55, 0.3)
const second = 15

// Fifteen pictures a second. Scores arrive four pictures later, as in the app.
function watched(hits, { count = 60, people = () => [near, far], match = 'singles' } = {}) {
  const rows = Array.from({ length: count }, (_, i) => {
    const swing = i < 4 ? null : { t: (i - 4) / second, left: 0.02, right: 0.02, bounce: 0.02 }
    return frame(i / second, people(i), null, null, { ball: null, swing })
  })
  for (const [i, end, q = 0.8] of hits)
    for (const d of [-1, 0, 1]) rows[i + 4 + d].swing[end] = d ? q / 2 : q
  const d = record(rows, 'tennis')
  d.config = { ...d.config, fps: second, match }
  return d
}

// The ball turns round beside A1 at 0.5 s and beside B1 at 1.5 s. A clear
// bounce score says that the picture is readable.
function rally(strength) {
  const rows = []
  for (let i = 0; i <= 25; i++) {
    const s = i < 5 ? 5 - i : i <= 15 ? i - 5 : 25 - i
    const own = i === 5 ? 'A1' : i === 15 ? 'B1' : null
    const people = [person('A1', 1, 2), person('B1', 22.5, 8.4)]
    const f = frame(i / 10, people, own, ball(1 + s * 2.15, own === 'B1' ? 8.4 : 2 + 0.64 * s))
    const t = (i - 3) / 10
    if (strength) f.swing = i < 3 ? null : { t, left: 0, right: 0, bounce: 0.4, ...strength(i - 3) }
    rows.push(f)
  }
  return record(rows, 'tennis')
}
const strokes = (d) => chronicle(d).events.filter((e) => e.kind === 'stroke')
const summary = (d) => strokes(d).map((e) => [e.t, e.id])

test('뚜렷한 스윙은 공이 가려져도 친 시각과 친 선수를 기록한다', () => {
  const d = watched([[10, 'left'], [28, 'right'], [45, 'left']])
  const found = strokes(d)
  assert.deepEqual(summary(d), [[10 / 15, 'A1'], [28 / 15, 'B1'], [3, 'A1']])
  // The next score shows that this one was the peak. Nothing is known earlier.
  assert.deepEqual(found.map((e) => e.known), [1, 33 / 15, 50 / 15])
  assert.equal(found[2].rally, 3)
  assert.ok(found.every((e) => !e.manual && !/모델|검출|AI/.test(e.evidence.join())))
  for (const f of d.frames) delete f.swing
  assert.equal(strokes(d).length, 0)
})

test('흐릿한 스윙 하나만으로는 타구라고 하지 않는다', () => {
  assert.equal(strokes(watched([[20, 'left', 0.5]])).length, 0)
  assert.equal(strokes(watched([[20, 'left', 0.6]])).length, 1)
})

test('공이 방향을 바꿔도 그쪽 선수의 스윙이 없으면 타구에서 뺀다', () => {
  assert.deepEqual(summary(rally()), [[0.5, 'A1'], [1.5, 'B1']])
  // A bounce beside the player: the ball turns, nobody swings.
  assert.deepEqual(summary(rally(() => ({}))), [])
  assert.deepEqual(summary(rally((i) => (i === 5 ? { left: 0.3 } : {}))), [[0.5, 'A1']])
  // A swing on the other side of the net does not confirm this player.
  assert.deepEqual(summary(rally((i) => (i === 5 ? { right: 0.3 } : {}))), [])
})

test('스윙도 바운드도 전혀 읽히지 않는 화면에서는 공만 보고 정하던 방식을 지킨다', () => {
  assert.deepEqual(summary(rally(() => ({ bounce: 0.01 }))), [[0.5, 'A1'], [1.5, 'B1']])
  // Reading resumes later in the rally: only the second turn can be judged.
  assert.deepEqual(summary(rally((i) => ({ bounce: i > 12 ? 0.4 : 0.01 }))), [[0.5, 'A1']])
})

test('공과 스윙이 같은 타구를 가리키면 한 번만 센다', () => {
  const both = rally((i) => ({ left: [0, 0.4, 0.9, 0.4][i - 4] ?? 0, right: [0.4, 0.9, 0.4][i - 14] ?? 0 }))
  assert.deepEqual(summary(both), [[0.5, 'A1'], [1.5, 'B1']])
})

test('스윙 관측이 끊기면 공만 보고 정하던 방식으로 돌아간다', () => {
  const d = rally(() => ({}))
  for (const f of d.frames.slice(4)) delete f.swing
  assert.deepEqual(summary(d), [[0.5, 'A1'], [1.5, 'B1']])
})

test('화면이 잠깐 끊겨 점수가 빈 순간은 공만 보고 정하던 방식을 따른다', () => {
  const d = rally(() => ({}))
  // The turn at 1.5 s was never scored. The one at 0.5 s was, without a swing.
  for (const f of d.frames) if (f.swing && Math.abs(f.swing.t - 1.5) < 0.25) f.swing = null
  assert.deepEqual(summary(d), [[1.5, 'B1']])
})

test('치는 순간 가려진 선수는 바로 옆 장면에서만 찾고, 없으면 이름을 붙이지 않는다', () => {
  const hidden = (from, to) => ({ people: (i) => (i >= from && i <= to ? [near] : [near, far]) })
  assert.deepEqual(summary(watched([[20, 'right']], hidden(19, 21))), [[20 / 15, 'B1']])
  assert.equal(strokes(watched([[20, 'right']], hidden(12, 30))).length, 0)
})

test('복식의 같은 쪽 두 선수는 공으로 구분하고, 구분할 수 없으면 비운다', () => {
  const partner = at(person('A2', 5, 8), 0.7, 0.75)
  const d = watched([[20, 'left']], { people: () => [near, partner, far], match: 'doubles' })
  assert.equal(strokes(d).length, 0)
  d.frames[20].ball = { ...ball(5, 8), u: 0.72, v: 0.66, w: 0.01, h: 0.01 }
  assert.deepEqual(summary(d), [[20 / 15, 'A2']])
})

test('사용자가 고친 타점은 자동 판독보다 우선한다', () => {
  const d = watched([[20, 'left']])
  d.edits = [{ type: 'stroke', t: d.frames[21].t, id: 'B1' }]
  assert.deepEqual(strokes(d).map((e) => [e.id, e.manual]), [['B1', true]])
  d.edits = [{ type: 'control', t: d.frames[20].t, id: null }]
  assert.equal(strokes(d).length, 0)
})

test('스윙 값도 저장 파일 검사를 거치고 이전 기록은 그대로 열린다', () => {
  const d = watched([[20, 'left']])
  assert.doesNotThrow(() => readCourt(structuredClone(d)))
  const old = structuredClone(d)
  for (const f of old.frames) delete f.swing
  assert.doesNotThrow(() => readCourt(old))
  const f = d.frames[25]
  for (const swing of [
    { t: 9, left: 0, right: 0, bounce: 0 },
    { t: 1, left: 0, right: 0 },
    { t: 1, left: 1.2, right: 0, bounce: 0 },
    'left',
  ])
    assert.throws(() => validateFrame({ ...f, swing }))
  const unmapped = { ...f, status: 'unmapped', players: [] }
  assert.doesNotThrow(() => validateFrame({ ...unmapped, swing: null }))
  assert.throws(() => validateFrame({ ...unmapped, swing: { t: 1, left: 0, right: 0, bounce: 0 } }))
})
