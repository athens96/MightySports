import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const canvas = createCanvas(228, 148)
canvas.ownerDocument = { createElement: () => createCanvas(1, 1) }
const front = { id: 'near', side: 'B', x: -2, y: 3, u: .4, v: .8, w: .05, h: .2, q: .9 }
const back = { ...front, id: 'far', side: 'A', x: 24, y: 8, u: .6, v: .3 }
const chair = { ...back, id: 'other', x: 15, y: -1.6, u: .2 }
function history(people) {
  const frames = people.map((p, i) => ({
    t: i / 25, scene: 3, status: 'play', reason: 'auto-tennis',
    players: p ? [front, p] : [front], ball: null, contact: null, rims: []
  }))
  return new CourtHistory({
    sport: 'tennis', config: { fps: 25, match: 'singles' }, source: 'file', frames, edits: []
  })
}
const ids = view => view.frame.players.map(p => p.id)
const draw = (h, t, opts = {}) => renderCourt(canvas, h, t, { camera: 'follow', ...opts })

test('MS-117 · 일반·관전에서 측면 오인만 제외하고 복귀와 역방향 탐색을 보존한다', () => {
  const h = history([back, chair, back, ...Array(15).fill(chair), back])
  const before = structuredClone(h.frames)
  for (const camera of ['follow', 'real']) {
    for (const mini of [false, true]) {
      for (const t of [.04, .08, .23, .68, .72, .23, .04]) {
        const options = { camera, playback: true, playing: true, smooth: true }
        const raw = viewAt(h, t, options)
        const view = draw(h, t, mini ? courtMiniOptions(h, t, raw, options) : { ...options, compare: false })
        assert.deepEqual(ids(view), [.08, .72].includes(t) ? ['near', 'far'] : ['near'])
        assert.equal(view.frame.ball, null)
        assert.equal(view.frame.contact, null)
        assert.deepEqual(ids(raw), ['near', [.08, .72].includes(t) ? 'far' : 'other'])
      }
    }
  }
  assert.deepEqual(h.frames, before)
  assert.deepEqual(ids(draw(history([back, chair]), .04)), ['near'])
  assert.deepEqual(ids(draw(h, .04, { camera: 'flat' })), ['near', 'other'])
})

test('MS-117 · 실제 빈 슬롯의 동일 선수 단기 보간만 유지한다', () => {
  const h = history([back, null, back, ...Array(15).fill(null), back])
  const opts = { playing: true, playback: true }
  assert.ok(draw(h, .04, opts).frame.players.find(p => p.id === 'far')?.estimated)
  assert.deepEqual(ids(draw(h, .48, opts)), ['near'])
  assert.deepEqual(ids(draw(h, .72, opts)), ['near', 'far'])
})

test('MS-117 · 정상 수비, 복식, 확정 자료, 화면 전환과 다른 종목을 건드리지 않는다', () => {
  for (const adjust of [
    h => { h.record.config.match = 'doubles' },
    h => { h.record.sport = 'basketball' },
    h => { h.record.source = 'coordinates' },
    h => { h.frames[1].reason = 'manual' },
    h => { h.frames[1].scene++ },
    h => { h.frames[1].contact = { id: chair.id, evidence: 'manual' } },
    h => { h.frames[1].players[1] = { ...chair, corrected: true } },
    h => { h.frames[1].players[1] = { ...chair, x: 26 } },
    h => { h.frames[0].players[1] = { ...back, x: 15, y: .1 } },
    h => { h.frames[0].players[1] = { ...chair, y: -.9 } }
  ]) {
    const h = history([back, chair])
    adjust(h)
    assert.deepEqual(ids(draw(h, .04)), ['near', 'other'], String(adjust))
  }
})

test('MS-117 · 측면 인물의 짧은 누락과 장시간 정지에도 다시 표시하지 않는다', () => {
  const h = history([back, chair, null, ...Array(30).fill(chair)])
  for (const t of [.08, .12, 1.28])
    assert.deepEqual(ids(draw(h, t, { playback: true, playing: true })), ['near'])
})

test('MS-118 · 오인 이후의 자동 reach만 무시하고 접촉 기록과 확정 타격을 보존한다', () => {
  for (const [i, evidence, stroke, hidden] of [
    [3, 'reach', false, true], [1, 'reach', false, false], [3, 'reach', true, false],
    [3, 'manual', false, false], [3, 'wrist', false, false], [3, 'action', false, false]
  ]) {
    const h = history([back, chair, chair, chair, chair])
    h.frames[i].contact = { id: chair.id, evidence, q: .73 }
    h.frames[i].stroke = stroke
    const before = structuredClone(h.frames)
    for (const t of [.16, .12, i / 25]) {
      const view = draw(h, t)
      assert.deepEqual(ids(view), hidden ? ['near'] : ['near', 'other'])
      assert.deepEqual(view.frame.contact, before[view.index].contact)
    }
    assert.deepEqual(h.frames, before)
  }
})

test('MS-118 · 베이스라인 뒤의 인물은 코트 안에서 영상과 실측 모두 급변할 때만 제외한다', () => {
  const inside = { ...back, x: 23 }
  const deep = { ...chair, id: 'deep', x: 29.5, y: 9 }
  for (const people of [[inside, deep], [inside, chair, chair, chair, deep, deep]]) {
    assert.deepEqual(ids(draw(history(people), (people.length - 1) / 25)), ['near'])
  }
  for (const people of [
    [back, deep], [inside, { ...deep, u: .59 }], [inside, { ...deep, x: 27 }],
    [inside, { ...deep, id: inside.id }], [inside, null, null, null, null, deep]
  ]) assert.equal(ids(draw(history(people), (people.length - 1) / 25)).length, 2)
  const h = history([inside, chair, deep])
  h.frames[1].contact = { id: chair.id, evidence: 'manual' }
  assert.deepEqual(ids(draw(h, .08)), ['near', 'deep'])
})

test('MS-118 · 확인된 단식 선수만 실제 빈 자리와 같은 1~2프레임 보간으로 연결한다', () => {
  const opts = { playing: true, playback: true, smooth: true, camera: 'real' }
  for (const n of [1, 2]) {
    const make = p => history([back, back, ...Array(n).fill(p), { ...back, y: 8.4 }])
    const h = make(chair), vacant = make(null)
    for (const t of n === 1 ? [.08, .1] : [.12, .08, .14]) {
      const raw = viewAt(h, t, opts)
      const view = draw(h, t, courtMiniOptions(h, t, raw, opts))
      assert.deepEqual(ids(raw), ['near', 'other'])
      assert.deepEqual(view.frame.players, draw(vacant, t, opts).frame.players)
      assert.equal(view.frame.players[1].estimated, true)
      assert.deepEqual(ids(draw(h, t, { ...opts, camera: 'flat' })), ['near', 'other'])
      assert.deepEqual(ids(draw(h, t, { ...opts, smooth: false })), ['near'])
    }
  }
  for (const people of [[back, back, chair], [back, back, chair, chair, chair, back],
    [back, back, chair, { ...back, id: 'new' }]]) {
    assert.deepEqual(ids(draw(history(people), .08, opts)), ['near'])
  }
  const cut = history([back, back, chair, back])
  cut.frames[3].scene++
  assert.deepEqual(ids(draw(cut, .08, opts)), ['near'])
})
