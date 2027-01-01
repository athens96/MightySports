import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { empty, validate, sample, goalTrace, playerCSV, events, tally } from '../web/match.mjs'
import { finishReader, finishAt } from '../web/finish.mjs'
import { soccerReader } from '../web/commentary.mjs'
import { drawPitch, watchPitch } from '../web/pitch.mjs'

const load = (name = 'demo') => JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url)))
const c = () => createCanvas(684, 444)

test('에버턴 네 골은 확인 시각부터 표시하고, 사라진 공을 복원하지 않는다', () => {
  const r = load(),
    ed = empty(),
    read = finishReader(),
    old = structuredClone(r)
  const goals = r.events.filter((e) => e.type === 'goal')
  assert.equal(goals.length, 4)
  for (const [i, g] of goals.entries()) {
    const at = g.known
    assert.notEqual(read(r, ed, at - 0.00001)?.kind, 'goal')
    const finish = read(r, ed, at)
    assert.equal(finish.kind, 'goal')
    assert.equal(finish.end, i ? 0 : 105)
    assert.ok(finish.label.includes(g.score.join(' : ')))
    assert.deepEqual(sample(r, ed, at).b, [])
    for (const mode of ['flat', 'tilt', 'follow', 'real']) {
      const canvas = c()
      assert.equal(watchPitch(canvas, r, ed, mode, { t: at, smooth: true }), finish.label)
      const rendered = canvas.toBuffer('image/png')
      watchPitch(canvas, r, ed, mode, { t: at + 0.2, smooth: true })
      watchPitch(canvas, r, ed, mode, { t: at, smooth: true })
      assert.deepEqual(rendered, canvas.toBuffer('image/png'))
    }
    assert.notEqual(read(r, ed, at - 0.1)?.kind, 'goal')
  }
  assert.deepEqual(r, old)
})

test('프리킥의 골대 밖 추정점과 오프사이드, 미검토 동작은 판정 근거가 아니다', () => {
  const r = load('kick'),
    ed = empty()
  assert.ok(sample(r, ed, 3.7).b[4] < 0)
  assert.equal(finishAt(r, ed, 3.7).kind, 'pending')
  for (const type of ['offside', 'goal', 'save', 'block', 'miss', 'disallowed']) {
    r.events[1] = { id: 'later', type, t: 3.8, side: 'A', source: type === 'offside' ? 'manual' : 'motion' }
    assert.ok([undefined, 'pending'].includes(finishAt(r, ed, 3.9)?.kind))
    assert.notEqual(soccerReader()(r, ed, 3.9).priority, 3)
  }
})

test('실측 프리킥에 가상 검토 기록을 적용해 선방·차단·무효·빗나감 결과와 취소를 검증한다', () => {
  for (const [type, label] of [
    ['save', '선방'],
    ['miss', '슈팅 빗나감'],
    ['block', '수비 차단'],
    ['disallowed', '골 무효']
  ]) {
    const r = load('kick'),
      ed = empty()
    ed.patches = [{ ...r.events[0], type, reviewed: true, known: 4 }]
    validate({ ...r, edits: ed })
    const read = finishReader(),
      describe = soccerReader()
    assert.equal(read(r, ed, 3.99999).kind, 'pending')
    assert.equal(read(r, ed, 4).label, label)
    assert.equal(describe(r, ed, 4).phase, label)
    assert.match(describe(r, ed, 4).source, /검토/)
    assert.equal(watchPitch(c(), r, ed, 'real', { t: 4, smooth: true }), label)
    assert.equal(read(r, ed, 3.75).kind, 'pending')
    assert.equal(read(r, { ...ed, hidden: ['v0'] }, 4), undefined)
    assert.equal(read(r, { ...ed, skip: [[3.9, 4.2]] }, 4), undefined)
    assert.equal(read(r, empty(), 4).kind, 'pending')
  }
})

test('점수 자막 변경·반복·검토와 직접 무효 판정은 서로 구분된다', () => {
  const r = load(),
    ed = empty(),
    g = r.events.find((e) => e.type === 'goal')
  r.events = [g]
  for (const [type, kind] of [
    ['goal', 'review'],
    ['check', 'review'],
    ['score', 'review'],
    ['disallowed', 'disallowed']
  ]) {
    r.events[1] = { ...g, id: 'new', t: 13.4, known: 13.6, type, score: type === 'goal' ? [1, 0] : [0, 0] }
    const read = finishReader(),
      describe = soccerReader()
    assert.equal(read(r, ed, 13.59).kind, 'goal')
    assert.equal(read(r, ed, 13.6).kind, kind)
    assert.doesNotMatch(describe(r, ed, 13.6).phase || '', /득점/)
    assert.equal(read(r, ed, 13.3).kind, 'goal')
  }
  const cut = load()
  cut.events.push({ id: 'off', type: 'offside', source: 'manual', side: 'H', t: 10 })
  assert.ok(!goalTrace(cut, ed)[0].shot)
})

test('결측·반복 방송·가려진 화면·지연된 표시·리플레이에는 결과를 덧씌우지 않는다', () => {
  const r = load(),
    ed = empty(),
    canvas = c(),
    read = finishReader()
  const t = 13.4
  for (const cue of [{ obscured: true }, { gapped: true }, { delayed: true }, { scene: 7 }]) {
    assert.doesNotMatch(watchPitch(canvas, r, ed, 'real', { t, cue }) || '', /득점/)
  }
  assert.doesNotMatch(watchPitch(canvas, r, ed, 'real', { t, replay: true }) || '', /득점/)
  const frame = sample(r, ed, t)
  frame.map = false
  assert.equal(watchPitch(canvas, r, ed, 'real', { t, cue: { board: { screen: true } } }), null)
  frame.map = true
  for (const state of ['repeat', 'gap', 'close', 'skip']) {
    frame.state = state
    assert.equal(read(r, ed, t), undefined)
    assert.equal(watchPitch(canvas, r, ed, 'real', { t }), null)
  }
  frame.state = 'play'
  frame.broadcastWipe = true
  assert.equal(read(r, ed, t), undefined)
  r.frames = r.frames.filter((q) => q.t < 13)
  assert.equal(read(r, ed, t), undefined)
})

test('작은 방송 화면의 클릭 위치는 리사이즈·탐색 후 재현되며 골망은 확인된 쪽에서만 움직인다', () => {
  const r = load(),
    ed = empty(),
    canvas = c()
  function draw(t, width, reduced = false) {
    const finish = finishAt(r, ed, t)
    const targets = drawPitch(canvas, r, ed, t, sample(r, ed, t), {
      tilt: true,
      real: true,
      smooth: true,
      ball: true,
      finish,
      reduced,
      viewport: { width, height: Math.round(width * 0.6), ratio: 1 }
    })
    assert.ok(targets.length)
    for (const p of targets) {
      assert.ok(p.x >= 0 && p.x < width && p.x >= p.x0 && p.x <= p.x1 && p.y >= p.y0 && p.y <= p.y1)
    }
    return { targets, pixels: canvas.toBuffer('image/png') }
  }
  const a = draw(13.3, 218)
  assert.notDeepEqual(a.pixels, draw(13.3, 218, true).pixels)
  assert.notDeepEqual(a.targets, draw(13.3, 508).targets)
  assert.deepEqual(draw(9, 218), draw(9, 218, true))
  assert.deepEqual(draw(13.3, 218), a)
  for (const f of r.frames) delete f.posts
  assert.equal(finishAt(r, ed, 13.3).end, undefined)
  assert.deepEqual(draw(13.3, 218), draw(13.3, 218, true))
})

test('MS-91 에버턴 9초 슈팅에 합성 자막을 순차 수신하고 저장본에서도 같은 시각에만 표시한다', () => {
  for (const [kind, label] of [
    ['miss', '페널티킥 실축'],
    ['save', '선방'],
    ['disallowed', '골 무효']
  ]) {
    const r = load(),
      ed = empty(),
      read = finishReader(),
      describe = soccerReader()
    const frames = r.frames.filter((f) => f.t <= 10.5)
    r.frames = frames.filter((f) => f.t <= 9)
    r.events = [r.events[0]]
    const totals = tally(events(r, ed))
    const players = playerCSV({ ...r, frames }, ed)
    for (const f of frames.filter((f) => f.t > 9)) {
      if ([9.1667, 9.8333, 10.5].includes(f.t)) f.shotCaption = kind
      r.frames.push(f)
      const active = f.t >= 9.8333
      assert.equal(read(r, ed, f.t)?.kind, active ? kind : 'pending')
      const call = describe(r, ed, f.t)
      assert.equal(call.phase === label, active)
      if (active) {
        assert.equal(call.at, 9.8333)
        assert.equal(call.source, '중계 자막')
        assert.equal(watchPitch(c(), r, ed, 'real', { t: f.t }), label)
      }
    }
    const saved = validate(JSON.parse(JSON.stringify({ ...r, edits: ed })))
    assert.equal(read(saved, ed, 9.8333).kind, kind)
    assert.equal(read(saved, ed, 9.833299).kind, 'pending')
    assert.notEqual(describe(saved, ed, 9.833299).phase, label)
    assert.deepEqual(tally(events(saved, ed)), totals)
    assert.equal(playerCSV(saved, ed), players)
  }
})

test('MS-91 자막 충돌, 장면 단절, 다른 동작, 수동 검토는 자동 결과보다 우선한다', () => {
  const r = load(),
    shot = r.events[0]
  const frame = (t) => r.frames.find((f) => f.t === t)
  frame(9.1667).shotCaption = frame(9.8333).shotCaption = 'save'
  const get = (ed = empty(), t = 10) => finishAt(r, ed, t)?.kind
  assert.equal(get(), 'save')
  for (const patch of [
    { state: 'close' },
    { state: 'gap' },
    { state: 'skip' },
    { scene: 2 },
    { map: false },
    { broadcastWipe: true },
    { shotCaption: 'miss' },
    { shotCaption: 'hold' }
  ]) {
    const i = r.frames.indexOf(frame(9.5)),
      old = r.frames[i]
    r.frames[i] = { ...old, ...patch }
    assert.notEqual(get(), 'save')
    r.frames[i] = old
  }
  for (const t of [8, 9]) {
    frame(t).shotCaption = 'save'
    assert.notEqual(get(), 'save')
    delete frame(t).shotCaption
  }
  const measured = frame(9).b
  frame(9).b = []
  assert.notEqual(get(), 'save')
  frame(9).b = measured
  frame(10).shotCaption = 'hold'
  assert.notEqual(get(), 'save')
  assert.equal(get(empty(), 9.9), 'save')
  delete frame(10).shotCaption
  for (const edit of [
    { hidden: [shot.id] },
    { skip: [[9.2, 9.3]] },
    { balls: { 9.5: [0, 0] } },
    { patches: [{ ...shot, reviewed: true }] },
    { patches: [{ ...shot, id: 'other', t: 9.3, known: 9.5 }] },
    { patches: [{ id: 'score', type: 'score', side: '?', source: 'manual', t: 9.3, score: [1, 0] }] }
  ])
    assert.notEqual(get({ ...empty(), ...edit }), 'save')
  assert.equal(get({ ...empty(), patches: [{ ...shot, type: 'block', reviewed: true }] }), 'block')
  r.events = []
  assert.equal(get(), undefined)
})
