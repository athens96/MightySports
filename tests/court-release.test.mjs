import test from 'node:test'
import assert from 'node:assert/strict'
import { person, frame, record } from './court-helpers.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { validateFrame, readCourt } from '../web/court-schema.mjs'

// Ten pictures a second of the whole court from the side. The ball is seen in
// the picture. Nobody is close enough to it for the contact rule.
const place = { A1: [6, 4], A2: [12, 9], B1: [9, 6.5], A3: [16, 4], B2: [14, 12] }
const people = () =>
  Object.entries(place).map(([id, [x, y]]) => ({
    ...person(id, x, y), u: 0.2 + x * 0.025, v: 0.5 + y * 0.008, w: 0.02, h: 0.08
  }))
const hand = (id) => {
  const p = people().find((p) => p.id === id)
  return { u: p.u + 0.008, v: p.v - 0.045 }
}
// stops: [time, holder]. Between two holders the ball flies in a straight line.
function game(stops, peaks, { until = 5, low = 0.02 } = {}) {
  const rows = []
  for (let i = 0; i <= until * 10; i++) {
    const t = i / 10
    const k = stops.findLastIndex(([at]) => at <= t + 1e-9)
    const [at, id, leaves = Infinity] = stops[k]
    let pos = hand(id)
    if (t > leaves && stops[k + 1]) {
      const [then, to] = stops[k + 1]
      const q = hand(to),
        s = (t - leaves) / (then - leaves)
      pos = { u: pos.u + s * (q.u - pos.u), v: pos.v + s * (q.v - pos.v) }
    }
    const f = frame(t, people(), null, { x: 1, y: 1, source: 'hoop', q: 0.8, w: 0.007, h: 0.013, ...pos })
    if (peaks) {
      const s = (i - 4) / 10
      const near = Math.min(...peaks.map((p) => Math.abs(p - s)), 9)
      f.release = i < 4 ? null : { t: s, q: near < 0.05 ? 0.8 : near < 0.15 ? 0.4 : low }
    }
    rows.push(f)
  }
  return record(rows)
}
const events = (d) => chronicle(d).events.filter((e) => ['pass', 'change'].includes(e.kind))
const brief = (d) => events(d).map((e) => [e.kind, e.t, e.id, e.to])

const one = [[0, 'A1', 1.5], [2.1, 'A2']]

test('공이 손을 떠나는 동작이 뚜렷하면 접촉을 못 봤어도 패스로 기록한다', () => {
  assert.deepEqual(brief(game(one)), [])
  const [e, ...rest] = events(game(one, [1.5]))
  assert.equal(rest.length, 0)
  assert.deepEqual([e.kind, e.t, e.id, e.to, e.side], ['pass', 1.5, 'A1', 'A2', 'A'])
  assert.ok(Math.abs(e.received - 2.1) <= 0.21 && e.known > e.received && e.known <= 3)
  assert.ok(e.pass && !e.manual && !/모델|검출|AI/.test(e.evidence.join()))
})

test('상대 앞을 지나간 공은 받은 것으로 치지 않는다', () => {
  // B1 stands between A1 and A2, and the ball crosses that player on its way.
  const crossed = game(one, [1.5]).frames.some((f) => {
    const p = f.players.find((p) => p.id === 'B1')
    return Math.abs(f.ball.u - p.u) < p.w && Math.abs(f.ball.v - p.v + p.h / 2) < p.h / 2
  })
  assert.ok(crossed)
  assert.deepEqual(brief(game(one, [1.5])), [['pass', 1.5, 'A1', 'A2']])
  assert.deepEqual(brief(game([[0, 'A1', 1.5], [2, 'B2']], [1.5])), [['change', 1.5, 'A1', 'B2']])
})

test('흐릿하거나 받은 선수가 없는 동작은 기록하지 않는다', () => {
  assert.deepEqual(brief(game(one, [], { low: 0.3 })), [])
  assert.deepEqual(brief(game([[0, 'A1']], [1.5])), [])
})

function touched(peaks, options) {
  const d = game([[0, 'A1', 1.5], [2.1, 'A2', 3.2], [3.7, 'A3']], peaks, options)
  for (const f of d.frames) {
    const id = f.t <= 1.5 ? 'A1' : f.t >= 2.1 && f.t <= 3.2 ? 'A2' : f.t >= 3.7 ? 'A3' : null
    f.contact = id && { id, q: 0.9, evidence: 'wrist', margin: 0.4 }
  }
  return d
}

test('접촉과 동작이 같은 패스를 가리키면 한 번만 센다', () => {
  const both = [['pass', 1.5, 'A1', 'A2'], ['pass', 3.2, 'A2', 'A3']]
  assert.deepEqual(brief(touched()), both)
  assert.deepEqual(brief(touched([1.5, 3.2])), both)
})

test('소유 선수가 바뀐 것처럼 보여도 공을 놓은 동작이 없으면 패스에서 뺀다', () => {
  assert.deepEqual(brief(touched([1.5])), [['pass', 1.5, 'A1', 'A2']])
})

test('사용자가 직접 지정한 소유는 동작 점수보다 우선한다', () => {
  const d = touched([])
  assert.deepEqual(brief(d), [])
  d.edits = [1.5, 2.1].map((t, i) => ({ type: 'control', t, id: ['A1', 'A2'][i] }))
  assert.deepEqual(events(d).map((e) => [e.id, e.to, e.manual]), [['A1', 'A2', true]])
})

test('장면이 바뀌면 이전 장면의 동작을 잇지 않는다', () => {
  const d = game(one, [1.5])
  for (const f of d.frames) if (f.t > 1.8) f.scene = 2
  assert.deepEqual(brief(d), [])
})

test('동작 값도 저장 파일 검사를 거치고 이전 기록은 그대로 열린다', () => {
  const d = game(one, [1.5])
  assert.doesNotThrow(() => readCourt(structuredClone(d)))
  const f = d.frames[25]
  for (const release of [{ t: 9, q: 0.5 }, { t: 1 }, { t: 1, q: 1.2 }, 0.5])
    assert.throws(() => validateFrame({ ...f, release }))
  assert.throws(() => validateFrame({ ...f, status: 'unmapped', players: [], release: { t: 1, q: 0 } }))
})
