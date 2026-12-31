import test from 'node:test'
import assert from 'node:assert/strict'
import { readMeasurement } from '../public/analysis.mjs'
import { league } from '../public/recorded-clips.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { observedTactic } from '../../../web/watch-plays.mjs'

const game = await readMeasurement(league, true)
const { events, counts, graphics, spans } = game
const actions = game.analysis.vision.events
const record = { events, counts, graphics, spans, actions, teams: game.teams }
const examples = [
  [484.25, 52],
  [4625.25, 512],
  [4667.5, 516],
  [498.25, 54]
]

function closed(cue) {
  assert.equal(cue.reviewBreak, undefined)
  assert.equal(cue.priorPlay, undefined)
}

test('승부 예제 첫 시각에 과거의 관측과 현재 타석을 분리하고, 되감아도 그 투구만 복기한다', () => {
  for (const [t, id] of examples) {
    const read = diamondWatch(record)
    const cue = read(t, 'home')
    const pitch = actions.find(e => e.id === id)
    const prior = cue.priorPlay
    assert.equal(cue.reviewBreak, 'pitch/' + id)
    assert.equal(cue.at, t)
    assert.equal(cue.currentPitch.id, id)
    assert.equal(cue.board, undefined)
    assert.equal(cue.playEvidence, undefined)
    assert.equal(prior.scene, cue.scene)
    assert.equal(prior.plate, cue.plate)
    assert.equal(prior.at, pitch.confirmed / 1000)
    assert.equal(prior.board.time, prior.at)
    assert.deepEqual(prior, diamondWatch(record)(prior.at, 'home'))
    assert.equal(prior.diamondState.counts.slice(0, 2).join('-'), cue.currentPitch.before)
    assert.equal(cue.diamondState.counts.slice(0, 2).join('-'), cue.currentPitch.after)
    assert.equal(prior.currentPitch, undefined)
    closed(prior)
    assert.deepEqual(observedTactic(prior).passes, [prior.board.trail])
    assert.equal(prior.board.trail.length, pitch.ball.length)
    const motion = read.motion(prior, { smooth: true })
    assert.ok(motion.length > 8 && motion.every(f => f.t <= prior.at))
    assert.deepEqual(motion.at(-1).board.trail, prior.board.trail)
    assert.doesNotThrow(() => JSON.stringify(cue))
    for (const before of [t - .001, t - 1e-8, t - 1e-12]) {
      const pending = read(before)
      closed(pending)
      assert.equal(pending.currentPitch, undefined)
    }
    assert.equal(read(t + 1e-8).reviewBreak, cue.reviewBreak)
    assert.equal(read(t + 4.5).reviewBreak, cue.reviewBreak)
    closed(read(t + 4.501))
    assert.deepEqual(read(t, 'home'), cue)
  }
})

test('미래의 투구·카운트·자막을 제거해도 복기와 현재 해설은 동일하다', () => {
  for (const [t] of examples) {
    const ms = t * 1000
    const known = row => row.confirmed <= ms
    const prefix = {
      ...record, events: events.filter(known), counts: counts.filter(known),
      graphics: graphics.filter(known), actions: actions.filter(known),
      spans: spans.filter(s => s.start <= ms)
    }
    assert.deepEqual(diamondWatch(prefix)(t), diamondWatch(record)(t))
  }
})

test('다음 동작이 시작되면 확정 전에도 즉시 닫고 사라진 뒤에도 같은 복기를 재개하지 않는다', () => {
  const read = diamondWatch(record)
  for (const [id, next, end] of [[10, 12, 271.5], [285, 286, 2580]]) {
    const e = actions.find(a => a.id === next)
    const t = e.startMs / 1000
    assert.equal(read(t - .001).reviewBreak, 'pitch/' + id)
    assert.ok(e.confirmed > e.startMs)
    assert.equal(read(t).currentPitch.id, id)
    closed(read(t))
    closed(diamondWatch(record)(end))
  }
  for (const frame of [{ people: [{}], ball: [] }, { people: [], ball: [{}] }, null]) {
    for (const smooth of [true, false]) {
      const reader = diamondWatch(record)
      const original = reader.frame
      reader.frame = (t, mode) => mode === smooth ? frame : original(t, mode)
      closed(reader(484.25))
    }
  }
})

// Restrict negative cases to the original first-inning observations.
function sample() {
  return structuredClone({
    ...record,
    actions: actions.filter(e => e.id === 52 || e.id === 53),
    spans: spans.filter(s => s.start >= 471000 && s.start <= 484250),
    graphics: graphics.filter(g => g.end > 471000 && g.confirmed <= 484250)
  })
}

test('기각·중복·반복·좌표 손실·늦은 확정은 직전 투구의 관측 근거로 쓰지 않는다', () => {
  assert.equal(diamondWatch(sample())(484.25).reviewBreak, 'pitch/52')
  for (const edit of [
    (p) => { p.review = 'reject' },
    (p) => { p.preview = true },
    (p) => { p.hold = true },
    (p) => { p.ball[2].estimated = true },
    (p) => { p.ball[1].ms = p.ball[0].ms },
    (p) => { p.ball[1].x = NaN },
    (p) => { delete p.confirmed },
    (p, r) => { r.actions.push({ ...p, id: 51 }) },
    (p, r) => { r.actions[1].kind = 'repeat' },
    (p, r) => { r.actions[1].review = 'reject' },
    (p, r) => { r.practice = true }
  ]) {
    const r = sample()
    edit(r.actions[0], r)
    closed(diamondWatch(r)(484.25))
  }
  const late = diamondWatch(record)(831.5)
  assert.equal(late.currentPitch.id, 99)
  closed(late)
})

test('카운트가 같아 보여도 타석·중계가 끊겼거나 도중에 다른 자막이 나오면 차단한다', () => {
  for (const kind of ['gap', 'manual', 'advert', 'channelBreak', 'absent', 'pending', 'review', 'visual', 'active', null]) {
    const r = sample()
    const [first] = r.spans
    const rest = { ...first, start: 482000 }
    first.end = 481750
    const middle = { ...first, start: first.end, end: rest.start, kind, countIndex: 15 }
    r.spans.splice(1, 0, ...(kind ? [middle, rest] : [rest]))
    closed(diamondWatch(r)(484.25))
  }
  for (const field of ['batter', 'side', 'pitcher', 'pitchTally', 'bases']) {
    const r = sample()
    const caption = r.graphics.find(g => g.field === field)
    const { end } = caption
    const value = graphics.find(g => g.field === field && g.value !== caption.value).value
    caption.end = 480000
    r.graphics.push({ ...caption, confirmed: 480000, value, end: 480500 },
      { ...caption, confirmed: 480500, end })
    r.graphics.sort((a, b) => a.confirmed - b.confirmed)
    closed(diamondWatch(r)(484.25))
  }
})

test('전체 경기의 카운트별 복기는 한 번 닫히면 다음 투구까지 다시 열리지 않는다', () => {
  const read = diamondWatch(record)
  const reviewed = new Set()
  let active
  for (let ms = 0; ms <= game.sourceMs; ms += 125) {
    const cue = read(ms / 1000)
    if (!cue.reviewBreak) {
      closed(cue)
      active = undefined
      continue
    }
    const prior = cue.priorPlay
    assert.equal(cue.reviewBreak, 'pitch/' + cue.currentPitch.id)
    assert.ok(prior.t < cue.at && cue.at <= cue.t)
    assert.equal(prior.scene, cue.scene)
    assert.equal(prior.plate, cue.plate)
    if (!active) {
      assert.ok(!reviewed.has(cue.reviewBreak))
      reviewed.add(cue.reviewBreak)
      assert.ok(observedTactic(prior))
      assert.ok(read.motion(prior).length > 0)
      active = prior
    }
    assert.deepEqual(prior, active)
  }
  for (const [, id] of examples) assert.ok(reviewed.has('pitch/' + id))
})
